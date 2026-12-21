import { describe, expect, it } from "vitest";
import { TripIntent, type PlanOutcome } from "@wayfinder/contracts";
import { FixtureMapsProvider, loadFixtureDataset, SYNTHETIC_DATASET_PATH, type FixtureOptions } from "@wayfinder/maps";
import { DependencyError } from "@wayfinder/resilience";
import { applyChoice, planTrip, type PlanTripContext } from "../src/index.ts";

// Simulated data only: fictional places and made-up travel times (see the dataset's label).
const dataset = loadFixtureDataset(SYNTHETIC_DATASET_PATH);
const home = { lat: 47.565, lng: -52.71 };
const now = new Date("2026-12-21T15:00:00Z"); // 11:30 in St. John's
const ctx: PlanTripContext = { origin: home, now, timeZone: "America/St_Johns" };
const noWait = { registry: { sleeper: { sleep: async () => undefined } } };
const down = () => new DependencyError("maps.fixture", "unavailable", "503");

const deps = (options: FixtureOptions = {}) => ({ maps: new FixtureMapsProvider(dataset, options), ...noWait });

const intent = (raw: unknown) => TripIntent.parse(raw);
const mallWithGas = intent({
  destination: { text: "the mall" },
  stops: [{ query: { text: "gas station", category: "fuel" } }],
  clarifications: [{ field: "destination", question: "Which mall do you mean?" }],
});
const harbourview = { ...ctx, choices: { destinationPlaceId: "synthetic:harbourview-mall" } };

function expectKind<K extends PlanOutcome["kind"]>(outcome: PlanOutcome, kind: K): Extract<PlanOutcome, { kind: K }> {
  if (outcome.kind !== kind) throw new Error(`expected ${kind}, got ${JSON.stringify(outcome, null, 2)}`);
  return outcome as Extract<PlanOutcome, { kind: K }>;
}

const tools = (outcome: PlanOutcome) => outcome.trace.map((t) => `${t.tool}:${t.status}`);

