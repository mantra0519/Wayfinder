import { costOf, evaluateOrder, hardViolations, softViolations, type Evaluation, type Violation } from "./evaluate.ts";
import { DESTINATION_ID, ORIGIN_ID, validateProblem, type PlanProblem } from "./problem.ts";

export interface PlannedLeg {
  fromId: string;
  toId: string;
  durationSeconds: number;
}

export interface PlannedStop {
  stopId: string;
  arriveAt: Date;
  leaveAt: Date;
}

export interface Plan {
  stopOrder: string[];
  droppedStopIds: string[];
  legs: PlannedLeg[];
  stops: PlannedStop[];
  arriveAt: Date;
  driveSeconds: number;
  totalSeconds: number;
  detourSeconds: number | null;
  softViolations: Violation[];
}

/** One must constraint turned into a prefer: the smallest unit the user can give up. */
export type RelaxationChange =
  | { kind: "drop_stop"; stopId: string; label: string }
  | { kind: "extend_deadline"; from: Date; to: Date; extraSeconds: number }
  | { kind: "allow_reorder" }
  | { kind: "raise_detour_cap"; fromSeconds: number; toSeconds: number };

export interface Relaxation {
  changes: RelaxationChange[];
  plan: Plan;
}

export type SolveResult =
  | { status: "feasible"; plan: Plan; ordersChecked: number }
  | { status: "infeasible"; blocking: Violation[]; closest: Plan | null; relaxations: Relaxation[]; ordersChecked: number };

export interface SolveOptions {
  /** Most constraints given up together in one suggestion. */
  maxRelaxationSize?: number;
  maxSuggestions?: number;
}

/**
 * Exact search: every order of every allowed subset of stops is scored, so the best plan is the
 * true best for this matrix, not a heuristic guess. With at most 6 stops that is under 2,000 orders.
 */
export function solve(problem: PlanProblem, options: SolveOptions = {}): SolveResult {
  validateProblem(problem);
  const search = searchOrders(problem);
  if (search.best) {
    return { status: "feasible", plan: toPlan(problem, search.best), ordersChecked: search.checked };
  }
  const closest = search.closest;
  return {
    status: "infeasible",
    blocking: closest ? hardViolations(closest) : [],
    closest: closest?.reachable ? toPlan(problem, closest) : null,
    relaxations: findRelaxations(problem, options),
    ordersChecked: search.checked,
  };
}

interface Search {
  best: Evaluation | null;
  /** The order that breaks the fewest hard rules, for the explanation when nothing fits. */
  closest: Evaluation | null;
  checked: number;
}

function searchOrders(problem: PlanProblem): Search {
  const required = problem.stops.flatMap((s, i) => (s.required ? [i] : []));
  const optional = problem.stops.flatMap((s, i) => (s.required ? [] : [i]));
  const orderFixed = problem.constraints.keepStopOrder === "must";
  let best: Evaluation | null = null;
  let closest: Evaluation | null = null;
  let closestHard = Number.POSITIVE_INFINITY;
  let checked = 0;

  for (let mask = 0; mask < 1 << optional.length; mask++) {
    const chosen = [...required, ...optional.filter((_, bit) => mask & (1 << bit))].sort((a, b) => a - b);
    const orders = orderFixed ? [chosen] : permutations(chosen);
    for (const order of orders) {
      checked++;
      const evaluation = evaluateOrder(problem, order);
      const hard = hardViolations(evaluation).length;
      if (hard === 0) {
        if (!best || better(evaluation, best)) best = evaluation;
      } else if (hard < closestHard || (hard === closestHard && closest && better(evaluation, closest))) {
        closest = evaluation;
        closestHard = hard;
      }
    }
  }
  return { best, closest, checked };
}

/** Lower cost wins; ties go to fewer skipped stops, then the order closest to the user's. */
function better(a: Evaluation, b: Evaluation): boolean {
  const reachableA = a.reachable ? 0 : 1;
  const reachableB = b.reachable ? 0 : 1;
  if (reachableA !== reachableB) return reachableA < reachableB;
  const costA = costOf(a);
  const costB = costOf(b);
  if (costA !== costB) return costA < costB;
  if (a.order.length !== b.order.length) return a.order.length > b.order.length;
  for (let i = 0; i < a.order.length; i++) {
    if (a.order[i] !== b.order[i]) return a.order[i]! < b.order[i]!;
  }
  return false;
}

interface Atom {
  change: (problem: PlanProblem) => PlanProblem;
  describe: (original: PlanProblem, plan: Plan) => RelaxationChange;
}

/**
 * Tries giving up one must constraint at a time, then two, and so on, and keeps only the
 * smallest sets that make a plan possible. Giving up means turning the must into a prefer, so
 * the plan still gets as close to it as it can (an extended deadline is as small as possible).
 */
