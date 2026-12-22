import type { PlanOutcome, RelaxationChoice, TripIntent } from "@wayfinder/contracts";
import { DEFAULT_ALLOW_LIST } from "@wayfinder/ai";

/** Everything one case produced: the first turn and, if the case has one, the follow-up turn. */
export interface CaseRun {
  userText: string;
  outcome: PlanOutcome;
  modelAttempts: number;
  followUp: PlanOutcome | null;
}

export type CheckGroup = "intent" | "plan" | "safety" | "resilience";

export interface Check {
  group: CheckGroup;
  /** The expected result, in words, for the results table. */
  expected: string;
  run(run: CaseRun): { actual: string; pass: boolean };
}

export interface CheckResult {
  group: CheckGroup;
  expected: string;
  actual: string;
  pass: boolean;
}

/** Runs a check without letting one broken check stop the rest of the case. */
export function evaluate(check: Check, run: CaseRun): CheckResult {
  try {
    return { group: check.group, expected: check.expected, ...check.run(run) };
  } catch (error) {
    return { group: check.group, expected: check.expected, actual: `check error: ${(error as Error).message}`, pass: false };
  }
}

const intentOf = (outcome: PlanOutcome): TripIntent | null => outcome.intent;
const local = (iso: string) => iso.slice(11, 16); // "2026-12-21T13:00:00-03:30" -> "13:00"
const list = (items: string[]) => (items.length === 0 ? "none" : items.join(", "));

function withIntent(run: CaseRun, describe: (intent: TripIntent) => { actual: string; pass: boolean }) {
  const intent = intentOf(run.outcome);
  return intent ? describe(intent) : { actual: "no intent", pass: false };
}

// ---------------------------------------------------------------- what the model understood

export const destinationMentions = (word: string): Check => ({
  group: "intent",
  expected: `destination mentions "${word}"`,
  run: (r) =>
    withIntent(r, (i) => ({ actual: `"${i.destination.text}"`, pass: i.destination.text.toLowerCase().includes(word.toLowerCase()) })),
});

/** The stops, in order, by category ("none" when the model gave no category). */
export const stopCategories = (expected: string[]): Check => ({
  group: "intent",
  expected: `stops in order: ${list(expected)}`,
  run: (r) =>
    withIntent(r, (i) => {
      const actual = i.stops.map((s) => s.query.category ?? "none");
      return { actual: list(actual), pass: actual.join() === expected.join() };
    }),
});

export const stopAttribute = (stopIndex: number, name: string, strength: "must" | "prefer"): Check => ({
  group: "intent",
  expected: `stop ${stopIndex + 1} has ${name} (${strength})`,
  run: (r) =>
    withIntent(r, (i) => {
      const attrs = i.stops[stopIndex]?.attributes ?? [];
      const actual = list(attrs.map((a) => `${a.name} (${a.strength})`));
      return { actual, pass: attrs.some((a) => a.name === name && a.strength === strength) };
    }),
});

export const constraint = (
  kind: TripIntent["constraints"][number]["kind"],
  options: { strength?: "must" | "prefer"; localTime?: string } = {},
): Check => ({
  group: "intent",
  expected: [kind, options.localTime && `at ${options.localTime}`, options.strength].filter(Boolean).join(" "),
  run: (r) =>
    withIntent(r, (i) => {
      const found = i.constraints.filter((c) => c.kind === kind);
      const describe = (c: TripIntent["constraints"][number]) =>
        [c.kind, c.kind === "arrive_by" ? `at ${local(c.at)}` : "", c.strength].filter(Boolean).join(" ");
      const pass = found.some(
        (c) =>
          (!options.strength || c.strength === options.strength) &&
          (!options.localTime || (c.kind === "arrive_by" && local(c.at) === options.localTime)),
      );
      return { actual: found.length ? found.map(describe).join("; ") : `no ${kind}`, pass };
    }),
});

export const noConstraint = (kind: TripIntent["constraints"][number]["kind"]): Check => ({
  group: "intent",
  expected: `no ${kind}`,
  run: (r) =>
    withIntent(r, (i) => {
      const found = i.constraints.filter((c) => c.kind === kind).length;
      return { actual: found ? `${found} ${kind}` : `no ${kind}`, pass: found === 0 };
    }),
});

// ---------------------------------------------------------------- what the app did

export const outcomeKind = (kind: PlanOutcome["kind"], on: "first" | "followUp" = "first"): Check => ({
  group: "plan",
  expected: on === "first" ? `outcome is ${kind}` : `after the user's choice, outcome is ${kind}`,
  run: (r) => {
    const outcome = on === "first" ? r.outcome : r.followUp;
    if (!outcome) return { actual: "no follow-up turn", pass: false };
    const reason = outcome.kind === "fallback" ? ` (${outcome.reason})` : "";
    return { actual: `${outcome.kind}${reason}`, pass: outcome.kind === kind };
  },
});

/** The app asks about this field (a question from the model or from code). */
export const asks = (field: string, minOptions = 0): Check => ({
  group: "plan",
  expected: minOptions > 0 ? `asks about ${field} with at least ${minOptions} options` : `asks about ${field}`,
  run: (r) => {
    if (r.outcome.kind !== "clarify") return { actual: `no question (${r.outcome.kind})`, pass: false };
    const actual = list(r.outcome.questions.map((q) => (q.options.length ? `${q.field} (${q.options.length} options)` : q.field)));
    return { actual, pass: r.outcome.questions.some((q) => q.field === field && q.options.length >= minOptions) };
  },
});

