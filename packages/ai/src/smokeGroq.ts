// Manual check of the real Groq call: one intent extraction (at most 2 model calls with the repair).
// Run deliberately with `npm run smoke:groq`; never from tests or loops.
import { runWithContext, usageSummary, type RequestContext } from "@wayfinder/observability";
import {
  BudgetedModelClient,
  DEFAULT_LIMITS,
  extractIntent,
  GROQ_DEFAULT_MODEL,
  GROQ_PRICES,
  INTENT_EXTRACTION_V1,
  OpenAiCompatibleClient,
  PromptRegistry,
} from "./index.ts";

const apiKey = process.env.GROQ_API_KEY;
if (!apiKey) {
  console.error("GROQ_API_KEY is not set. Put it in .env at the repository root.");
  process.exit(1);
}

const model = new BudgetedModelClient(
  new OpenAiCompatibleClient({ apiKey, reasoningEffort: "low" }),
  GROQ_PRICES[GROQ_DEFAULT_MODEL]!,
  { ...DEFAULT_LIMITS, maxCallsPerRequest: 2, dailyCostCapUsd: 0.01 },
);
const prompt = new PromptRegistry().register(INTENT_EXTRACTION_V1);
const context: RequestContext = { requestId: "smoke-groq", startedAt: Date.now(), usage: [] };
const text = "Take me to the mall by 5 pm, I need gas first and somewhere with accessible parking";

const result = await runWithContext(context, () =>
  extractIntent(model, prompt, text, { now: new Date(), timeZone: "America/St_Johns", timeoutMs: 10_000 }),
);
console.log(`Request: ${text}`);
console.log(`Result: ${result.status} after ${result.attempts} attempt(s), prompt ${result.prompt}`);
console.log(JSON.stringify(result.status === "ok" ? result.intent : { reason: result.reason, detail: result.detail }, null, 2));
const usage = usageSummary(context);
console.log(`Usage: ${usage.calls} call(s), ${usage.inputTokens} in / ${usage.outputTokens} out tokens, $${usage.costUsd}`);
for (const record of context.usage) console.log(`  ${record.step}: ${record.latencyMs} ms`);
if (result.status !== "ok") process.exitCode = 1;
