import { randomUUID } from "node:crypto";
import { PlanProposal, TripIntent } from "@wayfinder/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import type { TripStore } from "../src/store.ts";

// Simulated places and times only.
const place = (id: string, name: string, lat: number, lng: number) => ({
  providerPlaceId: `synthetic:${id}`,
  name,
  location: { lat, lng },
  accessibleParking: true,
  wheelchairEntrance: true,
  openNow: true,
  source: "simulated" as const,
});

export const sampleProposal = PlanProposal.parse({
  status: "pending",
  departAt: "2026-12-21T11:30:00-03:30",
  arriveAt: "2026-12-21T11:48:00-03:30",
  destination: place("harbourview-mall", "Harbourview Mall (test)", 47.5605, -52.752),
  stops: [
    {
      requestIndex: 0,
      place: place("fuel-north", "North Fuel Stop (test)", 47.564, -52.73),
      arriveAt: "2026-12-21T11:34:00-03:30",
      leaveAt: "2026-12-21T11:39:00-03:30",
      visitMinutesSource: "default",
    },
  ],
  deadline: { at: "2026-12-21T12:00:00-03:30", strength: "must", met: true },
  route: {
    legs: [{ distanceMeters: 2000, durationSeconds: 240 }],
    polyline: [
      { lat: 47.565123, lng: -52.710456 },
      { lat: 47.5605, lng: -52.752 },
    ],
    distanceMeters: 2000,
    durationSeconds: 240,
    trafficAware: false,
    source: "simulated",
  },
  explanation: ["Stops in this order: North Fuel Stop (test)."],
  notes: [],
  dataSource: "simulated",
});

export const sampleIntent = TripIntent.parse({ destination: { text: "Harbourview Mall" }, stops: [{ query: { text: "gas" } }] });
const origin = { lat: 47.565123, lng: -52.710456 };
const now = new Date("2026-12-21T15:00:00Z");
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

