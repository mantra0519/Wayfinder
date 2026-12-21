import { describe, expect, it } from "vitest";
import { solve, type SolveResult } from "../src/solver/solve.ts";
import { at, coffee, gas, min, problem } from "./solverFixtures.ts";

// From the simulated matrix: gas then coffee arrives 16:42, coffee then gas arrives 16:30,
// gas alone 16:20, coffee alone 16:25 (departing 16:00, visits included).

function feasible(result: SolveResult) {
  if (result.status !== "feasible") throw new Error(`expected a plan, got ${JSON.stringify(result)}`);
  return result.plan;
}

function infeasible(result: SolveResult) {
  if (result.status !== "infeasible") throw new Error("expected no plan");
  return result;
}

describe("solve: search", () => {
  it("finds the fastest order, which here is not the order the user said", () => {
    const result = solve(problem());
    const plan = feasible(result);
    expect(plan.stopOrder).toEqual(["coffee", "gas"]);
    expect(plan.arriveAt).toEqual(at("16:30"));
    expect(plan.legs.map((l) => [l.fromId, l.toId, l.durationSeconds])).toEqual([
      ["origin", "coffee", min(6)],
      ["coffee", "gas", min(4)],
      ["gas", "destination", min(5)],
    ]);
    expect(plan.stops[1]).toEqual({ stopId: "gas", arriveAt: at("16:20"), leaveAt: at("16:25") });
    expect(result.ordersChecked).toBe(2);
  });

  it("keeps the user's order when that is a must", () => {
    const plan = feasible(solve(problem({ keepStopOrder: "must" })));
    expect(plan.stopOrder).toEqual(["gas", "coffee"]);
    expect(plan.arriveAt).toEqual(at("16:42"));
  });

  it("weighs a preferred order against the time it costs", () => {
    expect(feasible(solve(problem({ keepStopOrder: "prefer" }))).stopOrder).toEqual(["coffee", "gas"]);
    const strict = { ...problem({ keepStopOrder: "prefer" }), weights: { reorderSeconds: min(20) } };
    expect(feasible(solve(strict)).stopOrder).toEqual(["gas", "coffee"]);
  });

  it("meets a must deadline exactly on the minute", () => {
    const plan = feasible(solve(problem({ deadline: { at: at("16:30"), strength: "must" } })));
    expect(plan.softViolations).toEqual([]);
  });

  it("allows a preferred deadline to slip and says so", () => {
    const plan = feasible(solve(problem({ deadline: { at: at("16:25"), strength: "prefer" } })));
    expect(plan.arriveAt).toEqual(at("16:30"));
    expect(plan.softViolations).toEqual([{ kind: "deadline", strength: "prefer", lateSeconds: min(5) }]);
  });

  it("skips an optional stop only when keeping it breaks a must", () => {
    const optionalCoffee = [gas, { ...coffee, required: false }];
    expect(feasible(solve(problem({}, optionalCoffee))).stopOrder).toEqual(["coffee", "gas"]);

    const plan = feasible(solve(problem({ deadline: { at: at("16:25"), strength: "must" } }, optionalCoffee)));
    expect(plan.stopOrder).toEqual(["gas"]);
    expect(plan.droppedStopIds).toEqual(["coffee"]);
    expect(plan.softViolations).toEqual([{ kind: "dropped_stop", stopId: "coffee" }]);
  });

  it("checks every order of six stops", () => {
    const stops = Array.from({ length: 6 }, (_, i) => ({ ...gas, id: `s${i}`, label: `Stop ${i}` }));
    const durations = Array.from({ length: 8 }, (_, from) =>
      Array.from({ length: 8 }, (_, to) => (from === to ? 0 : min(1 + ((from * 7 + to * 3) % 11)))),
    );
    const result = solve({ stops, durations, departAt: at("16:00"), constraints: {} });
    expect(result.ordersChecked).toBe(720);
    expect(result.status).toBe("feasible");
  });
});

