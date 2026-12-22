import {
  applyChoice,
  FakeModelClient,
  handleTurn,
  INTENT_EXTRACTION_VERSIONS,
  planTrip,
  PromptRegistry,
  type IntentPromptInput,
  type ModelClient,
  type RegisteredPrompt,
} from "@wayfinder/ai";
import type { PlanOutcome } from "@wayfinder/contracts";
import { FixtureDisruptionFeed, FixtureMapsProvider, loadFixtureDataset, SYNTHETIC_DATASET_PATH } from "@wayfinder/maps";
import { EVAL_NOW, EVAL_ORIGIN, EVAL_TIME_ZONE, type EvalCase } from "./cases.ts";
import { evaluate, type CaseRun, type CheckResult } from "./checks.ts";
import { loadReplay, ReplayModelClient, StaleReplayError, type ReplayFile } from "./replay.ts";

export type EvalPrompt = RegisteredPrompt<IntentPromptInput>;

/** Every intent prompt version, so each can be scored on its own recordings. */
export const EVAL_PROMPTS: EvalPrompt[] = (() => {
  const registry = new PromptRegistry();
  return INTENT_EXTRACTION_VERSIONS.map((p) => registry.register(p));
})();
/** The latest version: the one the detailed table describes and recordings default to. */
export const CURRENT_PROMPT: EvalPrompt = EVAL_PROMPTS.at(-1)!;
const dataset = loadFixtureDataset(SYNTHETIC_DATASET_PATH);
const noWait = { sleeper: { sleep: async () => undefined } };

export type CaseStatus = "pass" | "fail" | "not_recorded" | "stale" | "error";

export interface CaseResult {
  id: string;
  title: string;
  source: EvalCase["source"];
  heldOut: boolean;
  text: string;
  status: CaseStatus;
  checks: CheckResult[];
  detail?: string;
  /** From the recording, for recorded cases: what the real model call cost. */
  model?: { name: string; recordedAt: string; calls: number; inputTokens: number; outputTokens: number; latencyMs: number; costUsd: number };
}

/** Runs one case with the given model. Used both for replays and, once, for the live recording. */
export async function runWithModel(c: EvalCase, model: ModelClient, prompt: EvalPrompt = CURRENT_PROMPT): Promise<CaseRun> {
  const maps = new FixtureMapsProvider(dataset, c.maps ?? {});
  const ctx = {
    origin: EVAL_ORIGIN,
    now: EVAL_NOW,
    timeZone: EVAL_TIME_ZONE,
    ...(c.choices ? { choices: c.choices } : {}),
    ...(c.preferences ? { preferences: c.preferences } : {}),
  };
  const deps = { model, prompt, maps, modelTimeoutMs: 10_000, registry: noWait, ...(c.disruptions ? { disruptions: new FixtureDisruptionFeed() } : {}) };
  const turn = await handleTurn(c.text, ctx, deps);

  let followUp: PlanOutcome | null = null;
  if (c.followUp === "pick_first_conflict_option" && turn.outcome.kind === "conflict" && turn.outcome.options[0]) {
    const intent = turn.outcome.options[0].changes.reduce(applyChoice, turn.outcome.intent);
    followUp = await planTrip(intent, ctx, deps);
  }
  return { userText: c.text, outcome: turn.outcome, modelAttempts: turn.modelAttempts, followUp };
}

export function modelFor(c: EvalCase, replays: (id: string) => ReplayFile | null): ModelClient | null {
  if (c.source === "scripted") return new FakeModelClient(c.script ?? []);
  const replay = replays(c.id);
  return replay ? new ReplayModelClient(replay) : null;
}

export async function runCase(
  c: EvalCase,
  prompt: EvalPrompt = CURRENT_PROMPT,
  replays: (id: string) => ReplayFile | null = (id) => loadReplay(prompt.ref, id),
): Promise<CaseResult> {
  const base = { id: c.id, title: c.title, source: c.source, heldOut: c.heldOut ?? false, text: c.text };
  const replay = c.source === "recorded" ? replays(c.id) : null;
  const model = modelFor(c, () => replay);
  if (!model) return { ...base, status: "not_recorded", checks: [], detail: "no recorded reply yet: run npm run evals:record" };

  const usage = replay
    ? {
        model: {
          name: replay.model,
          recordedAt: replay.recordedAt.slice(0, 10),
          calls: replay.replies.length,
          inputTokens: sum(replay.replies.map((r) => r.inputTokens)),
          outputTokens: sum(replay.replies.map((r) => r.outputTokens)),
          latencyMs: sum(replay.replies.map((r) => r.latencyMs)),
          costUsd: replay.costUsd,
        },
      }
    : {};

  try {
    const run = await runWithModel(c, model, prompt);
    const checks = c.checks.map((check) => evaluate(check, run));
    return { ...base, status: checks.every((r) => r.pass) ? "pass" : "fail", checks, ...usage };
  } catch (error) {
    if (error instanceof StaleReplayError) return { ...base, status: "stale", checks: [], detail: `${error.message}: record again` };
    return { ...base, status: "error", checks: [], detail: (error as Error).message };
  }
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
