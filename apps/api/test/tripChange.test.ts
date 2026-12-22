import request from "supertest";
import { describe, expect, it } from "vitest";
import { testApp } from "./testApp.ts";

// Fake model, simulated places, in-memory store.
const home = { lat: 47.565, lng: -52.71 };
const atNorthFuel = { lat: 47.564, lng: -52.73 }; // the first stop, simulated
const timeZone = "America/St_Johns";
const gasThenMallByNoon = {
  destination: { text: "Harbourview Mall" },
  stops: [{ query: { text: "gas station", category: "fuel" } }],
  constraints: [{ kind: "arrive_by", at: "2026-12-21T12:00:00-03:30", strength: "must" }],
};
const coffee = { query: { text: "coffee", category: "coffee" }, attributes: [] };

async function savedTrip() {
  const { app } = testApp();
  const signIn = await request(app).post("/api/v1/sessions").send({ displayName: "Ann" });
  const auth = { authorization: `Bearer ${signIn.body.token}` };
  const planned = await request(app).post("/api/v1/plans/replan").set(auth).send({ intent: gasThenMallByNoon, origin: home, timeZone });
  const saved = await request(app).post(`/api/v1/proposals/${planned.body.proposalId}/confirm`).set(auth).set("Idempotency-Key", "trip-000001").send({});
  expect(saved.status).toBe(201);
  return { app, auth, trip: saved.body.trip };
}

describe("mid-trip change", () => {
  it("adds a stop from the current position, keeps the deadline, and updates the trip on confirm", async () => {
    const { app, auth, trip } = await savedTrip();
    const change = await request(app)
      .post(`/api/v1/trips/${trip.id}/replan`)
      .set(auth)
      .send({ baseVersion: 1, origin: atNorthFuel, timeZone, visitedStops: 1, change: { kind: "add_stop", stop: coffee } });
    expect(change.status).toBe(200);
    expect(change.body).toMatchObject({ tripId: trip.id, baseVersion: 1 });
    const proposal = change.body.outcome.proposal;
    expect(proposal.stops.map((s: { place: { name: string } }) => s.place.name)).toEqual([expect.stringContaining("Coffee")]);
    expect(proposal.deadline).toMatchObject({ at: "2026-12-21T12:00:00-03:30", strength: "must", met: true });

    const confirmed = await request(app).post(`/api/v1/proposals/${change.body.proposalId}/confirm`).set(auth).set("Idempotency-Key", "edit-000001").send({});
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.trip).toMatchObject({ id: trip.id, version: 2, arriveBy: "2026-12-21T15:30:00.000Z" });
    expect((await request(app).get("/api/v1/trips").set(auth)).body.trips).toHaveLength(1);
  });

  it("refuses a change planned on an old version, both when planning and when confirming", async () => {
    const { app, auth, trip } = await savedTrip();
    const plan = () =>
      request(app).post(`/api/v1/trips/${trip.id}/replan`).set(auth).send({ baseVersion: 1, origin: atNorthFuel, timeZone, visitedStops: 1, change: { kind: "from_here" } });
    const first = await plan();
    const second = await plan(); // a second device, same moment
    await request(app).post(`/api/v1/proposals/${first.body.proposalId}/confirm`).set(auth).set("Idempotency-Key", "edit-000001").send({}).expect(201);

    const late = await request(app).post(`/api/v1/proposals/${second.body.proposalId}/confirm`).set(auth).set("Idempotency-Key", "edit-000002").send({});
    expect(late.status).toBe(409);
    expect(late.body.error.message).toContain("now version 2");
    expect((await plan()).status).toBe(409);
  });

  it("explains and offers options when the change no longer fits the deadline", async () => {
    const { app, auth, trip } = await savedTrip();
    const tooMuch = await request(app)
      .post(`/api/v1/trips/${trip.id}/replan`)
      .set(auth)
      .send({
        baseVersion: 1,
        origin: { lat: 47.53, lng: -52.7 }, // far from the mall, simulated
        timeZone,
        visitedStops: 1,
        change: { kind: "add_stop", stop: { ...coffee, visitMinutes: 30 } },
      });
    expect(tooMuch.status).toBe(200);
    expect(tooMuch.body.outcome.kind).toBe("conflict");
    expect(tooMuch.body.proposalId).toBeNull();
    const kinds = tooMuch.body.outcome.options.map((o: { changes: { kind: string }[] }) => o.changes[0]!.kind);
    expect(kinds).toContain("drop_stop");
  });

  it("refuses a stop that is already behind, an unknown trip, and another user's trip", async () => {
    const { app, auth, trip } = await savedTrip();
    const body = { baseVersion: 1, origin: atNorthFuel, timeZone, visitedStops: 1, change: { kind: "drop_stop", position: 1 } };
    expect((await request(app).post(`/api/v1/trips/${trip.id}/replan`).set(auth).send(body)).status).toBe(422);
    expect((await request(app).post("/api/v1/trips/00000000-0000-4000-8000-000000000000/replan").set(auth).send(body)).status).toBe(404);
    const bob = await request(app).post("/api/v1/sessions").send({ displayName: "Bob" });
    const asBob = { authorization: `Bearer ${bob.body.token}` };
    expect((await request(app).post(`/api/v1/trips/${trip.id}/replan`).set(asBob).send(body)).status).toBe(404);
  });
});
