import { describe, expect, it } from "vitest";
import { DependencyError } from "@wayfinder/resilience";
import {
  BudgetedModelClient,
  extractIntent,
  FakeModelClient,
  INTENT_EXTRACTION_V1,
  INTENT_EXTRACTION_V2,
  INTENT_EXTRACTION_VERSIONS,
  PromptRegistry,
  type ModelClient,
} from "../src/index.ts";

const registry = new PromptRegistry();
const prompt = registry.register(INTENT_EXTRACTION_V1);
const now = new Date("2026-12-21T15:00:00Z"); // 11:30 in St. John's (UTC-03:30)
const options = { now, timeZone: "America/St_Johns", timeoutMs: 10_000 };

const mallAndGas = {
  destination: { text: "the mall", category: null },
  stops: [{ query: { text: "gas station", category: "fuel" }, attributes: [], visitMinutes: null }],
  constraints: [{ kind: "arrive_by", at: "2026-12-21T17:00:00-03:30", strength: "must" }],
  clarifications: [{ field: "destination", question: "Which mall: Avalon Mall or Village Mall?" }],
};

describe("extractIntent", () => {
  it("returns a validated intent from a good reply, using the strict schema and the versioned prompt", async () => {
    const model = new FakeModelClient([{ json: mallAndGas }]);
    const result = await extractIntent(model, prompt, "Take me to the mall by 5 pm, I need gas first", options);

    expect(result).toMatchObject({ status: "ok", attempts: 1, prompt: "intent.extract@1" });
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.intent.stops[0]!.query.category).toBe("fuel");
    expect(result.intent.destination).toEqual({ text: "the mall" }); // null removed, not kept
    const sent = model.requests[0]!;
    expect(sent.schema).toMatchObject({ name: "trip_intent", strict: true });
    expect(sent.temperature).toBe(0);
    expect(sent.messages[1]!.content).toContain("Current local time: 2026-12-21T11:30:00-03:30 (America/St_Johns)");
    expect(sent.messages[1]!.content).toContain("<user_request>\nTake me to the mall");
  });

  it("rejects invented coordinates and repairs once, telling the model exactly what was wrong", async () => {
    const invented = { ...mallAndGas, destination: { text: "Avalon Mall", lat: 47.56, lng: -52.75 } };
    const model = new FakeModelClient([{ json: invented }, { json: mallAndGas }]);
    const result = await extractIntent(model, prompt, "Take me to the mall", options);

    expect(result).toMatchObject({ status: "ok", attempts: 2 });
    const repair = model.requests[1]!;
    expect(repair.step).toBe("intent.repair");
    expect(repair.messages.at(-1)!.content).toMatch(/destination: .*lat/);
  });

  it("gives up after one repair and keeps the user's text for manual entry", async () => {
    const model = new FakeModelClient([{ json: { destination: {} } }, { json: { stops: "none" } }, { json: mallAndGas }]);
    const result = await extractIntent(model, prompt, "somewhere nice", options);

    expect(result).toMatchObject({ status: "fallback", reason: "invalid_output", attempts: 2, userText: "somewhere nice" });
    expect(model.requests).toHaveLength(2);
  });

  it("accepts the merged constraint shape and rejects a wrong mix of fields", async () => {
    const merged = (c: Record<string, unknown>) => ({
      ...mallAndGas,
      constraints: [{ kind: null, at: null, minutes: null, feature: null, objective: null, strength: "prefer", ...c }],
    });
    const model = new FakeModelClient([
      { json: merged({ kind: "avoid" }) }, // avoid without a feature: the contract says no
      { json: merged({ kind: "avoid", feature: "tolls" }) },
    ]);
    const result = await extractIntent(model, prompt, "Take me to the mall, no tolls if possible", options);
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.attempts).toBe(2);
    expect(result.intent.constraints).toEqual([{ kind: "avoid", feature: "tolls", strength: "prefer" }]);
  });

  it("repairs a reply that is not JSON at all", async () => {
    const model = new FakeModelClient([{ text: "Sure! Here is your trip:" }, { json: mallAndGas }]);
    const result = await extractIntent(model, prompt, "mall", options);
    expect(result).toMatchObject({ status: "ok", attempts: 2 });
    expect(model.requests[1]!.messages.at(-1)!.content).toContain("not valid JSON");
  });

  it("falls back on a model outage without calling again", async () => {
    const model = new FakeModelClient([{ error: new DependencyError("model", "unavailable", "503") }, { json: mallAndGas }]);
    const result = await extractIntent(model, prompt, "Take me home", options);
    expect(result).toMatchObject({ status: "fallback", reason: "model_unavailable", userText: "Take me home" });
    expect(model.requests).toHaveLength(1);
  });

  it("falls back when the model is slower than the time limit, and aborts the call", async () => {
    let aborted = false;
    const slow: ModelClient = {
      name: "slow",
      model: "slow",
      completeJson: (request) =>
        new Promise((resolve) => {
          request.signal?.addEventListener("abort", () => (aborted = true));
          setTimeout(() => resolve({ text: "{}", usage: { inputTokens: 1, outputTokens: 1 }, model: "slow", latencyMs: 0 }), 200);
        }),
    };
    const result = await extractIntent(slow, prompt, "Take me home", { ...options, timeoutMs: 20 });
    expect(result).toMatchObject({ status: "fallback", reason: "timeout" });
    expect(aborted).toBe(true);
  });

  it("falls back when the budget refuses the call", async () => {
    const fake = new FakeModelClient([{ json: mallAndGas }]);
    const broke = new BudgetedModelClient(fake, { inputUsdPerMillion: 1, outputUsdPerMillion: 1 }, {
      maxOutputTokensPerCall: 800,
      maxCallsPerRequest: 5,
      maxTokensPerRequest: 10_000,
      dailyCostCapUsd: 0,
    });
    const result = await extractIntent(broke, prompt, "Take me home", options);
    expect(result).toMatchObject({ status: "fallback", reason: "budget_exceeded" });
    expect(fake.requests).toHaveLength(0);
  });

  it("turns a deadline that has already passed into a question instead of planning with it", async () => {
    const past = { ...mallAndGas, clarifications: [], constraints: [{ kind: "arrive_by", at: "2026-12-21T09:00:00-03:30", strength: "must" }] };
    const result = await extractIntent(new FakeModelClient([{ json: past }]), prompt, "Get me to the mall by 9 am", options);
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.intent.constraints).toEqual([]);
    expect(result.intent.clarifications).toEqual([
      { field: "deadline", question: "That arrival time has already passed. What time do you need to arrive?" },
    ]);
    expect(result.adjustments).toHaveLength(1);
  });
});

describe("intent.extract prompt", () => {
  it("is pinned: changing the text without bumping the version fails this test", () => {
    expect(prompt.ref).toBe("intent.extract@1");
    expect(prompt.fingerprint).toBe("dd3994a09403e969");
    const v2 = new PromptRegistry().register(INTENT_EXTRACTION_V2);
    expect(v2.ref).toBe("intent.extract@2");
    expect(v2.fingerprint).toBe("14035e53dc4244bd");
  });

  it("lists every version oldest first, and v2 keeps v1's user message so only the rules differ", () => {
    expect(INTENT_EXTRACTION_VERSIONS.map((p) => p.version)).toEqual([1, 2]);
    const input = { text: "Take me home", localNow: "2026-12-21T11:30:00-03:30", timeZone: "America/St_Johns" };
    expect(INTENT_EXTRACTION_V2.user(input)).toBe(INTENT_EXTRACTION_V1.user(input));
  });
});
