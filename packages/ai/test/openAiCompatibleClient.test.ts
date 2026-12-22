import { describe, expect, it } from "vitest";
import { OpenAiCompatibleClient, type StructuredRequest } from "../src/index.ts";

const KEY = "gsk_test_000000000000000000000000";

function scriptedFetch(replies: { status: number; body: unknown; headers?: Record<string, string> }[]) {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const reply = replies.shift();
    if (!reply) throw new TypeError("fetch failed");
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), {
      status: reply.status,
      ...(reply.headers ? { headers: reply.headers } : {}),
    });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const ok = (content: string | null, usage: unknown = { prompt_tokens: 120, completion_tokens: 40 }) => ({
  status: 200,
  body: { model: "openai/gpt-oss-20b", choices: [{ message: { content }, finish_reason: "stop" }], usage },
});

const request: StructuredRequest = {
  step: "intent.extract",
  messages: [
    { role: "system", content: "rules" },
    { role: "user", content: "take me home" },
  ],
  schema: { name: "trip_intent", jsonSchema: { type: "object" }, strict: true },
  maxOutputTokens: 800,
  temperature: 0,
};
const noWait = { sleep: async () => undefined };

describe("OpenAiCompatibleClient", () => {
  it("calls Groq's chat completions with a strict json_schema response format", async () => {
    const { fetchFn, calls } = scriptedFetch([ok('{"a":1}')]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, reasoningEffort: "low" });
    const response = await client.completeJson(request);

    expect(client.name).toBe("groq");
    expect(calls[0]!.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]!.body).toMatchObject({
      model: "openai/gpt-oss-20b",
      temperature: 0,
      max_completion_tokens: 800,
      reasoning_effort: "low",
      response_format: { type: "json_schema", json_schema: { name: "trip_intent", strict: true, schema: { type: "object" } } },
    });
    expect(calls[0]!.body).not.toHaveProperty("tools");
    expect(response).toMatchObject({ text: '{"a":1}', usage: { inputTokens: 120, outputTokens: 40 }, model: "openai/gpt-oss-20b" });
  });

  it("uses another OpenAI-compatible server by base URL", async () => {
    const { fetchFn, calls } = scriptedFetch([ok("{}")]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, baseUrl: "http://localhost:11434/v1", model: "qwen3:8b" });
    await client.completeJson(request);
    expect(client.name).toBe("openai_compatible");
    expect(calls[0]!.url).toBe("http://localhost:11434/v1/chat/completions");
  });

  it("retries one rate-limited call, honouring Retry-After", async () => {
    const waits: number[] = [];
    const { fetchFn, calls } = scriptedFetch([{ status: 429, body: {}, headers: { "retry-after": "1" } }, ok("{}")]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, sleeper: { sleep: async (ms) => void waits.push(ms) } });
    await client.completeJson(request);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([1_000]);
  });

  it("does not retry a rejected key, and never puts the key in the error", async () => {
    const { fetchFn, calls } = scriptedFetch([{ status: 401, body: { error: { message: `Invalid API Key ${KEY}` } } }, ok("{}")]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, sleeper: noWait });
    const error = await client.completeJson(request).catch((e: Error) => e);
    expect(error).toMatchObject({ kind: "unauthorized" });
    expect(String((error as Error).message)).not.toContain(KEY);
    expect(calls).toHaveLength(1);
  });

  it("passes on the provider's reason for a rejected request, shortened", async () => {
    const reason = "json_schema: 'format' is not supported in strict mode " + "x".repeat(400);
    const { fetchFn } = scriptedFetch([{ status: 400, body: { error: { message: reason } } }]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, sleeper: noWait });
    const error = (await client.completeJson(request).catch((e: Error) => e)) as Error;
    expect(error).toMatchObject({ kind: "invalid_request" });
    expect(error.message).toContain("answered 400: json_schema: 'format' is not supported");
    expect(error.message.length).toBeLessThan(400);
  });

  it("returns the model's own text when the provider's schema check rejects it, so it can be repaired", async () => {
    const generated = '{"constraints":[{"kind":"arrive_by","at":"2026-12-21T17:00-03:30"}]}';
    const { fetchFn, calls } = scriptedFetch([
      {
        status: 400,
        body: { error: { message: "Generated JSON does not match the expected schema.", type: "invalid_request_error", code: "json_validate_failed", failed_generation: generated } },
      },
    ]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, sleeper: noWait });
    const response = await client.completeJson(request);
    expect(response.text).toBe(generated);
    expect(response.usage.outputTokens).toBe(Math.ceil(generated.length / 3)); // not reported: over-estimated
    expect(calls).toHaveLength(1); // not retried: the same request would fail the same way

    const other = scriptedFetch([{ status: 400, body: { error: { message: "bad request", code: "invalid_request" } } }]);
    const error = (await new OpenAiCompatibleClient({ apiKey: KEY, fetchFn: other.fetchFn, sleeper: noWait }).completeJson(request).catch((e: Error) => e)) as Error;
    expect(error.message).toContain("400: bad request");
  });

  it("gives up after one retry on a lasting outage", async () => {
    const { fetchFn, calls } = scriptedFetch([{ status: 503, body: {} }, { status: 503, body: {} }, ok("{}")]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, sleeper: noWait });
    await expect(client.completeJson(request)).rejects.toMatchObject({ kind: "unavailable" });
    expect(calls).toHaveLength(2);
  });

  it("treats an unexpected response shape as a provider error", async () => {
    const { fetchFn } = scriptedFetch([{ status: 200, body: { choices: [] } }]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, sleeper: noWait });
    await expect(client.completeJson(request)).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("over-estimates usage when the server leaves it out, so budgets stay safe", async () => {
    const { fetchFn } = scriptedFetch([{ status: 200, body: { choices: [{ message: { content: '{"a":1}' } }] } }]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn });
    const response = await client.completeJson(request);
    expect(response.usage).toEqual({ inputTokens: 6, outputTokens: 3 });
  });

  it("does not call at all when the caller has already given up", async () => {
    const { fetchFn, calls } = scriptedFetch([ok("{}")]);
    const client = new OpenAiCompatibleClient({ apiKey: KEY, fetchFn, sleeper: noWait });
    await expect(client.completeJson({ ...request, signal: AbortSignal.abort() })).rejects.toMatchObject({ kind: "timeout" });
    expect(calls).toHaveLength(0);
  });
});
