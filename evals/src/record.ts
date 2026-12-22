// Records the real model's replies for the "recorded" cases, once, on purpose:
//   npm run evals:record                  record cases that have no recording yet
//   npm run evals:record -- --case <id>   record (or re-record) one case
//   npm run evals:record -- --force       re-record every recorded case
//   npm run evals:record -- --prompt 1    record for an older prompt version (default: the latest)
// Calls Groq. Never run it from tests, loops or CI. Hard cap: 20 model calls per run.
import { runWithContext, type RequestContext } from "@wayfinder/observability";
import {
  BudgetedModelClient,
  DEFAULT_LIMITS,
  GROQ_DEFAULT_MODEL,
  GROQ_PRICES,
  OpenAiCompatibleClient,
  costUsd,
} from "@wayfinder/ai";
import { CASES } from "./cases.ts";
import { loadReplay, RecordingModelClient, saveReplay } from "./replay.ts";
import { CURRENT_PROMPT, EVAL_PROMPTS, runWithModel } from "./runCase.ts";

const MAX_CALLS_PER_RUN = 20;
const CALLS_PER_CASE = 2; // first try plus one repair, at most
// Groq's free tier allows 8,000 tokens a minute and one case uses about 1,500, so wait between cases.
const PACE_MS = 12_000;
const NOT_MODEL_QUALITY = new Set(["model_unavailable", "timeout", "budget_exceeded"]);

const apiKey = process.env.GROQ_API_KEY;
if (!apiKey) {
  console.error("GROQ_API_KEY is not set. Put it in .env at the repository root.");
  process.exit(1);
}

const args = process.argv.slice(2);
const only = args.includes("--case") ? args[args.indexOf("--case") + 1] : undefined;
const force = args.includes("--force") || only !== undefined;
const version = args.includes("--prompt") ? Number(args[args.indexOf("--prompt") + 1]) : undefined;
const prompt = version === undefined ? CURRENT_PROMPT : EVAL_PROMPTS.find((p) => p.version === version);
if (!prompt) {
  console.error(`No prompt version ${version}.`);
  process.exit(1);
}
console.log(`Recording for ${prompt.ref}`);
const todo = CASES.filter((c) => c.source === "recorded" && (!only || c.id === only)).filter(
  (c) => force || !loadReplay(prompt.ref, c.id),
);
if (only && todo.length === 0) {
  console.error(`No recorded case with id "${only}".`);
  process.exit(1);
}

const price = GROQ_PRICES[GROQ_DEFAULT_MODEL]!;
const live = new OpenAiCompatibleClient({ apiKey, reasoningEffort: "low" });
let calls = 0;
let spent = 0;

for (const [index, c] of todo.entries()) {
  if (index > 0) await new Promise((resolve) => setTimeout(resolve, PACE_MS));
  if (calls + CALLS_PER_CASE > MAX_CALLS_PER_RUN) {
    console.log(`Stopped before ${c.id}: the run is capped at ${MAX_CALLS_PER_RUN} model calls.`);
    break;
  }
  // The recorder sits outside the budget guard, so it keeps each request exactly as a replay sees it.
  const recorder = new RecordingModelClient(
    new BudgetedModelClient(live, price, { ...DEFAULT_LIMITS, maxCallsPerRequest: CALLS_PER_CASE, dailyCostCapUsd: 0.05 }),
  );
  const context: RequestContext = { requestId: `eval-record-${c.id}`, startedAt: Date.now(), usage: [] };
  const run = await runWithContext(context, () => runWithModel(c, recorder, prompt));
  calls += recorder.replies.length;
  const cost = recorder.replies.reduce((s, r) => s + costUsd(r, price), 0);
  spent += cost;

  if (run.outcome.kind === "fallback" && NOT_MODEL_QUALITY.has(run.outcome.reason)) {
    console.log(`NOT SAVED  ${c.id}: ${run.outcome.reason} (a provider problem, not an answer to score): ${recorder.lastError ?? "no detail"}`);
    continue;
  }
  if (recorder.replies.length === 0) {
    console.log(`NOT SAVED  ${c.id}: no model call was made`);
    continue;
  }
  const file = saveReplay({
    caseId: c.id,
    prompt: prompt.ref,
    provider: "groq",
    model: live.model,
    recordedAt: new Date().toISOString(),
    costUsd: Number(cost.toFixed(8)),
    replies: recorder.replies,
  });
  console.log(`RECORDED   ${c.id}: ${recorder.replies.length} call(s), ${recorder.replies.map((r) => r.latencyMs).join("+")} ms -> ${file}`);
}
console.log(`\n${calls} model call(s), $${spent.toFixed(6)}. Now run: npm run evals`);
