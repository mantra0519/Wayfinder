import { describe, expect, it } from "vitest";
import { RequestedStop, type Place } from "@wayfinder/contracts";
import { FixtureMapsProvider, loadFixtureDataset, SYNTHETIC_DATASET_PATH } from "@wayfinder/maps";
import { chooseDestination, filterStopCandidates, toSummary } from "../src/orchestrator/choosePlaces.ts";
import { ComputeRouteArgs, ComputeRouteMatrixArgs, DEFAULT_ALLOW_LIST, mapsTools, SearchNearbyArgs } from "../src/tools/mapsTools.ts";
import { ToolRegistry } from "../src/tools/registry.ts";

const dataset = loadFixtureDataset(SYNTHETIC_DATASET_PATH);
const byId = (id: string) => dataset.places.find((p) => p.providerPlaceId === `synthetic:${id}`)!;
const malls = [byId("harbourview-mall"), byId("westgate-centre")];

describe("chooseDestination", () => {
  it("asks when several places match every word", () => {
    expect(chooseDestination("the mall", malls, { modelSaysAmbiguous: false })).toMatchObject({ kind: "ask" });
  });

  it("chooses the one place that matches every word, even if the model hesitated", () => {
    const choice = chooseDestination("Westgate mall", malls, { modelSaysAmbiguous: true });
    expect(choice).toEqual({ kind: "chosen", place: malls[1] });
  });

  it("takes the provider's first result for a loose match unless the model flagged ambiguity", () => {
    expect(chooseDestination("outlet centre", malls, { modelSaysAmbiguous: false })).toEqual({ kind: "chosen", place: malls[0] });
    expect(chooseDestination("outlet centre", malls, { modelSaysAmbiguous: true })).toMatchObject({ kind: "ask" });
  });

  it("uses the user's earlier pick, and asks again if that place is no longer offered", () => {
    expect(chooseDestination("the mall", malls, { modelSaysAmbiguous: true, chosenPlaceId: "synthetic:westgate-centre" })).toEqual({
      kind: "chosen",
      place: malls[1],
    });
    expect(chooseDestination("the mall", malls, { modelSaysAmbiguous: true, chosenPlaceId: "synthetic:gone" })).toMatchObject({
      kind: "ask",
    });
  });

  it("reports nothing found", () => {
    expect(chooseDestination("airport", [], { modelSaysAmbiguous: false })).toEqual({ kind: "not_found" });
  });
});

describe("filterStopCandidates", () => {
  const cafes = [byId("busy-bean"), byId("promo-cafe"), byId("quiet-cup")];
  const stop = (attributes: unknown[]) => RequestedStop.parse({ query: { text: "coffee" }, attributes });

  it("drops places that do not confirm a must attribute; unknown is not a yes", () => {
    const unknownParking: Place = { ...byId("quiet-cup"), accessibleParking: null };
    const kept = filterStopCandidates(stop([{ name: "accessible_parking", strength: "must" }]), [...cafes, unknownParking]);
    expect(kept.candidates.map((p) => p.providerPlaceId)).toEqual(["synthetic:promo-cafe", "synthetic:quiet-cup"]);
  });

  it("keeps only the places that meet a prefer attribute, so the route step cannot pick a weaker one", () => {
    const kept = filterStopCandidates(stop([{ name: "accessible_parking", strength: "prefer" }]), cafes);
    expect(kept.candidates.map((p) => p.providerPlaceId)).toEqual(["synthetic:promo-cafe", "synthetic:quiet-cup"]);
  });

  it("keeps every place when none meets a prefer attribute", () => {
    const none = cafes.map((p) => ({ ...p, accessibleParking: false }));
    expect(filterStopCandidates(stop([{ name: "accessible_parking", strength: "prefer" }]), none).candidates).toHaveLength(cafes.length);
  });

  it("lists attributes the data cannot confirm instead of pretending", () => {
    expect(filterStopCandidates(stop([{ name: "quiet", strength: "must" }]), cafes).unchecked).toEqual(["quiet"]);
  });

  it("leaves the provider's description out of what the user is shown", () => {
    expect(toSummary(byId("promo-cafe"))).not.toHaveProperty("description");
  });
});

describe("maps tools", () => {
  const registry = () =>
    new ToolRegistry({ allowList: DEFAULT_ALLOW_LIST, sleeper: { sleep: async () => undefined } }).registerAll(
      mapsTools(new FixtureMapsProvider(dataset)),
    );
  const point = { lat: 47.56, lng: -52.71 };

  it("keeps routing tools out of the place-finding step, and the reverse", async () => {
    const r = registry();
    await expect(r.call("resolve_places", "compute_route", { origin: point, destination: point })).rejects.toThrow(/not allowed/);
    await expect(r.call("route", "geocode_place", { text: "mall" })).rejects.toThrow(/not allowed/);
  });

  it("rejects coordinates out of range, oversized searches and matrices, and unknown fields", () => {
    expect(ComputeRouteArgs.safeParse({ origin: { lat: 91, lng: 0 }, destination: point }).success).toBe(false);
    expect(SearchNearbyArgs.safeParse({ text: "gas", near: point, radiusMeters: 500_000 }).success).toBe(false);
    expect(ComputeRouteMatrixArgs.safeParse({ points: Array(26).fill(point) }).success).toBe(false);
    expect(ComputeRouteMatrixArgs.safeParse({ points: Array(25).fill(point) }).success).toBe(true);
    expect(SearchNearbyArgs.safeParse({ text: "gas", near: point, radiusMeters: 1000, url: "http://x" }).success).toBe(false);
  });

  it("uses the user's own stop time, or a labelled default", async () => {
    const r = registry();
    await expect(r.call("resolve_places", "estimate_stop_duration", { category: "fuel" })).resolves.toEqual({
      seconds: 300,
      source: "default",
    });
    await expect(r.call("resolve_places", "estimate_stop_duration", { category: "fuel", requestedMinutes: 12 })).resolves.toEqual({
      seconds: 720,
      source: "user",
    });
  });
});
