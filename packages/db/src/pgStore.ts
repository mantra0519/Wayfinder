import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  hashToken,
  newToken,
  PREFERENCE_ORDER,
  SESSION_TTL_MS,
  toSavedPreference,
  stopsFromProposal,
  forStorage,
  type ConfirmOutcome,
  type ConfirmRequest,
  type ProposalDraft,
  type StoredProposal,
  type TripPlan,
  type TripRecord,
  type TripStopRecord,
  type TripStore,
} from "./store.ts";
import type { Preference, PreferenceKey, SavedPreference } from "@wayfinder/contracts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPool(connectionString: string, max = 10): pg.Pool {
  return new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
}

/**
 * Runs work in one transaction with app.user_id set for that transaction only, so row-level
 * security limits every statement to this user's rows. Commits on return, rolls back on throw.
 */
export async function withUser<T>(pool: pg.Pool, userId: string, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.user_id', $1, true)", [userId]);
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Ends the transaction without saving anything, but with an answer for the caller. */
class Rollback {
  constructor(readonly outcome: ConfirmOutcome) {}
}

export class PgTripStore implements TripStore {
  constructor(private readonly pool: pg.Pool) {}

  async createDemoUser(displayName: string, now: Date) {
    const userId = randomUUID();
    const token = newToken();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await withUser(this.pool, userId, async (client) => {
      await client.query("insert into app_user (id, display_name) values ($1, $2)", [userId, displayName]);
      await client.query("insert into user_session (user_id, token_hash, expires_at) values ($1, $2, $3)", [
        userId,
        hashToken(token),
        expiresAt,
      ]);
    });
    return { userId, token, expiresAt };
  }

  async userForToken(token: string) {
    const { rows } = await this.pool.query<{ user_id: string | null }>("select app_session_user($1) as user_id", [hashToken(token)]);
    return rows[0]?.user_id ?? null;
  }

  async saveProposal(userId: string, draft: ProposalDraft) {
    return withUser(this.pool, userId, async (client) => {
      const plan = forStorage(draft);
      const { rows } = await client.query<{ id: string }>(
        `insert into plan_proposal (user_id, status, plan, explanation, expires_at, trip_id, base_version)
         values ($1, 'pending', $2, $3, $4, $5, $6) returning id`,
        [
          userId,
          plan,
          JSON.stringify(plan.proposal.explanation),
          draft.expiresAt,
          draft.edit?.tripId ?? null,
          draft.edit?.baseVersion ?? null,
        ],
      );
      return rows[0]!.id;
    });
  }

  async getProposal(userId: string, proposalId: string): Promise<StoredProposal | null> {
    if (!UUID.test(proposalId)) return null;
    return withUser(this.pool, userId, async (client) => {
      const { rows } = await client.query("select id, status, plan, expires_at from plan_proposal where id = $1", [proposalId]);
      const row = rows[0];
      return row ? { id: row.id, status: row.status, proposal: row.plan.proposal, intent: row.plan.intent, expiresAt: row.expires_at } : null;
    });
  }

  async confirmProposal(userId: string, proposalId: string, request: ConfirmRequest): Promise<ConfirmOutcome> {
    if (!UUID.test(proposalId)) return { kind: "not_found" };
    try {
      return await withUser(this.pool, userId, async (client) => {
        // Claim the key first. A second request with the same key waits here until the first
        // commits, then sees its stored answer instead of saving a second trip.
        const claimed = await client.query(
          `insert into idempotency_key (user_id, key, request_hash, created_at) values ($1, $2, $3, $4)
           on conflict do nothing returning key`,
          [userId, request.idempotencyKey, request.requestHash, request.now],
        );
        if (claimed.rowCount === 0) {
          const { rows } = await client.query("select request_hash, response_body from idempotency_key where user_id = $1 and key = $2", [
            userId,
            request.idempotencyKey,
          ]);
          const seen = rows[0];
          if (!seen || seen.request_hash !== request.requestHash) throw new Rollback({ kind: "key_reused" });
          const trip = seen.response_body?.tripId ? await readTrip(client, seen.response_body.tripId) : null;
          throw new Rollback(trip ? { kind: "confirmed", trip, replayed: true } : { kind: "not_found" });
        }

        const { rows } = await client.query("select status, plan, expires_at, trip_id, base_version from plan_proposal where id = $1 for update", [proposalId]);
        const proposalRow = rows[0];
        if (!proposalRow) throw new Rollback({ kind: "not_found" });
        if (proposalRow.status !== "pending") throw new Rollback({ kind: "not_pending", status: proposalRow.status });
        if (proposalRow.expires_at <= request.now) throw new Rollback({ kind: "expired" });

        const { proposal, origin } = proposalRow.plan;
        if (proposalRow.trip_id && proposalRow.base_version !== null) {
          // A change to a saved trip: applied only if nobody changed the trip since it was planned.
          const tripId: string = proposalRow.trip_id;
          const updated = await client.query(
            `update trip set version = version + 1, arrive_by = $3, updated_at = $4, title = coalesce($5, title)
             where id = $1 and version = $2 returning id`,
            [tripId, proposalRow.base_version, proposal.deadline?.at ?? null, request.now, request.title ?? null],
          );
          if (updated.rowCount === 0) {
            const current = await client.query("select version from trip where id = $1", [tripId]);
            const version = current.rows[0]?.version;
            throw new Rollback(version === undefined ? { kind: "not_found" } : { kind: "version_conflict", currentVersion: version });
          }
          await client.query("delete from trip_stop where trip_id = $1", [tripId]);
          await insertStops(client, userId, tripId, stopsFromProposal(proposal, origin));
          await client.query("update plan_proposal set status = 'confirmed', decided_at = $2 where id = $1", [proposalId, request.now]);
          await client.query("update idempotency_key set response_status = 200, response_body = $3 where user_id = $1 and key = $2", [
            userId,
            request.idempotencyKey,
            { tripId },
          ]);
          return { kind: "confirmed" as const, trip: (await readTrip(client, tripId))!, replayed: false };
        }
        const trip = await client.query<{ id: string }>(
          `insert into trip (user_id, status, title, arrive_by, created_at, updated_at)
           values ($1, 'planned', $2, $3, $4, $4) returning id`,
          [userId, request.title ?? proposal.destination.name, proposal.deadline?.at ?? null, request.now],
        );
        const tripId = trip.rows[0]!.id;
        await insertStops(client, userId, tripId, stopsFromProposal(proposal, origin));
        await client.query("update plan_proposal set status = 'confirmed', decided_at = $2, trip_id = $3 where id = $1", [
          proposalId,
          request.now,
          tripId,
        ]);
        await client.query("update idempotency_key set response_status = 201, response_body = $3 where user_id = $1 and key = $2", [
          userId,
          request.idempotencyKey,
          { tripId },
        ]);
        return { kind: "confirmed" as const, trip: (await readTrip(client, tripId))!, replayed: false };
      });
    } catch (error) {
      if (error instanceof Rollback) return error.outcome;
      throw error;
    }
  }

  async getTripPlan(userId: string, tripId: string): Promise<TripPlan | null> {
    if (!UUID.test(tripId)) return null;
    return withUser(this.pool, userId, async (client) => {
      const trip = await readTrip(client, tripId);
      if (!trip) return null;
      const { rows } = await client.query(
        "select plan from plan_proposal where trip_id = $1 and status = 'confirmed' order by decided_at desc limit 1",
        [tripId],
      );
      return rows[0] ? { trip, intent: rows[0].plan.intent, proposal: rows[0].plan.proposal } : null;
    });
  }

  async listTrips(userId: string, limit: number) {
    return withUser(this.pool, userId, async (client) => {
      const { rows } = await client.query("select * from trip order by created_at desc limit $1", [limit]);
      const stops = await readStops(client, rows.map((r) => r.id));
      return rows.map((row) => toTrip(row, stops.get(row.id) ?? []));
    });
  }

  async getTrip(userId: string, tripId: string) {
    if (!UUID.test(tripId)) return null;
    return withUser(this.pool, userId, (client) => readTrip(client, tripId));
  }

  async deleteTrip(userId: string, tripId: string) {
    if (!UUID.test(tripId)) return false;
    return withUser(this.pool, userId, async (client) => {
      const result = await client.query("delete from trip where id = $1", [tripId]);
      return result.rowCount === 1;
    });
  }

  async listPreferences(userId: string) {
    return withUser(this.pool, userId, async (client) => {
      const { rows } = await client.query("select key, value, updated_at from preference");
      const saved = rows.flatMap((r) => {
        const row = toSavedPreference(r.key, r.value, new Date(r.updated_at));
        return row ? [row] : [];
      });
      return saved.sort((a, b) => PREFERENCE_ORDER.indexOf(a.preference.key) - PREFERENCE_ORDER.indexOf(b.preference.key));
    });
  }

  async setPreference(userId: string, preference: Preference, now: Date): Promise<SavedPreference> {
    return withUser(this.pool, userId, async (client) => {
      await client.query(
        `insert into preference (user_id, key, value, created_at, updated_at) values ($1, $2, $3, $4, $4)
         on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at`,
        [userId, preference.key, JSON.stringify(preference.value), now],
      );
      return { preference, updatedAt: now.toISOString() };
    });
  }

  async deletePreference(userId: string, key: PreferenceKey) {
    return withUser(this.pool, userId, async (client) => {
      const result = await client.query("delete from preference where key = $1", [key]);
      return result.rowCount === 1;
    });
  }

  async deleteAllPreferences(userId: string) {
    return withUser(this.pool, userId, async (client) => (await client.query("delete from preference")).rowCount ?? 0);
  }

  async deleteUser(userId: string) {
    // Every owned table references the user with "on delete cascade", so one delete removes it all.
    return withUser(this.pool, userId, async (client) => (await client.query("delete from app_user where id = $1", [userId])).rowCount === 1);
  }

  async deleteExpired() {
    const { rows } = await this.pool.query("select proposals, sessions, keys from app_delete_expired()");
    return { proposals: Number(rows[0].proposals), sessions: Number(rows[0].sessions), keys: Number(rows[0].keys) };
  }

  async checkHealth() {
    try {
      await this.pool.query("select 1");
      return true;
    } catch {
      return false;
    }
  }
}

async function insertStops(client: pg.PoolClient, userId: string, tripId: string, stops: TripStopRecord[]): Promise<void> {
  for (const stop of stops) {
    await client.query(
      `insert into trip_stop (trip_id, user_id, position, role, name, provider_place_id, lat, lng, visit_minutes, source)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [tripId, userId, stop.position, stop.role, stop.name, stop.providerPlaceId, stop.lat, stop.lng, stop.visitMinutes, stop.source],
    );
  }
}

async function readTrip(client: pg.PoolClient, tripId: string): Promise<TripRecord | null> {
  const { rows } = await client.query("select * from trip where id = $1", [tripId]);
  if (!rows[0]) return null;
  const stops = await readStops(client, [tripId]);
  return toTrip(rows[0], stops.get(tripId) ?? []);
}

async function readStops(client: pg.PoolClient, tripIds: string[]): Promise<Map<string, TripStopRecord[]>> {
  const byTrip = new Map<string, TripStopRecord[]>();
  if (tripIds.length === 0) return byTrip;
  const { rows } = await client.query("select * from trip_stop where trip_id = any($1) order by trip_id, position", [tripIds]);
  for (const row of rows) {
    const list = byTrip.get(row.trip_id) ?? [];
    list.push({
      position: row.position,
      role: row.role,
      name: row.name,
      providerPlaceId: row.provider_place_id,
      lat: row.lat,
      lng: row.lng,
      visitMinutes: row.visit_minutes,
      source: row.source,
    });
    byTrip.set(row.trip_id, list);
  }
  return byTrip;
}

function toTrip(row: Record<string, any>, stops: TripStopRecord[]): TripRecord {
  return {
    id: row.id,
    status: row.status,
    version: row.version,
    title: row.title,
    arriveBy: row.arrive_by ? new Date(row.arrive_by).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    stops,
  };
}
