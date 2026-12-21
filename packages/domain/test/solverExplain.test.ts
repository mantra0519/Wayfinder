import { describe, expect, it } from "vitest";
import { explainResult } from "../src/solver/explain.ts";
import type { PlanProblem } from "../src/solver/problem.ts";
import { solve } from "../src/solver/solve.ts";
import { at, coffee, gas, min, problem } from "./solverFixtures.ts";

const explain = (p: PlanProblem) => explainResult(p, solve(p), { timeZone: "America/St_Johns" });

describe("explainResult", () => {
  it("explains the order, the time saved and the deadline margin", () => {
    expect(explain(problem({ deadline: { at: at("16:35"), strength: "must" } }))).toEqual([
      "Stops in this order: Coffee shop, then Irving gas station.",
      "This differs from the order you gave and saves 12 min.",
      "Arrives at 4:30 PM, 5 min before the 4:35 PM deadline.",
      "The stops add 3 min of driving.",
    ]);
  });

  it("says when a preferred deadline or detour cap is missed", () => {
    const lines = explain(
      problem({
        keepStopOrder: "must",
        deadline: { at: at("16:40"), strength: "prefer" },
        maxDetourSeconds: { seconds: min(10), strength: "prefer" },
      }),
    );
    expect(lines).toContain("Arrives at 4:42 PM, 2 min after the 4:40 PM you preferred.");
    expect(lines).toContain("The stops add 15 min of driving, 5 min more than the 10 min you preferred.");
  });

  it("names a skipped optional stop", () => {
    const lines = explain(problem({ deadline: { at: at("16:25"), strength: "must" } }, [gas, { ...coffee, required: false }]));
    expect(lines).toContain("Skipped Coffee shop so the rest of the plan fits.");
    expect(lines).toContain("Arrives at 4:20 PM, 5 min before the 4:25 PM deadline.");
  });

  it("lists what blocks the plan and the options to fix it", () => {
    expect(explain(problem({ deadline: { at: at("16:25"), strength: "must" } }))).toEqual([
      "No plan meets every requirement.",
      "The fastest plan arrives at 4:30 PM, 5 min after the 4:25 PM deadline.",
      "Option 1: skip Coffee shop. Arrives at 4:20 PM.",
      "Option 2: skip Irving gas station. Arrives at 4:25 PM.",
      "Option 3: arrive by 4:30 PM instead of 4:25 PM. Arrives at 4:30 PM.",
    ]);
  });

  it("names legs with no route", () => {
    const p = problem();
    p.durations[1]![2] = null;
    p.durations[2]![1] = null;
    expect(explain(p)[1]).toBe("There is no route from Coffee shop to Irving gas station.");
  });

  it("never uses an em dash", () => {
    const lines = explain(problem({ keepStopOrder: "must", deadline: { at: at("16:00"), strength: "must" } }));
    expect(lines.join(" ")).not.toContain("\u2014");
  });
});
