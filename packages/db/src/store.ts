import { createHash, randomBytes } from "node:crypto";
import { Preference, type LatLng, type PlanProposal, type PreferenceKey, type SavedPreference, type TripIntent } from "@wayfinder/contracts";

/** The storage port the API uses. PostgreSQL in production, in memory for tests and offline demos. */
export interface TripStore {
  /** Demo sign-in: a new user and a bearer token. The token is returned once and stored only as a hash. */
  createDemoUser(displayName: string, now: Date): Promise<{ userId: string; token: string; expiresAt: Date }>;
  userForToken(token: string): Promise<string | null>;

  saveProposal(userId: string, draft: ProposalDraft): Promise<string>;
  getProposal(userId: string, proposalId: string): Promise<StoredProposal | null>;
  /** Turns a pending proposal into a saved trip, exactly once per idempotency key. */
  confirmProposal(userId: string, proposalId: string, request: ConfirmRequest): Promise<ConfirmOutcome>;

  /** The plan a saved trip was confirmed from (its latest confirmed proposal), for a mid-trip change. */
  getTripPlan(userId: string, tripId: string): Promise<TripPlan | null>;

  listTrips(userId: string, limit: number): Promise<TripRecord[]>;
  getTrip(userId: string, tripId: string): Promise<TripRecord | null>;
  deleteTrip(userId: string, tripId: string): Promise<boolean>;

  /** Preferences the user saved on purpose: list, set (one per key), delete one, delete all. */
  listPreferences(userId: string): Promise<SavedPreference[]>;
  setPreference(userId: string, preference: Preference, now: Date): Promise<SavedPreference>;
  deletePreference(userId: string, key: PreferenceKey): Promise<boolean>;
  deleteAllPreferences(userId: string): Promise<number>;

  /** The user and everything they own: sessions, proposals, trips, preferences, keys. */
  deleteUser(userId: string): Promise<boolean>;
  /** For every user: ended sessions, and unconfirmed proposals and confirm keys a day past their use. */
  deleteExpired(): Promise<ExpiredCounts>;

  checkHealth(): Promise<boolean>;
}

export interface ExpiredCounts {
  proposals: number;
  sessions: number;
  keys: number;
}

export interface ProposalDraft {
  /** Stored without the route line: it starts at the user's exact position and can be recomputed. */
  proposal: PlanProposal;
  intent: TripIntent;
  /** The exact start. Only a rounded copy is stored (see `forStorage`). */
  origin: LatLng;
  expiresAt: Date;
  /** Set for a change to a saved trip: confirming it updates that trip, if still at this version. */
  edit?: { tripId: string; baseVersion: number };
}

export interface TripPlan {
  trip: TripRecord;
  intent: TripIntent;
  proposal: PlanProposal;
}

export interface StoredProposal {
  id: string;
  status: "pending" | "confirmed" | "rejected" | "expired";
  proposal: PlanProposal;
  intent: TripIntent;
  expiresAt: Date;
}

export interface ConfirmRequest {
  idempotencyKey: string;
  /** Hash of what was asked, so the same key cannot be reused for a different request. */
  requestHash: string;
  title?: string;
  now: Date;
}

export type ConfirmOutcome =
  | { kind: "confirmed"; trip: TripRecord; replayed: boolean }
  | { kind: "not_found" }
  | { kind: "not_pending"; status: string }
  | { kind: "expired" }
  | { kind: "key_reused" }
  /** The trip changed since this edit was planned (another device, another tab): plan it again. */
  | { kind: "version_conflict"; currentVersion: number };

export interface TripStopRecord {
  position: number;
  role: "origin" | "waypoint" | "destination";
  name: string;
  providerPlaceId: string | null;
  lat: number;
  lng: number;
  visitMinutes: number | null;
  source: "provider" | "user" | "device" | "simulated";
}

export interface TripRecord {
  id: string;
  status: "planned" | "active" | "completed" | "cancelled";
  version: number;
  title: string | null;
  arriveBy: string | null;
  createdAt: string;
  stops: TripStopRecord[];
}

export const PROPOSAL_TTL_MS = 30 * 60 * 1000;
/** Expired proposals and used confirm keys are kept this much longer, so a late confirm gets a clear answer. */
export const EXPIRED_GRACE_MS = 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

/** Three decimals is about 100 m: enough to show where a saved trip started, not the doorstep. */
export function coarse(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** The stops a confirmed proposal becomes. The start is saved coarsened; places keep their position. */
export function stopsFromProposal(proposal: PlanProposal, origin: LatLng): TripStopRecord[] {
  const minutes = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
  return [
    {
      position: 0,
      role: "origin",
      name: "Start (approximate)",
      providerPlaceId: null,
      lat: coarse(origin.lat),
      lng: coarse(origin.lng),
      visitMinutes: null,
      source: "device",
    },
    ...proposal.stops.map((s, i) => ({
      position: i + 1,
      role: "waypoint" as const,
      name: s.place.name,
      providerPlaceId: s.place.providerPlaceId,
      lat: s.place.location.lat,
      lng: s.place.location.lng,
      visitMinutes: minutes(s.arriveAt, s.leaveAt),
      source: s.place.source,
    })),
    {
      position: proposal.stops.length + 1,
      role: "destination",
      name: proposal.destination.name,
      providerPlaceId: proposal.destination.providerPlaceId,
      lat: proposal.destination.location.lat,
      lng: proposal.destination.location.lng,
      visitMinutes: null,
      source: proposal.destination.source,
    },
  ];
}

/** What a store keeps of a draft: no route line and only a rounded start, so never the exact position. */
export function forStorage(draft: ProposalDraft): Pick<ProposalDraft, "proposal" | "intent" | "origin"> {
  return {
    proposal: { ...draft.proposal, route: null },
    intent: draft.intent,
    origin: { lat: coarse(draft.origin.lat), lng: coarse(draft.origin.lng) },
  };
}

/** A stored row back into the contract. A row the contract does not know (an old key) is skipped. */
export function toSavedPreference(key: string, value: unknown, updatedAt: Date): SavedPreference | null {
  const parsed = Preference.safeParse({ key, value });
  return parsed.success ? { preference: parsed.data, updatedAt: updatedAt.toISOString() } : null;
}

/** Fixed order, so lists are the same in both stores. */
export const PREFERENCE_ORDER: PreferenceKey[] = ["avoid_tolls", "avoid_highways", "max_detour_minutes", "accessibility"];
