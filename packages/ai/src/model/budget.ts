import { currentContext, recordUsage } from "@wayfinder/observability";
import type { ModelClient, StructuredRequest, StructuredResponse, TokenUsage } from "./port.ts";

export interface ModelPrice {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

/** Published Groq prices, checked on console.groq.com/docs/models on 2026-12-21. */
export const GROQ_PRICES: Readonly<Record<string, ModelPrice>> = {
  "openai/gpt-oss-20b": { inputUsdPerMillion: 0.17, outputUsdPerMillion: 0.36 },
  "openai/gpt-oss-120b": { inputUsdPerMillion: 0.33, outputUsdPerMillion: 0.71 },
};

export const FREE: ModelPrice = { inputUsdPerMillion: 0, outputUsdPerMillion: 0 };

export function costUsd(usage: TokenUsage, price: ModelPrice): number {
  return (usage.inputTokens * price.inputUsdPerMillion + usage.outputTokens * price.outputUsdPerMillion) / 1_000_000;
}

export interface BudgetLimits {
  /** Hard cap sent to the provider on every call, whatever the caller asked for. */
  maxOutputTokensPerCall: number;
  /** Model calls allowed while serving one API request (repairs and retries included). */
  maxCallsPerRequest: number;
  /** Input + output tokens allowed while serving one API request. */
  maxTokensPerRequest: number;
  /** Spend allowed per UTC day across all requests. */
  dailyCostCapUsd: number;
}

export const DEFAULT_LIMITS: BudgetLimits = {
  maxOutputTokensPerCall: 1_024,
  maxCallsPerRequest: 6,
  maxTokensPerRequest: 20_000,
  dailyCostCapUsd: 0.5,
};

export type BudgetScope = "request_calls" | "request_tokens" | "daily_cost";

export class BudgetExceededError extends Error {
  constructor(
    readonly scope: BudgetScope,
    message: string,
  ) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

/**
 * Spend per UTC day. In memory: it resets when the process restarts, which is acceptable for a
 * single-instance demo and is documented as a limitation (ADR 0007).
 */
export class SpendLedger {
  private day = "";
  private spent = 0;

  constructor(private readonly now: () => number = Date.now) {}

  private roll(): void {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.spent = 0;
    }
  }

  spentToday(): number {
    this.roll();
    return this.spent;
  }

  add(amountUsd: number): void {
    this.roll();
    this.spent += amountUsd;
  }
}

/**
 * Decorator that enforces the budget before every call and records usage after it.
 * Checks are made before calling, using the worst case for the call (all output tokens used),
 * so a call that could break the daily cap is never sent.
 */
export class BudgetedModelClient implements ModelClient {
  readonly name: string;
  readonly model: string;

  constructor(
    private readonly inner: ModelClient,
    private readonly price: ModelPrice,
    private readonly limits: BudgetLimits = DEFAULT_LIMITS,
    private readonly ledger: SpendLedger = new SpendLedger(),
  ) {
    this.name = inner.name;
    this.model = inner.model;
  }

  async completeJson(request: StructuredRequest): Promise<StructuredResponse> {
    const maxOutputTokens = Math.min(request.maxOutputTokens, this.limits.maxOutputTokensPerCall);
    this.checkRequestBudget();
    this.checkDailyBudget(request, maxOutputTokens);

    const response = await this.inner.completeJson({ ...request, maxOutputTokens });

    const cost = costUsd(response.usage, this.price);
    this.ledger.add(cost);
    recordUsage({
      step: request.step,
      model: response.model,
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
      costUsd: cost,
      latencyMs: response.latencyMs,
    });
    return response;
  }

  private checkRequestBudget(): void {
    const usage = currentContext()?.usage ?? [];
    if (usage.length >= this.limits.maxCallsPerRequest) {
      throw new BudgetExceededError("request_calls", `this request already made ${usage.length} model calls`);
    }
    const tokens = usage.reduce((sum, r) => sum + r.inputTokens + r.outputTokens, 0);
    if (tokens >= this.limits.maxTokensPerRequest) {
      throw new BudgetExceededError("request_tokens", `this request already used ${tokens} tokens`);
    }
  }

  private checkDailyBudget(request: StructuredRequest, maxOutputTokens: number): void {
    const inputChars = request.messages.reduce((sum, m) => sum + m.content.length, 0);
    const worstCase = costUsd({ inputTokens: Math.ceil(inputChars / 3), outputTokens: maxOutputTokens }, this.price);
    if (this.ledger.spentToday() + worstCase > this.limits.dailyCostCapUsd) {
      throw new BudgetExceededError("daily_cost", "the daily model spending cap has been reached");
    }
  }
}
