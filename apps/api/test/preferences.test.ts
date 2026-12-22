import request from "supertest";
import { describe, expect, it } from "vitest";
import { testApp } from "./testApp.ts";

// Fake model, simulated places, in-memory store.
const home = { lat: 47.565, lng: -52.71 };
const timeZone = "America/St_Johns";
const coffeeToWestgate = {
  destination: { text: "Westgate Shopping Centre" },
  stops: [{ query: { text: "coffee", category: "coffee" } }],
};

async function signIn(app: Parameters<typeof request>[0], name = "Ann") {
  const response = await request(app).post("/api/v1/sessions").send({ displayName: name });
  return { authorization: `Bearer ${response.body.token}` };
}

describe("preferences API", () => {
  it("saves, shows, replaces and deletes preferences, one user at a time", async () => {
    const { app } = testApp();
    const ann = await signIn(app);
    const bob = await signIn(app, "Bob");

    const put = await request(app).put("/api/v1/preferences/avoid_tolls").set(ann).send({ value: true });
    expect(put.status).toBe(200);
    expect(put.body.preference.preference).toEqual({ key: "avoid_tolls", value: true });
    await request(app).put("/api/v1/preferences/max_detour_minutes").set(ann).send({ value: 10 }).expect(200);
    await request(app).put("/api/v1/preferences/avoid_tolls").set(ann).send({ value: false }).expect(200);

    const list = await request(app).get("/api/v1/preferences").set(ann);
    expect(list.body.preferences.map((p: { preference: unknown }) => p.preference)).toEqual([
      { key: "avoid_tolls", value: false },
      { key: "max_detour_minutes", value: 10 },
    ]);
    expect((await request(app).get("/api/v1/preferences").set(bob)).body.preferences).toEqual([]);

    await request(app).delete("/api/v1/preferences/avoid_tolls").set(ann).expect(204);
    await request(app).delete("/api/v1/preferences/avoid_tolls").set(ann).expect(404);
    await request(app).delete("/api/v1/preferences").set(ann).expect(204);
    expect((await request(app).get("/api/v1/preferences").set(ann)).body.preferences).toEqual([]);
  });

  it("refuses unknown keys, wrong values, a stored home location, and no sign-in", async () => {
    const { app } = testApp();
    const ann = await signIn(app);
    await request(app).put("/api/v1/preferences/usual_destination").set(ann).send({ value: { lat: 47.5, lng: -52.7 } }).expect(404);
    const bad = await request(app).put("/api/v1/preferences/max_detour_minutes").set(ann).send({ value: 500 });
    expect(bad.status).toBe(422);
    await request(app).put("/api/v1/preferences/avoid_tolls").set(ann).send({ value: "yes", extra: 1 }).expect(422);
    await request(app).get("/api/v1/preferences").expect(401);
  });

  it("uses a saved preference in the next plan, and stops using it once deleted", async () => {
    const { app } = testApp();
    const ann = await signIn(app);
    const plan = () => request(app).post("/api/v1/plans/replan").set(ann).send({ intent: coffeeToWestgate, origin: home, timeZone });

    const before = await plan();
    expect(before.body.outcome.proposal.stops[0].place.accessibleParking).toBe(false);

    await request(app).put("/api/v1/preferences/accessibility").set(ann).send({ value: { accessibleParking: true, wheelchairEntrance: false } }).expect(200);
    const withPref = await plan();
    expect(withPref.body.outcome.proposal.stops[0].place.accessibleParking).toBe(true);
    expect(withPref.body.outcome.proposal.notes).toContain("Only stops with accessible parking (your saved preference).");
    expect(withPref.body.outcome.intent.stops[0].attributes).toEqual([]); // the request itself is unchanged

    await request(app).delete("/api/v1/preferences/accessibility").set(ann).expect(204);
    const after = await plan();
    expect(after.body.outcome.proposal.stops[0].place.accessibleParking).toBe(false);
  });
});
