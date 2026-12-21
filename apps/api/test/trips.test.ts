import request from "supertest";
import { describe, expect, it } from "vitest";
import { testApp } from "./testApp.ts";

const home = { lat: 47.565, lng: -52.71 };
const timeZone = "America/St_Johns";

// What the fake model returns: the strict-mode shape, nulls for "not said".
const mallAndGas = {
  destination: { text: "the mall", category: null },
  stops: [{ query: { text: "gas station", category: "fuel" }, attributes: [], visitMinutes: null }],
  constraints: [],
  clarifications: [{ field: "destination", question: "Which mall do you mean?" }],
};
const harbourviewByNoon = {
  destination: { text: "Harbourview Mall", category: null },
  stops: [{ query: { text: "gas station", category: "fuel" }, attributes: [], visitMinutes: null }],
  constraints: [{ kind: "arrive_by", at: "2026-12-21T11:40:00-03:30", strength: "must", objective: null, minutes: null, feature: null }],
  clarifications: [],
};

async function signIn(app: Parameters<typeof request>[0], name = "Ann") {
  const response = await request(app).post("/api/v1/sessions").send({ displayName: name });
  expect(response.status).toBe(201);
  return { authorization: `Bearer ${response.body.token}` };
}

describe("trip planning API", () => {
  it("asks which mall, plans the chosen one, saves on confirm, and lists and deletes the trip", async () => {
    const { app, model } = testApp({ replies: [{ json: mallAndGas }] });
    const auth = await signIn(app);

    const first = await request(app).post("/api/v1/plans").set(auth).send({ text: "Take me to the mall, gas first", origin: home, timeZone });
    expect(first.status).toBe(200);
    expect(first.body.outcome.kind).toBe("clarify");
    expect(first.body.proposalId).toBeNull();
    expect(first.body.prompt).toBe("intent.extract@1");
    const [westgate, harbourview] = [...first.body.outcome.questions[0].options].reverse();
    expect(harbourview.name).toBe("Harbourview Mall (test)");
    expect(westgate.name).toContain("Westgate");

    const second = await request(app)
      .post("/api/v1/plans/replan")
      .set(auth)
      .send({ intent: first.body.outcome.intent, origin: home, timeZone, destinationPlaceId: harbourview.providerPlaceId });
    expect(second.status).toBe(200);
    expect(second.body.outcome.kind).toBe("proposal");
    expect(second.body.outcome.proposal.dataSource).toBe("simulated");
    expect(second.body.proposalId).toMatch(/^[0-9a-f-]{36}$/);
    expect(model.requests).toHaveLength(1); // the follow-up made no model call

    const confirm = () =>
      request(app).post(`/api/v1/proposals/${second.body.proposalId}/confirm`).set(auth).set("Idempotency-Key", "confirm-0001").send({});
    const saved = await confirm();
    expect(saved.status).toBe(201);
    expect(saved.body.trip.stops.map((s: { role: string }) => s.role)).toEqual(["origin", "waypoint", "destination"]);

    const again = await confirm();
    expect(again.status).toBe(200);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body.trip.id).toBe(saved.body.trip.id);

    const list = await request(app).get("/api/v1/trips").set(auth);
    expect(list.body.trips).toHaveLength(1);
    expect((await request(app).get(`/api/v1/trips/${saved.body.trip.id}`).set(auth)).status).toBe(200);
    expect((await request(app).delete(`/api/v1/trips/${saved.body.trip.id}`).set(auth)).status).toBe(204);
    expect((await request(app).get(`/api/v1/trips/${saved.body.trip.id}`).set(auth)).status).toBe(404);
  });

  it("explains a deadline conflict, and a chosen option gives a plan that meets it", async () => {
    const { app } = testApp({ replies: [{ json: harbourviewByNoon }] });
    const auth = await signIn(app);
    const first = await request(app).post("/api/v1/plans").set(auth).send({ text: "Harbourview Mall by 11:40, gas first", origin: home, timeZone });
    expect(first.body.outcome.kind).toBe("conflict");
    expect(first.body.outcome.explanation[0]).toBe("No plan meets every requirement.");
    const skip = first.body.outcome.options.find((o: { changes: { kind: string }[] }) => o.changes[0]!.kind === "drop_stop");

    const second = await request(app)
      .post("/api/v1/plans/replan")
      .set(auth)
      .send({ intent: first.body.outcome.intent, origin: home, timeZone, option: skip.changes[0] });
    expect(second.body.outcome.kind).toBe("proposal");
    expect(second.body.outcome.proposal.deadline).toMatchObject({ met: true });
  });

  it("keeps the user's words and offers manual entry when the model is down", async () => {
    const { app } = testApp({ replies: [] });
    const auth = await signIn(app);
    const response = await request(app).post("/api/v1/plans").set(auth).send({ text: "Take me to the mall", origin: home, timeZone });
    expect(response.status).toBe(200);
    expect(response.body.outcome).toMatchObject({ kind: "fallback", reason: "model_unavailable", userText: "Take me to the mall" });
  });

  it("needs a signed-in user for every trip route, but unknown paths are still 404", async () => {
    const { app } = testApp();
    expect((await request(app).get("/api/v1/trips")).status).toBe(401);
    expect((await request(app).post("/api/v1/plans").send({})).status).toBe(401);
    expect((await request(app).get("/api/v1/trips").set("authorization", "Bearer made-up-token-123456789")).status).toBe(401);
    expect((await request(app).get("/api/v1/nope")).status).toBe(404);
  });

  it("keeps one user's trips away from another", async () => {
    const { app } = testApp({ replies: [{ json: { ...harbourviewByNoon, constraints: [] } }] });
    const ann = await signIn(app, "Ann");
    const bob = await signIn(app, "Bob");
    const planned = await request(app).post("/api/v1/plans").set(ann).send({ text: "Harbourview Mall", origin: home, timeZone });
    const id = planned.body.proposalId;
    expect((await request(app).get(`/api/v1/proposals/${id}`).set(bob)).status).toBe(404);
    expect((await request(app).post(`/api/v1/proposals/${id}/confirm`).set(bob).set("Idempotency-Key", "bob-key-0001").send({})).status).toBe(404);
    const saved = await request(app).post(`/api/v1/proposals/${id}/confirm`).set(ann).set("Idempotency-Key", "ann-key-0001").send({});
    expect((await request(app).get(`/api/v1/trips/${saved.body.trip.id}`).set(bob)).status).toBe(404);
    expect((await request(app).delete(`/api/v1/trips/${saved.body.trip.id}`).set(bob)).status).toBe(404);
  });

  it("requires an Idempotency-Key and refuses one reused for a different request", async () => {
    const { app } = testApp({ replies: [{ json: { ...harbourviewByNoon, constraints: [] } }] });
    const auth = await signIn(app);
    const planned = await request(app).post("/api/v1/plans").set(auth).send({ text: "Harbourview Mall", origin: home, timeZone });
    const url = `/api/v1/proposals/${planned.body.proposalId}/confirm`;
    expect((await request(app).post(url).set(auth).send({})).status).toBe(400);
    expect((await request(app).post(url).set(auth).set("Idempotency-Key", "k1").send({})).status).toBe(400); // too short
    expect((await request(app).post(url).set(auth).set("Idempotency-Key", "key-00000001").send({ title: "Mall" })).status).toBe(201);
    const reused = await request(app).post(url).set(auth).set("Idempotency-Key", "key-00000001").send({ title: "Other" });
    expect(reused.status).toBe(422);
    const second = await request(app).post(url).set(auth).set("Idempotency-Key", "key-00000002").send({});
    expect(second.status).toBe(409);
  });

  it("rejects bad input with a clear 422 before any planning", async () => {
    const { app, model } = testApp();
    const auth = await signIn(app);
    const bad = await request(app).post("/api/v1/plans").set(auth).send({ text: "mall", origin: { lat: 200, lng: 0 }, timeZone: "Mars/Base" });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(["origin.lat", "timeZone"]);
    expect(model.requests).toHaveLength(0);
  });

  it("limits planning requests per user and says when to retry", async () => {
    const { app } = testApp({ overrides: { planRateLimit: { limit: 2, windowMs: 60_000 } } });
    const auth = await signIn(app);
    const plan = () => request(app).post("/api/v1/plans").set(auth).send({ text: "mall", origin: home, timeZone });
    expect((await plan()).status).toBe(200);
    expect((await plan()).status).toBe(200);
    const limited = await plan();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("turns demo sign-in off when asked (production)", async () => {
    const { app } = testApp({ overrides: { demoSignIn: false } });
    expect((await request(app).post("/api/v1/sessions").send({ displayName: "Ann" })).status).toBe(404);
  });
});