function findRelaxations(problem: PlanProblem, options: SolveOptions): Relaxation[] {
  const maxSize = options.maxRelaxationSize ?? 3;
  const maxSuggestions = options.maxSuggestions ?? 3;
  const atoms = relaxationAtoms(problem);
  for (let size = 1; size <= Math.min(maxSize, atoms.length); size++) {
    const found: Relaxation[] = [];
    for (const combo of combinations(atoms, size)) {
      const relaxed = combo.reduce((p, atom) => atom.change(p), problem);
      const search = searchOrders(relaxed);
      if (!search.best) continue;
      const plan = toPlan(relaxed, search.best);
      found.push({ changes: combo.map((atom) => atom.describe(problem, plan)), plan });
    }
    if (found.length > 0) {
      return found.sort((a, b) => a.plan.totalSeconds - b.plan.totalSeconds).slice(0, maxSuggestions);
    }
  }
  return [];
}

function relaxationAtoms(problem: PlanProblem): Atom[] {
  const atoms: Atom[] = [];
  problem.stops.forEach((stop, index) => {
    if (!stop.required) return;
    atoms.push({
      change: (p) => ({ ...p, stops: p.stops.map((s, i) => (i === index ? { ...s, required: false } : s)) }),
      describe: () => ({ kind: "drop_stop", stopId: stop.id, label: stop.label }),
    });
  });
  const { deadline, keepStopOrder, maxDetourSeconds } = problem.constraints;
  if (deadline?.strength === "must") {
    atoms.push({
      change: (p) => ({ ...p, constraints: { ...p.constraints, deadline: { at: deadline.at, strength: "prefer" } } }),
      describe: (_original, plan) => {
        const extraSeconds = Math.max(0, roundUpToMinute(plan.arriveAt).getTime() - deadline.at.getTime()) / 1000;
        return { kind: "extend_deadline", from: deadline.at, to: new Date(deadline.at.getTime() + extraSeconds * 1000), extraSeconds };
      },
    });
  }
  if (keepStopOrder === "must") {
    atoms.push({
      change: (p) => ({ ...p, constraints: { ...p.constraints, keepStopOrder: "prefer" } }),
      describe: () => ({ kind: "allow_reorder" }),
    });
  }
  if (maxDetourSeconds?.strength === "must") {
    atoms.push({
      change: (p) => ({ ...p, constraints: { ...p.constraints, maxDetourSeconds: { ...maxDetourSeconds, strength: "prefer" } } }),
      describe: (_original, plan) => ({
        kind: "raise_detour_cap",
        fromSeconds: maxDetourSeconds.seconds,
        toSeconds: Math.max(maxDetourSeconds.seconds, Math.ceil((plan.detourSeconds ?? 0) / 60) * 60),
      }),
    });
  }
  return atoms;
}

function toPlan(problem: PlanProblem, evaluation: Evaluation): Plan {
  const ids = evaluation.order.map((i) => problem.stops[i]!.id);
  const nodeIds = [ORIGIN_ID, ...ids, DESTINATION_ID];
  const nodes = [0, ...evaluation.order.map((i) => i + 1), problem.stops.length + 1];
  const legs = nodes.slice(1).map((to, i) => ({
    fromId: nodeIds[i]!,
    toId: nodeIds[i + 1]!,
    durationSeconds: problem.durations[nodes[i]!]?.[to] ?? 0,
  }));
  const depart = problem.departAt.getTime();
  const stops = evaluation.order.map((stopIndex, i) => {
    const arrive = depart + evaluation.stopArrivalOffsets[i]! * 1000;
    return {
      stopId: problem.stops[stopIndex]!.id,
      arriveAt: new Date(arrive),
      leaveAt: new Date(arrive + problem.stops[stopIndex]!.visitSeconds * 1000),
    };
  });
  return {
    stopOrder: ids,
    droppedStopIds: problem.stops.filter((_, i) => !evaluation.order.includes(i)).map((s) => s.id),
    legs,
    stops,
    arriveAt: new Date(depart + evaluation.arrivalOffset * 1000),
    driveSeconds: evaluation.driveSeconds,
    totalSeconds: evaluation.arrivalOffset,
    detourSeconds: evaluation.detourSeconds,
    softViolations: softViolations(evaluation),
  };
}

function roundUpToMinute(date: Date): Date {
  return new Date(Math.ceil(date.getTime() / 60_000) * 60_000);
}

function permutations(items: number[]): number[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

function combinations<T>(items: T[], size: number, start = 0): T[][] {
  if (size === 0) return [[]];
  const out: T[][] = [];
  for (let i = start; i <= items.length - size; i++) {
    for (const rest of combinations(items, size - 1, i + 1)) out.push([items[i]!, ...rest]);
  }
  return out;
}
