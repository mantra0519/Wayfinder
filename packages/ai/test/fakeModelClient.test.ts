import { describe, expect, it } from "vitest";
import { DependencyError } from "@wayfinder/resilience";
import { FakeModelClient, type StructuredRequest } from "../src/index.ts";

const request = (overrides: Partial<StructuredRequest> = {}): StructuredRequest => ({
  step: "test",
  messages: [{ role: "user", content: "hello there" }],
  schema: { name: "thing", jsonSchema: { type: "object" }, strict: true },
  maxOutputTokens: 100,
  ...overrides,
});

describe("FakeModelClient", () => {
  it("replays the script in order and records each request", async () => {
    const model = new FakeModelClient([{ json: { a: 1 } }, { text: "not json" }]);
    expect((await model.completeJson(request())).text).toBe('{"a":1}');
    expect((await model.completeJson(request({ step: "second" }))).text).toBe("not json");
    expect(model.requests.map((r) => r.step)).toEqual(["test", "second"]);
    expect(model.remaining).toBe(0);
  });

  it("throws scripted errors, so outages can be tested", async () => {
    const model = new FakeModelClient([{ error: new DependencyError("model", "rate_limited", "429") }]);
    await expect(model.completeJson(request())).rejects.toMatchObject({ kind: "rate_limited" });
  });

  it("reports an exhausted script as an outage instead of inventing an answer", async () => {
    const model = new FakeModelClient([]);
    await expect(model.completeJson(request())).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("estimates token usage so budget checks have numbers", async () => {
    const model = new FakeModelClient([{ json: { ok: true } }]);
    const response = await model.completeJson(request());
    expect(response.usage).toEqual({ inputTokens: 3, outputTokens: 3 });
  });
});
