import { describe, expect, it } from "vitest";
import { runWithContext, type RequestContext } from "@wayfinder/observability";
import {
  BudgetedModelClient,
  BudgetExceededError,
  costUsd,
  DEFAULT_LIMITS,
  FakeModelClient,
  SpendLedger,
  type StructuredRequest,
} from "../src/index.ts";

const request: StructuredRequest = {
  step: "intent.extract",
  messages: [{ role: "user", content: "x".repeat(40) }],
  schema: { name: "t", jsonSchema: {}, strict: true },
  maxOutputTokens: 5_000,
};
const price = { inputUsdPerMillion: 1_000, outputUsdPerMillion: 2_000 };
const context = (): RequestContext => ({ requestId: "r1", startedAt: 0, usage: [] });
const replies = (n: number) => Array.from({ length: n }, () => ({ json: { ok: true } }));

describe("costUsd", () => {
  it("prices input and output tokens separately", () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 500_000 }, { inputUsdPerMillion: 0.17, outputUsdPerMillion: 0.36 })).toBeCloseTo(0.35);
  });
});

describe("BudgetedModelClient", () => {
  it("caps output tokens on every call, whatever the caller asked for", async () => {
    const fake = new FakeModelClient(replies(1));
    const model = new BudgetedModelClient(fake, price, { ...DEFAULT_LIMITS, maxOutputTokensPerCall: 256, dailyCostCapUsd: 100 });
    await model.completeJson(request);
    expect(fake.requests[0]!.maxOutputTokens).toBe(256);
  });

  it("records usage and cost in the request context", async () => {
    const model = new BudgetedModelClient(new FakeModelClient(replies(1)), price, { ...DEFAULT_LIMITS, dailyCostCapUsd: 100 });
    const ctx = context();
    await runWithContext(ctx, () => model.completeJson(request));
    expect(ctx.usage).toHaveLength(1);
    expect(ctx.usage[0]).toMatchObject({ step: "intent.extract", model: "fake-model", inputTokens: 10, outputTokens: 3 });
    expect(ctx.usage[0]!.costUsd).toBeCloseTo(0.016);
  });

  it("refuses a call once the request has used its call allowance", async () => {
    const fake = new FakeModelClient(replies(3));
    const model = new BudgetedModelClient(fake, price, { ...DEFAULT_LIMITS, maxCallsPerRequest: 2, dailyCostCapUsd: 100 });
    await runWithContext(context(), async () => {
      await model.completeJson(request);
      await model.completeJson(request);
      await expect(model.completeJson(request)).rejects.toMatchObject({ scope: "request_calls" });
    });
    expect(fake.requests).toHaveLength(2);
  });

  it("refuses a call once the request has used its token allowance", async () => {
    const model = new BudgetedModelClient(new FakeModelClient(replies(2)), price, { ...DEFAULT_LIMITS, maxTokensPerRequest: 10, dailyCostCapUsd: 100 });
    await runWithContext(context(), async () => {
      await model.completeJson(request);
      await expect(model.completeJson(request)).rejects.toMatchObject({ scope: "request_tokens" });
    });
  });

  it("never sends a call that could break the daily cap, judged on its worst case", async () => {
    const fake = new FakeModelClient(replies(1));
    // Worst case: 14 input tokens + 1,024 output tokens at these prices is about $2.06.
    const model = new BudgetedModelClient(fake, price, { ...DEFAULT_LIMITS, dailyCostCapUsd: 2 });
    await expect(model.completeJson(request)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(fake.requests).toHaveLength(0);
  });

  it("adds real spend to the ledger, which resets at the next UTC day", async () => {
    let now = Date.parse("2026-12-21T23:59:00Z");
    const ledger = new SpendLedger(() => now);
    const model = new BudgetedModelClient(new FakeModelClient(replies(1)), price, { ...DEFAULT_LIMITS, dailyCostCapUsd: 100 }, ledger);
    await model.completeJson(request);
    expect(ledger.spentToday()).toBeCloseTo(0.016);
    now = Date.parse("2026-12-22T00:01:00Z");
    expect(ledger.spentToday()).toBe(0);
  });

  it("records nothing when the provider call fails", async () => {
    const model = new BudgetedModelClient(new FakeModelClient([]), price, { ...DEFAULT_LIMITS, dailyCostCapUsd: 100 });
    const ctx = context();
    await runWithContext(ctx, () => expect(model.completeJson(request)).rejects.toMatchObject({ kind: "unavailable" }));
    expect(ctx.usage).toHaveLength(0);
  });
});
