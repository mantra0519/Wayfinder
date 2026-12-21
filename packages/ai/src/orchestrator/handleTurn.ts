import { TripIntent, type PlanOutcome, type RelaxationChoice } from "@wayfinder/contracts";
import { extractIntent, type FallbackReason } from "../intent/extractIntent.ts";
import type { ModelClient } from "../model/port.ts";
import type { IntentPromptInput } from "../prompts/intentExtraction.ts";
import type { RegisteredPrompt } from "../prompts/registry.ts";
import { planTrip, type PlanTripContext, type PlanTripDeps } from "./planTrip.ts";

export interface TurnDeps extends PlanTripDeps {
  model: ModelClient;
  prompt: RegisteredPrompt<IntentPromptInput>;
  /** Limit for the model step (the brief's 10 s). */
  modelTimeoutMs: number;
}

export interface TurnResult {
  outcome: PlanOutcome;
  /** Which prompt version produced the intent, for the trace and the evals. */
  prompt: string;
  modelAttempts: number;
}

const FALLBACK_MESSAGES: Record<FallbackReason, string> = {
  timeout: "That took too long to understand. Type the address instead, or try again.",
  model_unavailable: "The assistant is not available right now. Type the address instead.",
  budget_exceeded: "The assistant has reached its usage limit for now. Type the address instead.",
  invalid_output: "I could not understand that request. Type the address instead, or rephrase it.",
};

/**
 * One user message: the model turns the text into a typed intent (one call, plus at most one
 * repair), then code plans the trip. The model is not called again for the plan.
 */
export async function handleTurn(text: string, ctx: PlanTripContext, deps: TurnDeps): Promise<TurnResult> {
  const extracted = await extractIntent(deps.model, deps.prompt, text, {
    now: ctx.now,
    timeZone: ctx.timeZone,
    timeoutMs: deps.modelTimeoutMs,
  });
  if (extracted.status === "fallback") {
    return {
      outcome: {
        kind: "fallback",
        reason: extracted.reason,
        message: FALLBACK_MESSAGES[extracted.reason],
        userText: extracted.userText,
        intent: null,
        trace: [],
      },
      prompt: extracted.prompt,
      modelAttempts: extracted.attempts,
    };
  }
  const outcome = await planTrip(extracted.intent, ctx, deps);
  return { outcome, prompt: extracted.prompt, modelAttempts: extracted.attempts };
}

/**
 * Applies the conflict option the user picked to the intent, in code, so the next plan is made
 * from the same typed request with one rule relaxed. No model call is needed for this.
 */
export function applyChoice(intent: TripIntent, choice: RelaxationChoice): TripIntent {
  const next: TripIntent = structuredClone(intent);
  switch (choice.kind) {
    case "drop_stop":
      if (choice.requestIndex >= next.stops.length) throw new RangeError("no such stop");
      next.stops.splice(choice.requestIndex, 1);
      break;
    case "extend_deadline":
      next.constraints = next.constraints.map((c) =>
        c.kind === "arrive_by" && c.strength === "must" ? { ...c, at: choice.to } : c,
      );
      break;
    case "allow_reorder":
      next.constraints = next.constraints.map((c) =>
        c.kind === "keep_stop_order" ? { ...c, strength: "prefer" as const } : c,
      );
      break;
    case "raise_detour_cap":
      next.constraints = next.constraints.map((c) =>
        c.kind === "max_detour_minutes" && c.strength === "must" ? { ...c, minutes: choice.toMinutes } : c,
      );
      break;
  }
  return TripIntent.parse(next);
}
