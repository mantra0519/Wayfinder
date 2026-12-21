import type { Strength, TripConstraint } from "@wayfinder/contracts";

/** The intent allows 5 stops; one spare keeps the exact search far below a millisecond budget. */
export const MAX_SOLVER_STOPS = 6;

export interface SolverStop {
  id: string;
  label: string;
  /** Time spent at the stop (pumping gas, buying coffee). Code supplies it, never the model. */
  visitSeconds: number;
  /** A required stop is a hard constraint; an optional one may be skipped at a cost. */
  required: boolean;
}

export interface SolverConstraints {
  deadline?: { at: Date; strength: Strength };
  keepStopOrder?: Strength;
  /** Extra driving the stops may add over the direct origin to destination drive. */
  maxDetourSeconds?: { seconds: number; strength: Strength };
}

/** How much a broken soft constraint costs, in seconds of equivalent driving. */
export interface SoftWeights {
  droppedStopSeconds: number;
  lateSecondWeight: number;
  reorderSeconds: number;
  detourExcessWeight: number;
}

export const DEFAULT_SOFT_WEIGHTS: SoftWeights = {
  droppedStopSeconds: 1800,
  lateSecondWeight: 4,
  reorderSeconds: 300,
  detourExcessWeight: 2,
};

/**
 * durations[i][j] is the driving time in seconds from node i to node j, taken from a route
 * matrix. Node 0 is the origin, nodes 1..n are the stops in the order the user gave them, and
 * node n+1 is the destination. null means the provider found no route.
 */
export interface PlanProblem {
  stops: SolverStop[];
  durations: (number | null)[][];
  departAt: Date;
  constraints: SolverConstraints;
  weights?: Partial<SoftWeights>;
}

export class InvalidProblemError extends Error {
  override readonly name = "InvalidProblemError";
}

export function validateProblem(problem: PlanProblem): void {
  const { stops, durations, departAt, constraints } = problem;
  if (stops.length > MAX_SOLVER_STOPS) {
    throw new InvalidProblemError(`at most ${MAX_SOLVER_STOPS} stops can be planned, got ${stops.length}`);
  }
  const ids = new Set(stops.map((s) => s.id));
  if (ids.size !== stops.length || ids.has(ORIGIN_ID) || ids.has(DESTINATION_ID)) {
    throw new InvalidProblemError("stop ids must be unique and must not be 'origin' or 'destination'");
  }
  for (const stop of stops) {
    if (!isNonNegative(stop.visitSeconds)) throw new InvalidProblemError(`bad visit time for stop ${stop.id}`);
  }
  const size = stops.length + 2;
  if (durations.length !== size || durations.some((row) => row.length !== size)) {
    throw new InvalidProblemError(`the duration matrix must be ${size} by ${size}`);
  }
  for (const row of durations) {
    for (const cell of row) {
      if (cell !== null && !isNonNegative(cell)) throw new InvalidProblemError("durations must be null or non-negative");
    }
  }
  if (Number.isNaN(departAt.getTime())) throw new InvalidProblemError("departure time is not a valid date");
  if (constraints.deadline && Number.isNaN(constraints.deadline.at.getTime())) {
    throw new InvalidProblemError("deadline is not a valid date");
  }
  if (constraints.maxDetourSeconds && !isNonNegative(constraints.maxDetourSeconds.seconds)) {
    throw new InvalidProblemError("detour cap must be non-negative");
  }
}

export const ORIGIN_ID = "origin";
export const DESTINATION_ID = "destination";

export interface ConstraintMapping {
  constraints: SolverConstraints;
  /** Constraints the solver does not decide: avoid goes to the route request, optimize_for to ranking. */
  notForSolver: TripConstraint[];
}

/**
 * Reduces the intent's constraint list to what the solver checks. When the same kind appears more
 * than once the strictest wins: a must beats a prefer, then the earliest deadline or smallest cap.
 */
export function constraintsFromIntent(list: TripConstraint[]): ConstraintMapping {
  const constraints: SolverConstraints = {};
  const notForSolver: TripConstraint[] = [];
  for (const c of list) {
    switch (c.kind) {
      case "arrive_by": {
        const at = new Date(c.at);
        const current = constraints.deadline;
        if (!current || stricter(c.strength, current.strength, at.getTime() < current.at.getTime())) {
          if (current) notForSolver.push({ kind: "arrive_by", at: current.at.toISOString(), strength: current.strength });
          constraints.deadline = { at, strength: c.strength };
        } else {
          notForSolver.push(c);
        }
        break;
      }
      case "keep_stop_order":
        if (constraints.keepStopOrder !== "must") constraints.keepStopOrder = c.strength;
        break;
      case "max_detour_minutes": {
        const seconds = c.minutes * 60;
        const current = constraints.maxDetourSeconds;
        if (!current || stricter(c.strength, current.strength, seconds < current.seconds)) {
          constraints.maxDetourSeconds = { seconds, strength: c.strength };
        }
        break;
      }
      case "avoid":
      case "optimize_for":
        notForSolver.push(c);
        break;
    }
  }
  return { constraints, notForSolver };
}

function stricter(candidate: Strength, current: Strength, tighterValue: boolean): boolean {
  if (candidate !== current) return candidate === "must";
  return tighterValue;
}

function isNonNegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}
