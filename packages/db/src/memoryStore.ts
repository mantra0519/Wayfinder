import { randomUUID } from "node:crypto";
import {
  EXPIRED_GRACE_MS,
  forStorage,
  hashToken,
  newToken,
  PREFERENCE_ORDER,
  SESSION_TTL_MS,
  stopsFromProposal,
  type ConfirmOutcome,
  type ConfirmRequest,
  type ProposalDraft,
  type StoredProposal,
  type TripPlan,
  type TripRecord,
  type TripStore,
} from "./store.ts";
import type { Preference, PreferenceKey, SavedPreference } from "@wayfinder/contracts";

interface ProposalRow extends StoredProposal {
  userId: string;
  origin: ProposalDraft["origin"];
  tripId?: string;
  baseVersion?: number;
  decidedAt?: Date;
}

/**
 * Same behaviour as the PostgreSQL store, kept in memory. Used by the API tests and the offline
 * demo; the shared contract tests run against both so they cannot drift apart.
 */
export class InMemoryTripStore implements TripStore {
  private readonly users = new Set<string>();
  private readonly sessions = new Map<string, { userId: string; expiresAt: Date }>();
  private readonly proposals = new Map<string, ProposalRow>();
  private readonly trips = new Map<string, TripRecord & { userId: string }>();
  private readonly keys = new Map<string, { requestHash: string; tripId: string; createdAt: Date }>();
  private readonly preferences = new Map<string, Map<PreferenceKey, SavedPreference>>();

  constructor(private readonly clock: () => Date = () => new Date()) {}

  async createDemoUser(_displayName: string, now: Date) {
    const userId = randomUUID();
    this.users.add(userId);
    const token = newToken();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    this.sessions.set(hashToken(token).toString("hex"), { userId, expiresAt });
    return { userId, token, expiresAt };
  }

  async userForToken(token: string) {
    const session = this.sessions.get(hashToken(token).toString("hex"));
    return session && session.expiresAt > this.clock() ? session.userId : null;
  }

  async saveProposal(userId: string, draft: ProposalDraft) {
    const id = randomUUID();
    this.proposals.set(id, {
      id,
      userId,
      status: "pending",
      ...structuredClone(forStorage(draft)),
      expiresAt: draft.expiresAt,
      ...(draft.edit ? { tripId: draft.edit.tripId, baseVersion: draft.edit.baseVersion } : {}),
    });
    return id;
  }

  async getProposal(userId: string, proposalId: string) {
    const row = this.proposals.get(proposalId);
    if (!row || row.userId !== userId) return null;
    const { userId: _u, origin: _o, tripId: _t, baseVersion: _b, decidedAt: _d, ...stored } = row;
    return structuredClone(stored);
  }

  async confirmProposal(userId: string, proposalId: string, request: ConfirmRequest): Promise<ConfirmOutcome> {
    const keyId = `${userId}:${request.idempotencyKey}`;
    const seen = this.keys.get(keyId);
    if (seen) {
      if (seen.requestHash !== request.requestHash) return { kind: "key_reused" };
      const trip = await this.getTrip(userId, seen.tripId);
      return trip ? { kind: "confirmed", trip, replayed: true } : { kind: "not_found" };
    }
    const row = this.proposals.get(proposalId);
    if (!row || row.userId !== userId) return { kind: "not_found" };
    if (row.status !== "pending") return { kind: "not_pending", status: row.status };
    if (row.expiresAt <= request.now) return { kind: "expired" };

    if (row.tripId && row.baseVersion !== undefined) {
      const existing = this.trips.get(row.tripId);
      if (!existing || existing.userId !== userId) return { kind: "not_found" };
      if (existing.version !== row.baseVersion) return { kind: "version_conflict", currentVersion: existing.version };
      existing.version += 1;
      existing.arriveBy = row.proposal.deadline ? new Date(row.proposal.deadline.at).toISOString() : null;
      existing.stops = stopsFromProposal(row.proposal, row.origin);
      if (request.title) existing.title = request.title;
      row.status = "confirmed";
      row.decidedAt = request.now;
      this.keys.set(keyId, { createdAt: request.now, requestHash: request.requestHash, tripId: existing.id });
      const { userId: _u, ...record } = existing;
      return { kind: "confirmed", trip: structuredClone(record), replayed: false };
    }

    const trip: TripRecord & { userId: string } = {
      id: randomUUID(),
      userId,
      status: "planned",
      version: 1,
      title: request.title ?? row.proposal.destination.name,
      arriveBy: row.proposal.deadline ? new Date(row.proposal.deadline.at).toISOString() : null,
      createdAt: request.now.toISOString(),
      stops: stopsFromProposal(row.proposal, row.origin),
    };
    this.trips.set(trip.id, trip);
    row.status = "confirmed";
    row.tripId = trip.id;
    row.decidedAt = request.now;
    this.keys.set(keyId, { createdAt: request.now, requestHash: request.requestHash, tripId: trip.id });
    const { userId: _u, ...record } = trip;
    return { kind: "confirmed", trip: structuredClone(record), replayed: false };
  }