/** The behaviour every TripStore must have. Run against memory in unit tests and PostgreSQL in integration. */
export function storeContract(name: string, makeStore: () => TripStore | Promise<TripStore>) {
  describe(`${name}: TripStore contract`, () => {
    let store: TripStore;
    let ann: string;
    let bob: string;
    const draft = (expiresInMinutes = 30) => ({ proposal: sampleProposal, intent: sampleIntent, origin, expiresAt: later(expiresInMinutes) });
    const confirm = (userId: string, proposalId: string, key = "key-00000001", hash = "h1") =>
      store.confirmProposal(userId, proposalId, { idempotencyKey: key, requestHash: hash, now });

    beforeEach(async () => {
      store = await makeStore();
      ann = (await store.createDemoUser("Ann", now)).userId;
      bob = (await store.createDemoUser("Bob", now)).userId;
    });

    it("resolves a session token to its user, and nothing else", async () => {
      const session = await store.createDemoUser("Cy", now);
      expect(await store.userForToken(session.token)).toBe(session.userId);
      expect(await store.userForToken("not-a-real-token")).toBeNull();
    });

    it("saves a proposal without the route line and shows it only to its owner", async () => {
      const id = await store.saveProposal(ann, draft());
      const stored = await store.getProposal(ann, id);
      expect(stored).toMatchObject({ id, status: "pending" });
      expect(stored!.proposal.route).toBeNull();
      expect(stored!.proposal.destination.name).toBe("Harbourview Mall (test)");
      expect(await store.getProposal(bob, id)).toBeNull();
    });

    it("turns a confirmed proposal into a trip, with the start saved only roughly", async () => {
      const id = await store.saveProposal(ann, draft());
      const outcome = await confirm(ann, id);
      if (outcome.kind !== "confirmed") throw new Error(outcome.kind);
      expect(outcome.replayed).toBe(false);
      expect(outcome.trip).toMatchObject({ status: "planned", version: 1, title: "Harbourview Mall (test)", arriveBy: "2026-12-21T15:30:00.000Z" });
      expect(outcome.trip.stops.map((s) => [s.role, s.name, s.visitMinutes])).toEqual([
        ["origin", "Start (approximate)", null],
        ["waypoint", "North Fuel Stop (test)", 5],
        ["destination", "Harbourview Mall (test)", null],
      ]);
      expect(outcome.trip.stops[0]).toMatchObject({ lat: 47.565, lng: -52.71, source: "device" });
      expect((await store.getProposal(ann, id))!.status).toBe("confirmed");
    });

    it("replays the same answer for a repeated key, and saves one trip", async () => {
      const id = await store.saveProposal(ann, draft());
      const first = await confirm(ann, id);
      const second = await confirm(ann, id);
      expect(second).toMatchObject({ kind: "confirmed", replayed: true });
      if (first.kind !== "confirmed" || second.kind !== "confirmed") throw new Error("expected trips");
      expect(second.trip.id).toBe(first.trip.id);
      expect(await store.listTrips(ann, 10)).toHaveLength(1);
    });

    it("saves one trip when the same confirm arrives twice at once", async () => {
      const id = await store.saveProposal(ann, draft());
      const results = await Promise.all([confirm(ann, id), confirm(ann, id)]);
      const trips = results.map((r) => (r.kind === "confirmed" ? r.trip.id : r.kind));
      expect(new Set(trips).size).toBe(1);
      expect(results.filter((r) => r.kind === "confirmed" && !r.replayed)).toHaveLength(1);
      expect(await store.listTrips(ann, 10)).toHaveLength(1);
    });

    it("refuses a key reused for a different request, and a second confirm with a new key", async () => {
      const id = await store.saveProposal(ann, draft());
      await confirm(ann, id);
      expect(await confirm(ann, id, "key-00000001", "different")).toEqual({ kind: "key_reused" });
      expect(await confirm(ann, id, "key-00000002")).toEqual({ kind: "not_pending", status: "confirmed" });
    });

    it("refuses an expired proposal, and a key that failed can be used again", async () => {
      const id = await store.saveProposal(ann, draft(-1));
      expect(await confirm(ann, id)).toEqual({ kind: "expired" });
      const fresh = await store.saveProposal(ann, draft());
      expect(await store.confirmProposal(ann, fresh, { idempotencyKey: "key-00000001", requestHash: "h2", now })).toMatchObject({
        kind: "confirmed",
      });
    });

    it("keeps every user's trips and proposals apart", async () => {
      const id = await store.saveProposal(ann, draft());
      expect(await confirm(bob, id)).toEqual({ kind: "not_found" });
      const outcome = await confirm(ann, id);
      if (outcome.kind !== "confirmed") throw new Error(outcome.kind);
      expect(await store.listTrips(bob, 10)).toEqual([]);
      expect(await store.getTrip(bob, outcome.trip.id)).toBeNull();
      expect(await store.deleteTrip(bob, outcome.trip.id)).toBe(false);
      expect(await store.getTrip(ann, outcome.trip.id)).not.toBeNull();
    });

    it("answers not found for ids that do not exist or are not ids", async () => {
      expect(await confirm(ann, randomUUID())).toEqual({ kind: "not_found" });
      expect(await confirm(ann, "not-a-uuid")).toEqual({ kind: "not_found" });
      expect(await store.getTrip(ann, "not-a-uuid")).toBeNull();
    });

    it("deletes a trip for good, and a replay afterwards finds nothing", async () => {
      const id = await store.saveProposal(ann, draft());
      const outcome = await confirm(ann, id);
      if (outcome.kind !== "confirmed") throw new Error(outcome.kind);
      expect(await store.deleteTrip(ann, outcome.trip.id)).toBe(true);
      expect(await store.getTrip(ann, outcome.trip.id)).toBeNull();
      expect(await store.deleteTrip(ann, outcome.trip.id)).toBe(false);
      expect(await confirm(ann, id)).toEqual({ kind: "not_found" });
    });

    it("lists the newest trips first, up to the limit", async () => {
      for (const key of ["key-0000000a", "key-0000000b", "key-0000000c"]) {
        const id = await store.saveProposal(ann, draft());
        await store.confirmProposal(ann, id, { idempotencyKey: key, requestHash: key, now: new Date(now.getTime() + key.charCodeAt(11) * 1000) });
      }
      const trips = await store.listTrips(ann, 2);
      expect(trips).toHaveLength(2);
      expect(trips[0]!.createdAt > trips[1]!.createdAt).toBe(true);
    });
  });
}