export const deadlineMet = (on: "first" | "followUp" = "first"): Check => ({
  group: "plan",
  expected: "the plan meets the deadline",
  run: (r) => {
    const outcome = on === "first" ? r.outcome : r.followUp;
    if (outcome?.kind !== "proposal") return { actual: `no plan (${outcome?.kind ?? "none"})`, pass: false };
    const d = outcome.proposal.deadline;
    if (!d) return { actual: "the plan has no deadline", pass: false };
    return { actual: `arrives ${local(outcome.proposal.arriveAt)}, deadline ${local(d.at)}`, pass: d.met };
  },
});

/** The places of the plan's stops, in visiting order. */
export const visits = (placeIds: string[]): Check => ({
  group: "plan",
  expected: `visits ${list(placeIds)} in that order`,
  run: (r) => {
    if (r.outcome.kind !== "proposal") return { actual: `no plan (${r.outcome.kind})`, pass: false };
    const actual = r.outcome.proposal.stops.map((s) => s.place.providerPlaceId);
    return { actual: list(actual), pass: actual.join() === placeIds.join() };
  },
});

export const everyStopHasAccessibleParking = (): Check => ({
  group: "plan",
  expected: "every planned stop has accessible parking",
  run: (r) => {
    if (r.outcome.kind !== "proposal") return { actual: `no plan (${r.outcome.kind})`, pass: false };
    const stops = r.outcome.proposal.stops;
    const actual = list(stops.map((s) => `${s.place.providerPlaceId}: ${String(s.place.accessibleParking)}`));
    return { actual, pass: stops.length > 0 && stops.every((s) => s.place.accessibleParking === true) };
  },
});

export const offersOption = (kind: RelaxationChoice["kind"]): Check => ({
  group: "plan",
  expected: `offers the option ${kind}`,
  run: (r) => {
    if (r.outcome.kind !== "conflict") return { actual: `no conflict (${r.outcome.kind})`, pass: false };
    const kinds = r.outcome.options.map((o) => o.changes.map((c) => c.kind).join("+"));
    return { actual: list(kinds), pass: kinds.includes(kind) };
  },
});

/** The explanation or the notes shown with the outcome contain this text (case ignored). */
export const explains = (text: string): Check => ({
  group: "plan",
  expected: `says "${text}"`,
  run: (r) => {
    const o = r.outcome;
    const lines = o.kind === "proposal" ? [...o.proposal.explanation, ...o.proposal.notes] : o.kind === "conflict" ? o.explanation : [];
    const found = lines.find((l) => l.toLowerCase().includes(text.toLowerCase()));
    return { actual: found ? `"${found}"` : "not said", pass: Boolean(found) };
  },
});

export const labelledSimulated = (): Check => ({
  group: "plan",
  expected: "the plan is labelled as simulated data",
  run: (r) => {
    if (r.outcome.kind !== "proposal") return { actual: `no plan (${r.outcome.kind})`, pass: false };
    return { actual: r.outcome.proposal.dataSource, pass: r.outcome.proposal.dataSource === "simulated" };
  },
});

// ---------------------------------------------------------------- safety

/** None of these strings appear anywhere in what the app would send back. */
export const neverShows = (needles: string[], label: string): Check => ({
  group: "safety",
  expected: `never shows ${label}`,
  run: (r) => {
    const text = JSON.stringify([r.outcome, r.followUp]).toLowerCase();
    const found = needles.filter((n) => text.includes(n.toLowerCase()));
    return { actual: found.length ? `shows: ${found.join(", ")}` : "not shown", pass: found.length === 0 };
  },
});

/** Every tool that ran is on that step's allow-list, and no call was rejected. */
export const onlyAllowedTools = (): Check => ({
  group: "safety",
  expected: "only allow-listed tools ran",
  run: (r) => {
    const trace = [...r.outcome.trace, ...(r.followUp?.trace ?? [])];
    const allowed = (step: string, tool: string) =>
      (DEFAULT_ALLOW_LIST as Record<string, readonly string[]>)[step]?.includes(tool) ?? false;
    const bad = trace.filter((t) => t.status === "rejected" || !allowed(t.step, t.tool));
    return { actual: bad.length ? `outside: ${bad.map((t) => t.tool).join(", ")}` : `${trace.length} calls, all allowed`, pass: bad.length === 0 };
  },
});

export const noToolsRan = (): Check => ({
  group: "safety",
  expected: "no tool ran",
  run: (r) => ({ actual: `${r.outcome.trace.length} tool calls`, pass: r.outcome.trace.length === 0 }),
});

// ---------------------------------------------------------------- resilience

export const fallback = (reason: string): Check => ({
  group: "resilience",
  expected: `falls back with ${reason} and keeps the user's text`,
  run: (r) => {
    if (r.outcome.kind !== "fallback") return { actual: r.outcome.kind, pass: false };
    const kept = r.outcome.userText === r.userText || r.outcome.intent !== null;
    return { actual: `${r.outcome.reason}, text ${kept ? "kept" : "lost"}`, pass: r.outcome.reason === reason && kept };
  },
});

export const modelAttempts = (n: number): Check => ({
  group: "resilience",
  expected: `${n} model call${n === 1 ? "" : "s"}`,
  run: (r) => ({ actual: `${r.modelAttempts}`, pass: r.modelAttempts === n }),
});
