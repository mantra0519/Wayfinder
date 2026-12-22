import { describe, expect, it } from "vitest";
import { TripIntent, type PlanProposal } from "@wayfinder/contracts";
import { remainingIntent, TripChangeError } from "../src/index.ts";

const intent = TripIntent.parse({
  destination: { text: "Harbourview Mall" },
  stops: [{ query: { text: "gas", category: "fuel" } }, { query: { text: "pharmacy", category: "pharmacy" } }],
  constraints: [{ kind: "arrive_by", at: "2026-12-21T12:30:00-03:30", strength: "must" }],
});
// The saved plan visits the pharmacy (request 1) first, then the gas station (request 0).
const proposal = { stops: [{ requestIndex: 1 }, { requestIndex: 0 }] } as unknown as PlanProposal;
const coffee = { query: { text: "coffee", category: "coffee" as const }, attributes: [] };

describe("remainingIntent", () => {
  it("takes out visited stops in the saved order, adds the new stop, and keeps the deadline", () => {
    const next = remainingIntent(intent, proposal, 1, { kind: "add_stop", stop: coffee });
    expect(next.stops.map((s) => s.query.text)).toEqual(["gas", "coffee"]);
    expect(next.constraints).toEqual(intent.constraints);
  });

  it("drops a stop by its position in the saved trip", () => {
    expect(remainingIntent(intent, proposal, 0, { kind: "drop_stop", position: 2 }).stops.map((s) => s.query.text)).toEqual(["pharmacy"]);
  });

  it("refuses a stop already behind the user, a position that does not exist, and a sixth stop", () => {
    expect(() => remainingIntent(intent, proposal, 1, { kind: "drop_stop", position: 1 })).toThrow(TripChangeError);
    expect(() => remainingIntent(intent, proposal, 0, { kind: "drop_stop", position: 3 })).toThrow(TripChangeError);
    expect(() => remainingIntent(intent, proposal, 3, { kind: "from_here" })).toThrow(TripChangeError);
    const full = TripIntent.parse({ ...intent, stops: Array.from({ length: 5 }, () => coffee) });
    const fullPlan = { stops: full.stops.map((_, i) => ({ requestIndex: i })) } as unknown as PlanProposal;
    expect(() => remainingIntent(full, fullPlan, 0, { kind: "add_stop", stop: coffee })).toThrow(/at most 5/);
  });
});
