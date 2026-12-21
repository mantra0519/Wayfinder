import type { PlanProblem, SolverConstraints, SolverStop } from "../src/solver/problem.ts";

export const DEPART = new Date("2026-12-21T16:00:00-03:30");
export const at = (hhmm: string) => new Date(`2026-12-21T${hhmm}:00-03:30`);
export const min = (minutes: number) => minutes * 60;

export const gas: SolverStop = { id: "gas", label: "Irving gas station", visitSeconds: min(5), required: true };
export const coffee: SolverStop = { id: "coffee", label: "Coffee shop", visitSeconds: min(10), required: true };

/**
 * Simulated drive times in minutes, not provider data. Nodes: 0 origin, 1 gas, 2 coffee,
 * 3 mall (destination). Going coffee first and then gas is shorter than the order the user gave.
 */
export const MINUTES = [
  [0, 10, 6, 12],
  [10, 0, 8, 5],
  [6, 4, 0, 9],
  [12, 5, 9, 0],
];

export function problem(constraints: SolverConstraints = {}, stops: SolverStop[] = [gas, coffee]): PlanProblem {
  const keep = [0, ...stops.map((s) => (s.id === "gas" ? 1 : 2)), 3];
  const durations = keep.map((from) => keep.map((to) => min(MINUTES[from]![to]!)));
  return { stops, durations, departAt: DEPART, constraints };
}
