import { describe, expect, it } from "vitest";
import { TripIntent, type Preference } from "@wayfinder/contracts";
import { FixtureMapsProvider, loadFixtureDataset, SYNTHETIC_DATASET_PATH } from "@wayfinder/maps";
import { applyPreferences, planTrip } from "../src/index.ts";

// Simulated places only (fictional, labelled "(test)").
const coffeeToMall = TripIntent.parse({
  destination: { text: "Westgate Shopping Centre" },
  stops: [{ query: { text: "coffee", category: "coffee" } }],
});
const accessibility: Preference = { key: "accessibility", value: { accessibleParking: true, wheelchairEntrance: false } };

describe("applyPreferences", () => {
  it("fills gaps with saved preferences and says which were used", () => {
    const { intent, used } = applyPreferences(coffeeToMall, [
      { key: "avoid_tolls", value: true },
      { key: "max_detour_minutes", value: 10 },
      accessibility,
    ]);
    expect(intent.constraints).toEqual([
      { kind: "avoid", feature: "tolls", strength: "prefer" },
      { kind: "max_detour_minutes", minutes: 10, strength: "prefer" },
    ]);
    expect(intent.stops[0]!.attributes).toEqual([{ name: "accessible_parking", strength: "must" }]);
    expect(used).toHaveLength(3);
  });

  it("lets the user's own words win and does not change the request it was given", () => {
    const said = TripIntent.parse({
      ...coffeeToMall,
      stops: [{ query: { text: "coffee" }, attributes: [{ name: "accessible_parking", strength: "prefer" }] }],
      constraints: [{ kind: "max_detour_minutes", minutes: 30, strength: "must" }],
    });
    const before = structuredClone(said);
    const { intent, used } = applyPreferences(said, [{ key: "max_detour_minutes", value: 5 }, accessibility]);
    expect(intent.constraints).toEqual(said.constraints);
    expect(intent.stops[0]!.attributes).toEqual([{ name: "accessible_parking", strength: "prefer" }]);
    expect(used).toEqual([]);
    expect(said).toEqual(before);
  });

  it("ignores a preference that is switched off, and a detour cap when there are no stops", () => {
    const noStops = TripIntent.parse({ destination: { text: "Harbourview Mall" } });
    expect(applyPreferences(noStops, [{ key: "avoid_highways", value: false }, { key: "max_detour_minutes", value: 5 }]).used).toEqual([]);
  });
});

describe("planTrip with saved preferences", () => {
  const maps = new FixtureMapsProvider(loadFixtureDataset(SYNTHETIC_DATASET_PATH));
  const ctx = { origin: { lat: 47.565, lng: -52.71 }, now: new Date("2026-12-21T15:00:00Z"), timeZone: "America/St_Johns" };
  const deps = { maps, registry: { sleeper: { sleep: async () => undefined } } };

  it("changes the chosen stop, says so, and keeps the user's request as it was", async () => {
    const without = await planTrip(coffeeToMall, ctx, deps);
    const withPref = await planTrip(coffeeToMall, { ...ctx, preferences: [accessibility] }, deps);
    if (without.kind !== "proposal" || withPref.kind !== "proposal") throw new Error("expected proposals");
    expect(without.proposal.stops[0]!.place.accessibleParking).toBe(false); // Busy Bean: the shortest detour
    expect(withPref.proposal.stops[0]!.place.accessibleParking).toBe(true);
    expect(withPref.proposal.notes).toContain("Only stops with accessible parking (your saved preference).");
    expect(withPref.intent).toEqual(coffeeToMall);
  });
});