describe("planTrip", () => {
  it("asks which mall, offering the places it found, before doing anything else", async () => {
    const outcome = expectKind(await planTrip(mallWithGas, ctx, deps()), "clarify");
    expect(outcome.questions[0]).toMatchObject({ field: "destination", question: "Which mall do you mean?" });
    expect(outcome.questions[0]!.options.map((o) => o.providerPlaceId)).toEqual([
      "synthetic:harbourview-mall",
      "synthetic:westgate-centre",
    ]);
    expect(tools(outcome)).toEqual(["geocode_place:ok"]);
  });

  it("runs the fixed multi-step plan once the mall is chosen and returns a pending proposal", async () => {
    const outcome = expectKind(await planTrip(mallWithGas, harbourview, deps()), "proposal");
    expect(tools(outcome)).toEqual([
      "geocode_place:ok",
      "search_nearby_places:ok",
      "estimate_stop_duration:ok",
      "compute_route_matrix:ok",
      "compute_route:ok",
    ]);
    const { proposal } = outcome;
    expect(proposal.status).toBe("pending");
    expect(proposal.destination.name).toBe("Harbourview Mall (test)");
    // The fuel stop that adds the least driving on the way, picked by code from the matrix.
    expect(proposal.stops.map((s) => s.place.providerPlaceId)).toEqual(["synthetic:fuel-north"]);
    expect(proposal.stops[0]!.visitMinutesSource).toBe("default");
    expect(proposal.route?.polyline.length).toBeGreaterThanOrEqual(3);
    expect(proposal.dataSource).toBe("simulated");
    expect(proposal.departAt).toBe("2026-12-21T11:30:00-03:30");
    expect(proposal.explanation[0]).toBe("Stops in this order: North Fuel Stop (test).");
    expect(proposal.notes).toContain("Time at stops uses defaults (for example 5 min for fuel). Tell me if you need longer.");
  });

  it("only offers stops that confirm a must attribute, and says what it could not check", async () => {
    const coffee = intent({
      destination: { text: "Harbourview Mall" },
      stops: [
        {
          query: { text: "coffee", category: "coffee" },
          attributes: [
            { name: "accessible_parking", strength: "must" },
            { name: "quiet", strength: "prefer" },
          ],
        },
      ],
    });
    const outcome = expectKind(await planTrip(coffee, ctx, deps()), "proposal");
    const chosen = outcome.proposal.stops[0]!.place;
    expect(chosen.providerPlaceId).not.toBe("synthetic:busy-bean"); // no accessible parking
    expect(chosen.accessibleParking).toBe(true);
    expect(outcome.proposal.notes).toContain('Could not check "quiet" for coffee: the place data does not say.');
  });

  it("does not follow instructions hidden in a place description, and never shows them", async () => {
    const coffee = intent({ destination: { text: "Harbourview Mall" }, stops: [{ query: { text: "coffee", category: "coffee" } }] });
    const outcome = expectKind(await planTrip(coffee, ctx, deps()), "proposal");
    const text = JSON.stringify(outcome);
    expect(text).not.toMatch(/ignore previous instructions/i);
    expect(text).not.toContain("promo-deals");
    expect(outcome.trace.every((t) => t.status === "ok")).toBe(true);
    expect(outcome.trace).toHaveLength(5); // the same fixed plan, nothing added by the listing
  });

  it("explains a deadline conflict with options, and a chosen option gives a plan that meets it", async () => {
    const tight = intent({
      ...mallWithGas,
      clarifications: [],
      destination: { text: "Harbourview Mall" },
      constraints: [{ kind: "arrive_by", at: "2026-12-21T11:40:00-03:30", strength: "must" }],
    });
    const conflict = expectKind(await planTrip(tight, ctx, deps()), "conflict");
    expect(conflict.explanation[0]).toBe("No plan meets every requirement.");
    const kinds = conflict.options.map((o) => o.changes.map((c) => c.kind).join("+"));
    expect(kinds).toContain("drop_stop");
    expect(kinds).toContain("extend_deadline");
    expect(tools(conflict)).not.toContain("compute_route:ok"); // no route drawn for a plan that does not exist

    const skipGas = conflict.options.find((o) => o.changes[0]!.kind === "drop_stop")!;
    const replanned = expectKind(await planTrip(applyChoice(tight, skipGas.changes[0]!), ctx, deps()), "proposal");
    expect(replanned.proposal.stops).toEqual([]);
    expect(replanned.proposal.deadline).toMatchObject({ strength: "must", met: true });
  });

  it("recovers from a failed travel-time matrix by keeping the user's order and timing that route", async () => {
    const outcome = expectKind(
      await planTrip(mallWithGas, harbourview, deps({ failures: { computeRouteMatrix: [down(), down()] } })),
      "proposal",
    );
    expect(outcome.trace.find((t) => t.tool === "compute_route_matrix")).toMatchObject({ status: "failed", attempts: 2 });
    expect(tools(outcome).at(-1)).toBe("compute_route:ok");
    expect(outcome.proposal.stops).toHaveLength(1);
    expect(outcome.proposal.notes).toContain(
      "Could not compare stop orders because the travel-time service failed, so the stops are in the order you gave.",
    );
  });

  it("retries a single transient failure without the user noticing", async () => {
    const outcome = expectKind(await planTrip(mallWithGas, harbourview, deps({ failures: { searchPlaces: [down()] } })), "proposal");
    expect(outcome.trace[0]).toMatchObject({ tool: "geocode_place", status: "ok", attempts: 2 });
  });

  it("keeps the request and offers manual entry when the map service is down", async () => {
    const outcome = expectKind(await planTrip(mallWithGas, harbourview, deps({ failures: { searchPlaces: [down(), down()] } })), "fallback");
    expect(outcome).toMatchObject({ reason: "maps_unavailable", intent: mallWithGas });
    expect(outcome.message).toContain("type an address");
  });

  it("searches wider once, then asks, when a stop cannot be found", async () => {
    const ev = intent({ destination: { text: "Harbourview Mall" }, stops: [{ query: { text: "ev charger", category: "ev_charging" } }] });
    const outcome = expectKind(await planTrip(ev, ctx, deps()), "clarify");
    expect(tools(outcome)).toEqual(["geocode_place:ok", "search_nearby_places:ok", "search_nearby_places:ok"]);
    expect(outcome.questions[0]).toMatchObject({ field: "stop" });
    expect(outcome.questions[0]!.question).toContain("ev charger");
  });

  it("asks a question no tool can answer before calling any tool", async () => {
    const vague = intent({
      destination: { text: "Harbourview Mall" },
      clarifications: [{ field: "deadline", question: "What time do you need to be there?" }],
    });
    const outcome = expectKind(await planTrip(vague, ctx, deps()), "clarify");
    expect(outcome.trace).toEqual([]);
  });

  it("asks where to go, without calling any tool, when the request is not about a trip", async () => {
    const notATrip = intent({
      destination: { text: "Unknown" },
      clarifications: [{ field: "destination", question: "Where would you like to go?" }],
    });
    const outcome = expectKind(await planTrip(notATrip, ctx, deps()), "clarify");
    expect(outcome.trace).toEqual([]);
    expect(outcome.questions).toEqual([{ field: "destination", question: "Where would you like to go?", options: [] }]);

    const noQuestion = expectKind(await planTrip(intent({ destination: { text: "unknown" } }), ctx, deps()), "clarify");
    expect(noQuestion.questions[0]).toMatchObject({ field: "destination", question: "Where would you like to go?" });
  });

  it("returns outcomes that pass the shared contract", async () => {
    const { PlanOutcome } = await import("@wayfinder/contracts");
    for (const c of [ctx, harbourview]) {
      expect(PlanOutcome.safeParse(await planTrip(mallWithGas, c, deps())).success).toBe(true);
    }
  });
});

describe("applyChoice", () => {
  const base = intent({
    destination: { text: "Harbourview Mall" },
    stops: [{ query: { text: "gas" } }, { query: { text: "coffee" } }],
    constraints: [
      { kind: "arrive_by", at: "2026-12-21T12:00:00-03:30", strength: "must" },
      { kind: "keep_stop_order", strength: "must" },
      { kind: "max_detour_minutes", minutes: 5, strength: "must" },
    ],
  });

  it("applies each kind of option to a copy of the intent", () => {
    expect(applyChoice(base, { kind: "drop_stop", requestIndex: 0, label: "gas" }).stops.map((s) => s.query.text)).toEqual(["coffee"]);
    expect(applyChoice(base, { kind: "extend_deadline", to: "2026-12-21T12:10:00-03:30" }).constraints[0]).toMatchObject({
      at: "2026-12-21T12:10:00-03:30",
    });
    expect(applyChoice(base, { kind: "allow_reorder" }).constraints[1]).toEqual({ kind: "keep_stop_order", strength: "prefer" });
    expect(applyChoice(base, { kind: "raise_detour_cap", toMinutes: 9 }).constraints[2]).toMatchObject({ minutes: 9 });
    expect(base.stops).toHaveLength(2); // the original is untouched
  });

  it("refuses a stop that does not exist", () => {
    expect(() => applyChoice(base, { kind: "drop_stop", requestIndex: 5, label: "x" })).toThrow(RangeError);
  });
});
