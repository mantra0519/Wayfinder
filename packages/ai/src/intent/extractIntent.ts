import { TripIntent, type Clarification } from "@wayfinder/contracts";
import { DependencyError, withTimeout } from "@wayfinder/resilience";
import type { z } from "zod";
import { BudgetExceededError } from "../model/budget.ts";
import type { ChatMessage, ModelClient } from "../model/port.ts";
import type { RegisteredPrompt } from "../prompts/registry.ts";
import type { IntentPromptInput } from "../prompts/intentExtraction.ts";
import { localIsoWithOffset } from "./localTime.ts";
import { dropNulls, toStrictJsonSchema } from "./strictSchema.ts";

export type FallbackReason = "invalid_output" | "timeout" | "model_unavailable" | "budget_exceeded";

export type IntentResult =
  | { status: "ok"; intent: TripIntent; attempts: number; prompt: string; adjustments: string[] }
  | {
      status: "fallback";
      reason: FallbackReason;
      /** Kept so the app can pre-fill manual address entry with what the user typed. */
      userText: string;
      attempts: number;
      prompt: string;
      detail: string;
    };

export interface ExtractIntentOptions {
  now: Date;
  timeZone: string;
  /** Total time for every attempt together (the brief's 10 s target). */
  timeoutMs: number;
  maxOutputTokens?: number;
  clock?: () => number;
}

const MAX_ATTEMPTS = 2; // the first try plus one repair
const TRIP_INTENT_SCHEMA = toStrictJsonSchema(TripIntent);

/**
 * Natural language to a validated TripIntent. The model's reply is untrusted: it must parse as JSON
 * and pass the strict contract. On a bad reply the model gets one repair attempt with the exact
 * validation errors. Anything else (outage, timeout, budget, a second bad reply) returns a fallback
 * that keeps the user's text, so the app can switch to manual address entry.
 */
export async function extractIntent(
  model: ModelClient,
  prompt: RegisteredPrompt<IntentPromptInput>,
  text: string,
  options: ExtractIntentOptions,
): Promise<IntentResult> {
  const clock = options.clock ?? Date.now;
  const deadline = clock() + options.timeoutMs;
  const messages: ChatMessage[] = [
    { role: "system", content: prompt.system },
    { role: "user", content: prompt.user({ text, localNow: localIsoWithOffset(options.now, options.timeZone), timeZone: options.timeZone }) },
  ];
  const fallback = (reason: FallbackReason, attempts: number, detail: string): IntentResult => ({
    status: "fallback",
    reason,
    userText: text,
    attempts,
    prompt: prompt.ref,
    detail,
  });

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const remaining = deadline - clock();
    if (remaining <= 0) return fallback("timeout", attempt - 1, "no time left for another attempt");

    let reply: string;
    try {
      const response = await withTimeout("model", remaining, (signal) =>
        model.completeJson({
          step: attempt === 1 ? "intent.extract" : "intent.repair",
          messages,
          schema: { name: "trip_intent", jsonSchema: TRIP_INTENT_SCHEMA, strict: true },
          maxOutputTokens: options.maxOutputTokens ?? 800,
          temperature: 0,
          signal,
        }),
      );
      reply = response.text;
    } catch (error) {
      if (error instanceof BudgetExceededError) return fallback("budget_exceeded", attempt, error.message);
      if (error instanceof DependencyError) {
        return fallback(error.kind === "timeout" ? "timeout" : "model_unavailable", attempt, error.message);
      }
      throw error;
    }

    const parsed = parseReply(reply);
    if (parsed.ok) {
      const { intent, adjustments } = checkAgainstClock(parsed.intent, options.now);
      return { status: "ok", intent, attempts: attempt, prompt: prompt.ref, adjustments };
    }
    if (attempt === MAX_ATTEMPTS) return fallback("invalid_output", attempt, parsed.problems.join("; "));
    messages.push(
      { role: "assistant", content: reply.slice(0, 4_000) },
      {
        role: "user",
        content: `Your reply was rejected:\n${parsed.problems.map((p) => `- ${p}`).join("\n")}\nReply again with the corrected JSON object only.`,
      },
    );
  }
  return fallback("invalid_output", MAX_ATTEMPTS, "unreachable");
}

type Parsed = { ok: true; intent: TripIntent } | { ok: false; problems: string[] };

function parseReply(reply: string): Parsed {
  let json: unknown;
  try {
    json = JSON.parse(reply);
  } catch {
    return { ok: false, problems: ["the reply is not valid JSON"] };
  }
  const result = TripIntent.safeParse(dropNulls(json));
  if (result.success) return { ok: true, intent: result.data };
  return { ok: false, problems: describeIssues(result.error) };
}

function describeIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 8).map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
}

/**
 * Deterministic checks the model is not trusted with. A deadline that has already passed is removed
 * and turned into a question, instead of being sent to the planner.
 */
function checkAgainstClock(intent: TripIntent, now: Date): { intent: TripIntent; adjustments: string[] } {
  const adjustments: string[] = [];
  const clarifications: Clarification[] = [...intent.clarifications];
  const constraints = intent.constraints.filter((c) => {
    if (c.kind !== "arrive_by" || Date.parse(c.at) > now.getTime()) return true;
    adjustments.push(`removed arrive_by ${c.at}: it is in the past`);
    if (clarifications.length < 3 && !clarifications.some((q) => q.field === "deadline")) {
      clarifications.push({ field: "deadline", question: "That arrival time has already passed. What time do you need to arrive?" });
    }
    return false;
  });
  return { intent: { ...intent, constraints, clarifications }, adjustments };
}