describe("solve: when nothing fits", () => {
  it("names the blocking deadline and offers the smallest single changes, fastest first", () => {
    const result = infeasible(solve(problem({ deadline: { at: at("16:25"), strength: "must" } }, [gas, coffee].map((s) => ({ ...s })))));
    // Fastest order is 16:30, so the deadline is 5 minutes short.
    expect(result.blocking).toEqual([{ kind: "deadline", strength: "must", lateSeconds: min(5) }]);
    expect(result.closest?.arriveAt).toEqual(at("16:30"));
    expect(result.relaxations.map((r) => r.changes)).toEqual([
      [{ kind: "drop_stop", stopId: "coffee", label: "Coffee shop" }],
      [{ kind: "drop_stop", stopId: "gas", label: "Irving gas station" }],
      [{ kind: "extend_deadline", from: at("16:25"), to: at("16:30"), extraSeconds: min(5) }],
    ]);
    expect(result.relaxations[0]!.plan.arriveAt).toEqual(at("16:20"));
  });

  it("suggests allowing a new order when the fixed order is what breaks the deadline", () => {
    const result = infeasible(
      solve(problem({ keepStopOrder: "must", deadline: { at: at("16:35"), strength: "must" } }), { maxSuggestions: 5 }),
    );
    const kinds = result.relaxations.map((r) => r.changes.map((c) => c.kind));
    expect(kinds).toEqual([["drop_stop"], ["drop_stop"], ["allow_reorder"], ["extend_deadline"]]);
    expect(result.relaxations[3]!.changes[0]).toMatchObject({ to: at("16:42"), extraSeconds: min(7) });
  });

  it("raises a detour cap only as far as needed", () => {
    const result = infeasible(solve(problem({ maxDetourSeconds: { seconds: min(1), strength: "must" } })));
    const raise = result.relaxations.flatMap((r) => r.changes).find((c) => c.kind === "raise_detour_cap");
    // Coffee then gas drives 15 minutes against a direct 12, so the cap must become 3 minutes.
    expect(raise).toEqual({ kind: "raise_detour_cap", fromSeconds: min(1), toSeconds: min(3) });
  });

  it("needs two changes when no single one is enough", () => {
    const p = problem({ deadline: { at: at("16:12"), strength: "must" } });
    p.durations[1]![2] = null;
    p.durations[2]![1] = null;
    // The two stops cannot be joined, and either stop alone arrives after 16:12, so every fix
    // drops a stop and also moves the deadline, or drops both stops.
    const result = infeasible(solve(p));
    expect(result.relaxations.map((r) => r.changes.map((c) => c.kind))).toEqual([
      ["drop_stop", "drop_stop"],
      ["drop_stop", "extend_deadline"],
      ["drop_stop", "extend_deadline"],
    ]);
    expect(result.relaxations[0]!.plan.arriveAt).toEqual(at("16:12"));
    expect(result.relaxations[1]!.changes).toEqual([
      { kind: "drop_stop", stopId: "coffee", label: "Coffee shop" },
      { kind: "extend_deadline", from: at("16:12"), to: at("16:20"), extraSeconds: min(8) },
    ]);
  });

  it("reports legs with no route and suggests skipping the stop they lead to", () => {
    const p = problem();
    p.durations[1]![2] = null;
    p.durations[2]![1] = null;
    const result = infeasible(solve(p));
    expect(result.blocking[0]).toMatchObject({ kind: "unreachable" });
    expect(result.closest).toBeNull();
    expect(result.relaxations.map((r) => r.changes[0]!.kind)).toEqual(["drop_stop", "drop_stop"]);
  });

  it("offers nothing when there is nothing left to give up", () => {
    const result = infeasible(
      solve({ stops: [], durations: [[0, null], [null, 0]], departAt: at("16:00"), constraints: {} }),
    );
    expect(result.relaxations).toEqual([]);
  });
});
