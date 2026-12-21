import { DependencyError } from "@wayfinder/resilience";
import type { ModelClient, StructuredRequest, StructuredResponse } from "./port.ts";

/** One scripted turn: a JSON value to return, raw text (for malformed output), or an error to throw. */
export type ScriptedReply = { json: unknown } | { text: string } | { error: Error };

/**
 * A deterministic model for tests, evals and offline demos. It replays a script in order and records
 * every request, so tests can assert what was sent. It never calls the network.
 */
export class FakeModelClient implements ModelClient {
  readonly name = "fake";
  readonly requests: StructuredRequest[] = [];
  private readonly script: ScriptedReply[];

  constructor(
    script: ScriptedReply[],
    readonly model = "fake-model",
  ) {
    this.script = [...script];
  }

  get remaining(): number {
    return this.script.length;
  }

  async completeJson(request: StructuredRequest): Promise<StructuredResponse> {
    this.requests.push(request);
    if (request.signal?.aborted) throw new DependencyError("model", "timeout", "request was aborted");
    const reply = this.script.shift();
    if (!reply) throw new DependencyError("model", "unavailable", "fake model script is exhausted");
    if ("error" in reply) throw reply.error;
    const text = "json" in reply ? JSON.stringify(reply.json) : reply.text;
    const inputChars = request.messages.reduce((sum, m) => sum + m.content.length, 0);
    return {
      text,
      // Rough 4-characters-per-token estimate, so budget code has numbers to work with.
      usage: { inputTokens: Math.ceil(inputChars / 4), outputTokens: Math.ceil(text.length / 4) },
      model: this.model,
      latencyMs: 0,
    };
  }
}
