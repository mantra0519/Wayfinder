import { DependencyError, failureKindForStatus, realSleeper, withRetry, type RetryPolicy, type Sleeper } from "@wayfinder/resilience";
import { redactString } from "@wayfinder/observability";
import { z } from "zod";
import type { ModelClient, StructuredRequest, StructuredResponse } from "./port.ts";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
/** Cheapest Groq model with strict structured outputs (console.groq.com/docs, checked 2026-12-21). */
export const GROQ_DEFAULT_MODEL = "openai/gpt-oss-20b";

export interface OpenAiCompatibleOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  /** For reasoning models such as gpt-oss: less reasoning means fewer output tokens. */
  reasoningEffort?: "low" | "medium" | "high";
  retry?: RetryPolicy;
  fetchFn?: typeof fetch;
  sleeper?: Sleeper;
  clock?: () => number;
}

const ChatCompletion = z.object({
  model: z.string().optional(),
  choices: z
    .array(z.object({ message: z.object({ content: z.string().nullable() }), finish_reason: z.string().nullable().optional() }))
    .min(1),
  usage: z.object({ prompt_tokens: z.number().int().min(0), completion_tokens: z.number().int().min(0) }).optional(),
});

/**
 * Any server that speaks the OpenAI chat completions API: Groq by default, or OpenAI, or a local
 * Ollama, by base URL. Structured output only (no tools, no streaming), because Groq cannot combine
 * json_schema output with either. Transient failures (timeout, 429, 5xx) get one retry.
 * The key goes only in the Authorization header and never into an error message.
 */
export class OpenAiCompatibleClient implements ModelClient {
  readonly name: string;
  readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly clock: () => number;

  constructor(private readonly options: OpenAiCompatibleOptions) {
    this.model = options.model ?? GROQ_DEFAULT_MODEL;
    this.name = (options.baseUrl ?? GROQ_BASE_URL) === GROQ_BASE_URL ? "groq" : "openai_compatible";
    this.fetchFn = options.fetchFn ?? fetch;
    this.clock = options.clock ?? Date.now;
  }

  completeJson(request: StructuredRequest): Promise<StructuredResponse> {
    return withRetry(
      () => this.once(request),
      this.options.retry ?? { maxAttempts: 2, baseDelayMs: 300, maxDelayMs: 2_000 },
      { sleeper: this.options.sleeper ?? realSleeper },
    );
  }

  private async once(request: StructuredRequest): Promise<StructuredResponse> {
    if (request.signal?.aborted) throw new DependencyError("model", "timeout", "model call was aborted");
    const body = {
      model: this.model,
      messages: request.messages,
      temperature: request.temperature ?? 0,
      max_completion_tokens: request.maxOutputTokens,
      ...(this.options.reasoningEffort ? { reasoning_effort: this.options.reasoningEffort } : {}),
      response_format: {
        type: "json_schema",
        json_schema: { name: request.schema.name, strict: request.schema.strict, schema: request.schema.jsonSchema },
      },
    };
    const started = this.clock();
    let response: Response;
    try {
      response = await this.fetchFn(`${this.options.baseUrl ?? GROQ_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.options.apiKey}` },
        body: JSON.stringify(body),
        ...(request.signal ? { signal: request.signal } : {}),
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      throw new DependencyError("model", aborted ? "timeout" : "unavailable", "the model provider could not be reached");
    }
    const inputChars = request.messages.reduce((sum, m) => sum + m.content.length, 0);
    if (!response.ok) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const error = await this.providerError(response);
      // Groq checks strict output itself and answers 400 when the model's JSON breaks the schema,
      // with the model's text in `failed_generation`. That is a bad answer, not an outage: hand the
      // text back (untrusted, like any reply) so the caller's validation and one repair can run.
      if (response.status === 400 && error.code === "json_validate_failed" && typeof error.failedGeneration === "string") {
        const text = error.failedGeneration;
        return {
          text,
          usage: { inputTokens: Math.ceil(inputChars / 3), outputTokens: Math.ceil(text.length / 3) },
          model: this.model,
          latencyMs: this.clock() - started,
        };
      }
      const reason = error.message;
      throw new DependencyError(
        "model",
        failureKindForStatus(response.status),
        `the model provider answered ${response.status}${reason ? `: ${reason}` : ""}`,
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
      );
    }
    const parsed = ChatCompletion.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) throw new DependencyError("model", "invalid_response", "the model provider returned an unexpected shape");

    const text = parsed.data.choices[0]!.message.content ?? "";
    // If a server leaves usage out, over-estimate (3 characters per token) so budgets stay safe.
    const usage = parsed.data.usage
      ? { inputTokens: parsed.data.usage.prompt_tokens, outputTokens: parsed.data.usage.completion_tokens }
      : { inputTokens: Math.ceil(inputChars / 3), outputTokens: Math.ceil(text.length / 3) };
    return { text, usage, model: parsed.data.model ?? this.model, latencyMs: this.clock() - started };
  }

  /**
   * The provider's own error message (e.g. why a schema was rejected), so failures can be fixed.
   * It is shortened, run through redaction, and the key is removed in case the provider echoes it.
   * `failedGeneration` is the model's rejected output, kept whole: it is returned as a reply, never logged.
   */
  private async providerError(response: Response): Promise<{ message: string; code?: string; failedGeneration?: string }> {
    const body = await response.json().catch(() => undefined);
    const error = (body as { error?: { message?: unknown; code?: unknown; failed_generation?: unknown } } | undefined)?.error;
    const message = typeof error?.message === "string" ? redactString(error.message.split(this.options.apiKey).join("[REDACTED]")).slice(0, 300) : "";
    return {
      message,
      ...(typeof error?.code === "string" ? { code: error.code } : {}),
      ...(typeof error?.failed_generation === "string" ? { failedGeneration: error.failed_generation } : {}),
    };
  }
}