  async getTripPlan(userId: string, tripId: string): Promise<TripPlan | null> {
    const trip = await this.getTrip(userId, tripId);
    if (!trip) return null;
    const confirmed = [...this.proposals.values()]
      .filter((p) => p.userId === userId && p.tripId === tripId && p.status === "confirmed")
      .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0))[0];
    return confirmed ? { trip, intent: structuredClone(confirmed.intent), proposal: structuredClone(confirmed.proposal) } : null;
  }

  async listTrips(userId: string, limit: number) {
    return [...this.trips.values()]
      .filter((t) => t.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(({ userId: _u, ...t }) => structuredClone(t));
  }

  async getTrip(userId: string, tripId: string) {
    const trip = this.trips.get(tripId);
    if (!trip || trip.userId !== userId) return null;
    const { userId: _u, ...record } = trip;
    return structuredClone(record);
  }

  async deleteTrip(userId: string, tripId: string) {
    const trip = this.trips.get(tripId);
    if (!trip || trip.userId !== userId) return false;
    this.trips.delete(tripId);
    // Mirrors "on delete cascade": the confirmed proposal goes with its trip.
    for (const [id, p] of this.proposals) if (p.tripId === tripId) this.proposals.delete(id);
    return true;
  }

  async listPreferences(userId: string) {
    const saved = this.preferences.get(userId);
    if (!saved) return [];
    return PREFERENCE_ORDER.flatMap((key) => (saved.has(key) ? [structuredClone(saved.get(key)!)] : []));
  }

  async setPreference(userId: string, preference: Preference, now: Date) {
    const saved = this.preferences.get(userId) ?? new Map<PreferenceKey, SavedPreference>();
    const row = { preference: structuredClone(preference), updatedAt: now.toISOString() };
    saved.set(preference.key, row);
    this.preferences.set(userId, saved);
    return structuredClone(row);
  }

  async deletePreference(userId: string, key: PreferenceKey) {
    return this.preferences.get(userId)?.delete(key) ?? false;
  }

  async deleteAllPreferences(userId: string) {
    const count = this.preferences.get(userId)?.size ?? 0;
    this.preferences.delete(userId);
    return count;
  }

  async deleteUser(userId: string) {
    for (const [id, s] of this.sessions) if (s.userId === userId) this.sessions.delete(id);
    for (const [id, p] of this.proposals) if (p.userId === userId) this.proposals.delete(id);
    for (const [id, t] of this.trips) if (t.userId === userId) this.trips.delete(id);
    for (const id of this.keys.keys()) if (id.startsWith(`${userId}:`)) this.keys.delete(id);
    this.preferences.delete(userId);
    return this.users.delete(userId);
  }

  async deleteExpired() {
    const now = this.clock();
    const dayAgo = new Date(now.getTime() - EXPIRED_GRACE_MS);
    const removed = { proposals: 0, sessions: 0, keys: 0 };
    for (const [id, p] of this.proposals) if (p.status === "pending" && p.expiresAt < dayAgo && this.proposals.delete(id)) removed.proposals++;
    for (const [id, s] of this.sessions) if (s.expiresAt < now && this.sessions.delete(id)) removed.sessions++;
    for (const [id, k] of this.keys) if (k.createdAt < dayAgo && this.keys.delete(id)) removed.keys++;
    return removed;
  }

  async checkHealth() {
    return true;
  }
}
