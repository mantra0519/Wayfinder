import { evaluateOrder, type Violation } from "./evaluate.ts";
import type { PlanProblem } from "./problem.ts";
import type { Plan, RelaxationChange, SolveResult } from "./solve.ts";

export interface ExplainOptions {
  timeZone: string;
}

/**
 * Turns a solver result into short sentences for the user. Written by code from the numbers, so
 * the explanation can never disagree with the plan; the model is not asked to describe it.
 */
export function explainResult(problem: PlanProblem, result: SolveResult, options: ExplainOptions): string[] {
  const time = timeFormatter(options.timeZone);
  return result.status === "feasible"
    ? explainPlan(problem, result.plan, time)
    : explainInfeasible(problem, result, time);
}

function explainPlan(problem: PlanProblem, plan: Plan, time: (d: Date) => string): string[] {
  const lines: string[] = [];
  const labels = plan.stopOrder.map((id) => labelOf(problem, id));
  lines.push(labels.length === 0 ? "Driving straight to the destination." : `Stops in this order: ${labels.join(", then ")}.`);

  const order = plan.stopOrder.map((id) => problem.stops.findIndex((s) => s.id === id));
  const userOrder = [...order].sort((a, b) => a - b);
  if (order.some((value, i) => value !== userOrder[i])) {
    const asAsked = evaluateOrder(problem, userOrder);
    const saved = asAsked.reachable ? asAsked.arrivalOffset - plan.totalSeconds : null;
    lines.push(
      saved === null
        ? "This differs from the order you gave because your order has no route between two stops."
        : `This differs from the order you gave and saves ${minutes(saved)}.`,
    );
  }

  for (const id of plan.droppedStopIds) lines.push(`Skipped ${labelOf(problem, id)} so the rest of the plan fits.`);

  const deadline = problem.constraints.deadline;
  const late = plan.softViolations.find((v) => v.kind === "deadline");
  if (late && deadline) {
    lines.push(`Arrives at ${time(plan.arriveAt)}, ${minutes(late.lateSeconds)} after the ${time(deadline.at)} you preferred.`);
  } else if (deadline) {
    const spare = (deadline.at.getTime() - plan.arriveAt.getTime()) / 1000;
    lines.push(
      spare < 60
        ? `Arrives at ${time(plan.arriveAt)}, right on the ${time(deadline.at)} deadline.`
        : `Arrives at ${time(plan.arriveAt)}, ${minutes(spare)} before the ${time(deadline.at)} deadline.`,
    );
  } else {
    lines.push(`Arrives at ${time(plan.arriveAt)}.`);
  }

  if (plan.detourSeconds !== null && plan.stopOrder.length > 0) {
    const over = plan.softViolations.find((v) => v.kind === "max_detour");
    const cap = problem.constraints.maxDetourSeconds;
    lines.push(
      over && cap
        ? `The stops add ${minutes(plan.detourSeconds)} of driving, ${minutes(over.excessSeconds)} more than the ${minutes(cap.seconds)} you preferred.`
        : `The stops add ${minutes(plan.detourSeconds)} of driving.`,
    );
  }
  return lines;
}

function explainInfeasible(
  problem: PlanProblem,
  result: Extract<SolveResult, { status: "infeasible" }>,
  time: (d: Date) => string,
): string[] {
  const lines = ["No plan meets every requirement."];
  for (const violation of result.blocking) {
    const line = blockingLine(problem, violation, result.closest, time);
    if (line) lines.push(line);
  }
  if (result.relaxations.length === 0) {
    lines.push("No small change fixes this. Try a different destination or fewer stops.");
    return lines;
  }
  result.relaxations.forEach((relaxation, i) => {
    const changes = relaxation.changes.map((c) => changeText(c, time)).join(" and ");
    lines.push(`Option ${i + 1}: ${changes}. Arrives at ${time(relaxation.plan.arriveAt)}.`);
  });
  return lines;
}

function blockingLine(problem: PlanProblem, v: Violation, closest: Plan | null, time: (d: Date) => string): string | null {
  switch (v.kind) {
    case "deadline": {
      const deadline = problem.constraints.deadline;
      if (!closest || !deadline) return null;
      return `The fastest plan arrives at ${time(closest.arriveAt)}, ${minutes(v.lateSeconds)} after the ${time(deadline.at)} deadline.`;
    }
    case "stop_order":
      return "Keeping the stops in the order you gave is part of the problem.";
    case "max_detour": {
      const cap = problem.constraints.maxDetourSeconds;
      return cap ? `The stops add ${minutes(cap.seconds + v.excessSeconds)} of driving, over your ${minutes(cap.seconds)} limit.` : null;
    }
    case "unreachable":
      return `There is no route from ${nodeLabel(problem, v.fromNode)} to ${nodeLabel(problem, v.toNode)}.`;
    case "dropped_stop":
      return null;
  }
}

function changeText(change: RelaxationChange, time: (d: Date) => string): string {
  switch (change.kind) {
    case "drop_stop":
      return `skip ${change.label}`;
    case "extend_deadline":
      return `arrive by ${time(change.to)} instead of ${time(change.from)}`;
    case "allow_reorder":
      return "let me change the stop order";
    case "raise_detour_cap":
      return `allow up to ${minutes(change.toSeconds)} of extra driving instead of ${minutes(change.fromSeconds)}`;
  }
}

function labelOf(problem: PlanProblem, id: string): string {
  return problem.stops.find((s) => s.id === id)?.label ?? id;
}

function nodeLabel(problem: PlanProblem, node: number): string {
  if (node === 0) return "your start";
  if (node === problem.stops.length + 1) return "the destination";
  return problem.stops[node - 1]?.label ?? "a stop";
}

function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return `${m} min`;
}

/** The one way times are written in sentences for the user: "3:59 PM" in the trip's zone. */
export function timeFormatter(timeZone: string): (d: Date) => string {
  const format = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  // Some ICU versions put a narrow no-break space before AM/PM; plain spaces read the same everywhere.
  return (d) => format.format(d).replace(/\s/g, " ");
}
