import { describe, expect, it } from "vitest";
import { evaluateOrder, hardViolations, softViolations } from "../src/solver/evaluate.ts";
import { constraintsFromIntent, InvalidProblemError, validateProblem } from "../src/solver/problem.ts";
import { at, coffee, gas, min, problem } from "./solverFixtures.ts";

describe("validateProblem", () => {
  it("accepts a well-formed problem", () => {
    expect(() => validateProblem(problem())).not.toThrow();
  });

  it("rejects a matrix of the wrong size", () => {
    const p = problem();
    p.durations.pop();
    expect(() => validateProblem(p)).toThrow(InvalidProblemError);
  });

  it("rejects negative or non-finite durations", () => {
    const p = problem();
    p.durations[0]![1] = -1;
    expect(() => validateProblem(p)).toThrow(/non-negative/);
    p.durations[0]![1] = Number.NaN;
    expect(() => validateProblem(p)).toThrow(/non-negative/);
  });

  it("rejects duplicate or reserved stop ids", () => {
    expect(() => validateProblem(problem({}, [gas, { ...coffee, id: "gas" }]))).toThrow(/unique/);
    expect(() => validateProblem(problem({}, [{ ...gas, id: "origin" }]))).toThrow(/unique/);
  });

  it("rejects more stops than the exact search allows", () => {
    const stops = Array.from({ length: 7 }, (_, i) => ({ ...gas, id: `s${i}` }));
    const size = stops.length + 2;
    const p = { ...problem(), stops, durations: Array.from({ length: size }, () => Array<number>(size).fill(60)) };
    expect(() => validateProblem(p)).toThrow(/at most 6/);
  });
});

describe("constraintsFromIntent", () => {
  it("keeps the strictest deadline and passes avoid and optimize_for on to other code", () => {
    const { constraints, notForSolver } = constraintsFromIntent([
      { kind: "arrive_by", at: "2026-12-21T17:30:00-03:30", strength: "prefer" },
      { kind: "arrive_by", at: "2026-12-21T17:45:00-03:30", strength: "must" },
      { kind: "arrive_by", at: "2026-12-21T17:15:00-03:30", strength: "prefer" },
      { kind: "avoid", feature: "tolls", strength: "must" },
      { kind: "optimize_for", objective: "fastest", strength: "prefer" },
    ]);
    expect(constraints.deadline).toEqual({ at: at("17:45"), strength: "must" });
    expect(notForSolver.map((c) => c.kind)).toEqual(["arrive_by", "arrive_by", "avoid", "optimize_for"]);
  });

  it("lets a must order or detour cap win over a prefer, and the smaller cap win between equals", () => {
    const { constraints } = constraintsFromIntent([
      { kind: "keep_stop_order", strength: "must" },
      { kind: "keep_stop_order", strength: "prefer" },
      { kind: "max_detour_minutes", minutes: 5, strength: "prefer" },
      { kind: "max_detour_minutes", minutes: 20, strength: "must" },
      { kind: "max_detour_minutes", minutes: 15, strength: "must" },
    ]);
    expect(constraints.keepStopOrder).toBe("must");
    expect(constraints.maxDetourSeconds).toEqual({ seconds: min(15), strength: "must" });
  });
});

describe("evaluateOrder", () => {
  it("adds drive and visit times from the matrix and works out the detour", () => {
    // origin to gas 10, gas to coffee 8, coffee to mall 9; visits 5 + 10; direct drive 12.
    const e = evaluateOrder(problem(), [0, 1]);
    expect(e.reachable).toBe(true);
    expect(e.driveSeconds).toBe(min(27));
    expect(e.visitSeconds).toBe(min(15));
    expect(e.stopArrivalOffsets).toEqual([min(10), min(10 + 5 + 8)]);
    expect(e.arrivalOffset).toBe(min(42));
    expect(e.detourSeconds).toBe(min(15));
    expect(e.violations).toEqual([]);
  });

  it("reports a missed must deadline as hard and a missed prefer deadline as soft with a penalty", () => {
    const must = evaluateOrder(problem({ deadline: { at: at("16:40"), strength: "must" } }), [0, 1]);
    expect(hardViolations(must)).toEqual([{ kind: "deadline", strength: "must", lateSeconds: min(2) }]);
    expect(must.penalty).toBe(0);

    const prefer = evaluateOrder(problem({ deadline: { at: at("16:40"), strength: "prefer" } }), [0, 1]);
    expect(hardViolations(prefer)).toEqual([]);
    expect(softViolations(prefer)).toHaveLength(1);
    expect(prefer.penalty).toBeGreaterThan(0);
  });

  it("flags a changed stop order and a detour over the cap", () => {
    const e = evaluateOrder(
      problem({ keepStopOrder: "must", maxDetourSeconds: { seconds: min(5), strength: "must" } }),
      [1, 0],
    );
    // origin to coffee 6, coffee to gas 4, gas to mall 5 = 15 min, so 3 min over the direct 12.
    expect(e.detourSeconds).toBe(min(3));
    expect(hardViolations(e)).toEqual([{ kind: "stop_order", strength: "must" }]);
  });

  it("counts a skipped stop as a soft violation", () => {
    const e = evaluateOrder(problem({}, [gas, { ...coffee, required: false }]), [0]);
    expect(softViolations(e)).toEqual([{ kind: "dropped_stop", stopId: "coffee" }]);
    expect(e.penalty).toBe(1800);
  });

  it("marks a leg with no route as unreachable, which is always hard", () => {
    const p = problem();
    p.durations[1]![2] = null;
    const e = evaluateOrder(p, [0, 1]);
    expect(e.reachable).toBe(false);
    expect(hardViolations(e)).toEqual([{ kind: "unreachable", fromNode: 1, toNode: 2 }]);
  });
});
