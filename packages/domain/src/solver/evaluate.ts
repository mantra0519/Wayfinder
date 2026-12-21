import type { Strength } from "@wayfinder/contracts";
import { DEFAULT_SOFT_WEIGHTS, type PlanProblem, type SoftWeights } from "./problem.ts";

export type Violation =
  | { kind: "deadline"; strength: Strength; lateSeconds: number }
  | { kind: "stop_order"; strength: Strength }
  | { kind: "max_detour"; strength: Strength; excessSeconds: number }
  | { kind: "dropped_stop"; stopId: string }
  | { kind: "unreachable"; fromNode: number; toNode: number };

export interface Evaluation {
  /** Indexes into problem.stops, in visiting order. */
  order: number[];
  reachable: boolean;
  driveSeconds: number;
  visitSeconds: number;
  /** Seconds after departure that each visited stop is reached, matching order. */
  stopArrivalOffsets: number[];
  /** Seconds after departure that the destination is reached. */
  arrivalOffset: number;
  /** Extra driving over the direct drive, or null when the direct drive is unknown. */
  detourSeconds: number | null;
  violations: Violation[];
  penalty: number;
}

/** Scores one visiting order. Every number comes from the matrix; nothing is estimated. */
export function evaluateOrder(problem: PlanProblem, order: number[]): Evaluation {
  const weights: SoftWeights = { ...DEFAULT_SOFT_WEIGHTS, ...problem.weights };
  const destination = problem.stops.length + 1;
  const nodes = [0, ...order.map((i) => i + 1), destination];
  const violations: Violation[] = [];

  let driveSeconds = 0;
  let visitSeconds = 0;
  let clock = 0;
  let reachable = true;
  const stopArrivalOffsets: number[] = [];
  for (let leg = 0; leg < nodes.length - 1; leg++) {
    const from = nodes[leg]!;
    const to = nodes[leg + 1]!;
    const seconds = cell(problem, from, to);
    if (seconds === null) {
      reachable = false;
      violations.push({ kind: "unreachable", fromNode: from, toNode: to });
      continue;
    }
    driveSeconds += seconds;
    clock += seconds;
    if (to !== destination) {
      stopArrivalOffsets.push(clock);
      const visit = problem.stops[to - 1]!.visitSeconds;
      visitSeconds += visit;
      clock += visit;
    }
  }

  const direct = cell(problem, 0, destination);
  const detourSeconds = direct === null ? null : Math.max(0, driveSeconds - direct);
  const { deadline, keepStopOrder, maxDetourSeconds } = problem.constraints;
  let penalty = 0;

  for (let i = 0; i < problem.stops.length; i++) {
    if (!order.includes(i)) {
      violations.push({ kind: "dropped_stop", stopId: problem.stops[i]!.id });
      penalty += weights.droppedStopSeconds;
    }
  }
  if (keepStopOrder && !isIncreasing(order)) {
    violations.push({ kind: "stop_order", strength: keepStopOrder });
    if (keepStopOrder === "prefer") penalty += weights.reorderSeconds;
  }
  if (deadline && reachable) {
    const lateSeconds = problem.departAt.getTime() / 1000 + clock - deadline.at.getTime() / 1000;
    if (lateSeconds > 0) {
      violations.push({ kind: "deadline", strength: deadline.strength, lateSeconds: Math.ceil(lateSeconds) });
      if (deadline.strength === "prefer") penalty += lateSeconds * weights.lateSecondWeight;
    }
  }
  if (maxDetourSeconds && detourSeconds !== null && detourSeconds > maxDetourSeconds.seconds) {
    const excessSeconds = detourSeconds - maxDetourSeconds.seconds;
    violations.push({ kind: "max_detour", strength: maxDetourSeconds.strength, excessSeconds });
    if (maxDetourSeconds.strength === "prefer") penalty += excessSeconds * weights.detourExcessWeight;
  }

  return {
    order,
    reachable,
    driveSeconds,
    visitSeconds,
    stopArrivalOffsets,
    arrivalOffset: clock,
    detourSeconds,
    violations,
    penalty,
  };
}

/** A plan breaks a hard rule if a leg has no route or a must constraint fails. */
export function hardViolations(evaluation: Evaluation): Violation[] {
  return evaluation.violations.filter((v) => v.kind === "unreachable" || ("strength" in v && v.strength === "must"));
}

export function softViolations(evaluation: Evaluation): Violation[] {
  return evaluation.violations.filter((v) => v.kind === "dropped_stop" || ("strength" in v && v.strength === "prefer"));
}

export function costOf(evaluation: Evaluation): number {
  return evaluation.driveSeconds + evaluation.visitSeconds + evaluation.penalty;
}

function cell(problem: PlanProblem, from: number, to: number): number | null {
  return problem.durations[from]?.[to] ?? null;
}

function isIncreasing(order: number[]): boolean {
  return order.every((value, i) => i === 0 || value > order[i - 1]!);
}
