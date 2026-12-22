import request from "supertest";
import { describe, expect, it } from "vitest";
import { PlanResponse, SavedPreference, SavedTrip } from "@wayfinder/contracts";
import { testApp } from "./testApp.ts";

const origin = { lat: 47.565, lng: -52.71 };
const timeZone = "America/St_Johns";

async function signedIn() {
  const { app } = testApp();
  const session = await request(app).post("/api/v1/sessions").send({ displayName: "Ann" });
  return { app, auth: { authorization: `Bearer ${session.body.token}` } };
}

describe("what the web app relies on", () => {
  it("gets responses that match the shared contracts", async () => {
    const { app, auth } = await signedIn();
    const intent = { destination: { text: "Harbourview Mall" }, stops: [{ query: { text: "coffee", category: "coffee" } }] };
    const planned = await request(app).post("/api/v1/plans/replan").set(auth).send({ intent, origin, timeZone });
    const plan = PlanResponse.parse(planned.body);
    expect(plan.outcome.kind).toBe("proposal");

    const saved = await request(app).post(`/api/v1/proposals/${plan.proposalId}/confirm`).set(auth).set("idempotency-key", "web-contract-1").send({});
    expect(SavedTrip.parse(saved.body.trip).stops.map((s) => s.role)).toEqual(["origin", "waypoint", "destination"]);

    const preference = await request(app).put("/api/v1/preferences/avoid_tolls").set(auth).send({ value: true });
    expect(SavedPreference.parse(preference.body.preference).preference).toEqual({ key: "avoid_tolls", value: true });
  });

  it("applies every change of a combined option, whatever order the stops are named in", async () => {
    const { app, auth } = await signedIn();
    const intent = {
      destination: { text: "Harbourview Mall" },
      stops: [
        { query: { text: "coffee", category: "coffee" } },
        { query: { text: "pharmacy", category: "pharmacy" } },
        { query: { text: "fuel", category: "fuel" } },
      ],
    };
    const option = [
      { kind: "drop_stop", requestIndex: 0, label: "coffee" },
      { kind: "drop_stop", requestIndex: 1, label: "pharmacy" },
    ];
    const response = await request(app).post("/api/v1/plans/replan").set(auth).send({ intent, origin, timeZone, option });
    const { outcome } = PlanResponse.parse(response.body);
    expect(outcome.kind).toBe("proposal");
    expect(outcome.intent?.stops.map((s) => s.query.category)).toEqual(["fuel"]);
  });
});
