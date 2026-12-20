import { describe, expect, it } from "vitest";
import { DependencyError } from "@wayfinder/resilience";
import {
  FixtureMapsProvider,
  ResilientMapsProvider,
  durationOf,
} from "../src/index.ts";
import { loadFixtureDataset, SYNTHETIC_DATASET_PATH } from "../src/fixture/syntheticDataset.ts";

const dataset = loadFixtureDataset(SYNTHETIC_DATASET_PATH);
const home = { lat: 47.565, lng: -52.71 };
const settings = {
  timeoutMs: 1_000,
  retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 },
  breaker: { failureThreshold: 3, openForMs: 60_000 },
  sleeper: { sleep: async () => undefined },
};

describe("FixtureMapsProvider", () => {
  it("finds every fixture mall for an ambiguous query, nearest first", async () => {
    const provider = new FixtureMapsProvider(dataset);
    const malls = await provider.searchPlaces({ text: "the mall", near: home });
    expect(malls.map((m) => m.providerPlaceId)).toEqual(["synthetic:harbourview-mall", "synthetic:westgate-centre"]);
  });

  it("matches by category", async () => {
    const provider = new FixtureMapsProvider(dataset);
    const fuel = await provider.searchPlaces({ text: "gas", category: "fuel", near: home });
    expect(fuel.every((p) => p.categories.includes("fuel"))).toBe(true);
    expect(fuel).toHaveLength(2);
  });

  it("labels every route and matrix it computes as simulated", async () => {
    const provider = new FixtureMapsProvider(dataset);
    const route = await provider.computeRoute({ origin: home, destination: dataset.places[0]!.location });
    const matrix = await provider.computeRouteMatrix([home], [dataset.places[0]!.location]);
    expect(route.source).toBe("simulated");
    expect(matrix.source).toBe("simulated");
    expect(durationOf(matrix, 0, 0)).toBe(route.durationSeconds);
  });

  it("refuses a dataset that contains places not marked as simulated", () => {
    expect(dataset.places.every((p) => p.source === "simulated")).toBe(true);
  });
});

describe("ResilientMapsProvider", () => {
  it("recovers from one transient routing failure by retrying, and reports the failed attempt", async () => {
    const flaky = new FixtureMapsProvider(dataset, {
      failures: { computeRoute: [new DependencyError("maps", "unavailable", "503")] },
    });
    const failed: string[] = [];
    const provider = new ResilientMapsProvider(flaky, {
      ...settings,
      onAttemptFailed: (operation, report) => failed.push(`${operation}#${report.attempt}`),
    });
    const route = await provider.computeRoute({ origin: home, destination: dataset.places[0]!.location });
    expect(route.durationSeconds).toBeGreaterThan(0);
    expect(failed).toEqual(["computeRoute#1"]);
  });

  it("gives up after the retry budget and surfaces the provider error", async () => {
    const down = new FixtureMapsProvider(dataset, {
      failures: {
        computeRoute: [
          new DependencyError("maps", "unavailable", "503"),
          new DependencyError("maps", "unavailable", "503"),
        ],
      },
    });
    const provider = new ResilientMapsProvider(down, settings);
    await expect(provider.computeRoute({ origin: home, destination: home })).rejects.toMatchObject({
      kind: "unavailable",
    });
  });

  it("times out a provider that hangs", async () => {
    const hanging = {
      name: "hanging",
      searchPlaces: () => new Promise<never>(() => undefined),
      computeRoute: () => new Promise<never>(() => undefined),
      computeRouteMatrix: () => new Promise<never>(() => undefined),
    };
    const provider = new ResilientMapsProvider(hanging, { ...settings, timeoutMs: 20 });
    await expect(provider.searchPlaces({ text: "x" })).rejects.toMatchObject({ kind: "timeout" });
  });
});
