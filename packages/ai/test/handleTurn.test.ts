import { describe, expect, it } from "vitest";
import { FixtureMapsProvider, loadFixtureDataset, SYNTHETIC_DATASET_PATH } from "@wayfinder/maps";
import { FakeModelClient, handleTurn, INTENT_EXTRACTION_V1, PromptRegistry } from "../src/index.ts";

// Fake model and simulated places only: no real model or maps call in this file.
const prompt = new PromptRegistry().register(INTENT_EXTRACTION_V1);
const maps = new FixtureMapsProvider(loadFixtureDataset(SYNTHETIC_DATASET_PATH));
const ctx = { origin: { lat: 47.565, lng: -52.71 }, now: new Date("2026-12-21T15:00:00Z"), timeZone: "America/St_Johns" };
const deps = (model: FakeModelClient) => ({ model, prompt, maps, modelTimeoutMs: 10_000, registry: { sleeper: { sleep: async () => undefined } } });

// The strict-mode shape the model returns: every field present, null for "not said".
const reply = {
  destination: { text: "Harbourview Mall", category: null },
  stops: [{ query: { text: "gas", category: "fuel" }, attributes: [], visitMinutes: null }],
  constraints: [],
  clarifications: [],
};

describe("handleTurn", () => {
  it("makes exactly one model call, then plans in code", async () => {
    const model = new FakeModelClient([{ json: reply }]);
    const result = await handleTurn("Take me to Harbourview Mall, gas on the way", ctx, deps(model));
    expect(result.outcome.kind).toBe("proposal");
    expect(result).toMatchObject({ prompt: "intent.extract@1", modelAttempts: 1 });
    expect(model.requests).toHaveLength(1);
  });

  it("keeps the user's words and offers manual entry when the model is down", async () => {
    const model = new FakeModelClient([]);
    const result = await handleTurn("Take me to Harbourview Mall", ctx, deps(model));
    expect(result.outcome).toMatchObject({
      kind: "fallback",
      reason: "model_unavailable",
      userText: "Take me to Harbourview Mall",
      intent: null,
    });
    if (result.outcome.kind === "fallback") expect(result.outcome.message).toContain("Type the address");
  });
});
