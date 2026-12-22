import { describe, expect, it } from "vitest";
import { TripIntent } from "@wayfinder/contracts";
import { FixtureDisruptionFeed, FixtureMapsProvider, loadFixtureDataset, SYNTHETIC_DATASET_PATH, type DisruptionFeed } from "@wayfinder/maps";
import { DependencyError } from "@wayfinder/resilience";
import { planTrip } from "../src/index.ts";

// Simulated places and a simulated closure on the direct road to Harbourview Mall (test).
const maps = new FixtureMapsProvider(loadFixtureDataset(SYNTHETIC_DATASET_PATH));
const ctx = { origin: { lat: 47.565, lng: -52.71 }, now: new Date("2026-12-21T15:00:00Z"), timeZone: "America/St_Johns" };
const noWait = { sleeper: { sleep: async () => undefined } };
const toMall = TripIntent.parse({ destination: { text: "Harbourview Mall" } });
const minutes = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 60_000;

describe("planTrip with a disruption feed", () => {
  it("adds the reported delay to the arrival, says where the report comes from, and gives a range", async () => {
    const calm = await planTrip(toMall, ctx, { maps, registry: noWait });
    const closed = await planTrip(toMall, ctx, { maps, disruptions: new FixtureDisruptionFeed(), registry: noWait });
    if (calm.kind !== "proposal" || closed.kind !== "proposal") throw new Error("expected proposals");
    expect(minutes(calm.proposal.arriveAt, closed.proposal.arriveAt)).toBeCloseTo(12, 5);
    expect(closed.proposal.disruptions).toEqual([expect.objectContaining({ id: "sim-closure-1", delayMinutes: 12, source: "simulated" })]);
    expect(closed.proposal.notes.join(" ")).toContain("about 12 min added (simulated report, 11:20 AM)");
    expect(closed.proposal.dataSource).toBe("simulated");
    expect(closed.trace.map((t) => t.tool)).toContain("get_disruptions");
    expect(calm.proposal.disruptions).toEqual([]);

    const { earliest, latest } = closed.proposal.arrivalRange!;
    expect(earliest < closed.proposal.arriveAt && closed.proposal.arriveAt < latest).toBe(true);
  });

  it("turns a deadline the closure breaks into a conflict that names the closure", async () => {
    const tight = TripIntent.parse({ ...toMall, constraints: [{ kind: "arrive_by", at: "2026-12-21T11:45:00-03:30", strength: "must" }] });
    const calm = await planTrip(tight, ctx, { maps, registry: noWait });
    const closed = await planTrip(tight, ctx, { maps, disruptions: new FixtureDisruptionFeed(), registry: noWait });
    expect(calm.kind).toBe("proposal");
    if (closed.kind !== "conflict") throw new Error(`expected conflict, got ${closed.kind}`);
    expect(closed.explanation.at(-1)).toContain("These times include: Simulated lane closure");
    expect(closed.options.map((o) => o.changes[0]!.kind)).toContain("extend_deadline");
  });

  it("still plans, and says so, when the feed fails", async () => {
    const broken: DisruptionFeed = {
      name: "broken",
      disruptionsNear: async () => {
        throw new DependencyError("disruptions", "unavailable", "503");
      },
    };
    const outcome = await planTrip(toMall, ctx, { maps, disruptions: broken, registry: noWait });
    if (outcome.kind !== "proposal") throw new Error("expected a proposal");
    expect(outcome.proposal.notes).toContain("Could not check for road disruptions, so none are counted in these times.");
  });
});
