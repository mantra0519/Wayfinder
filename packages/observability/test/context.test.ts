import { describe, expect, it } from "vitest";
import { currentContext, recordUsage, runWithContext, usageSummary } from "../src/index.ts";

const newContext = (requestId: string) => ({ requestId, startedAt: Date.now(), usage: [] });
const usage = (step: string, cost: number) => ({
  step,
  model: "test-model",
  inputTokens: 100,
  outputTokens: 20,
  costUsd: cost,
  latencyMs: 10,
});

describe("request context", () => {
  it("keeps usage from parallel async work on the request that started it", async () => {
    const a = newContext("a");
    const b = newContext("b");

    await Promise.all([
      runWithContext(a, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        recordUsage(usage("intent", 0.0001));
        await Promise.all([
          (async () => recordUsage(usage("tool-1", 0.0002)))(),
          (async () => recordUsage(usage("tool-2", 0.0003)))(),
        ]);
      }),
      runWithContext(b, async () => {
        recordUsage(usage("intent", 0.001));
      }),
    ]);

    expect(usageSummary(a)).toEqual({ calls: 3, inputTokens: 300, outputTokens: 60, costUsd: 0.0006 });
    expect(usageSummary(b).calls).toBe(1);
  });

  it("does nothing outside a request", () => {
    expect(currentContext()).toBeUndefined();
    expect(() => recordUsage(usage("x", 0))).not.toThrow();
  });
});
