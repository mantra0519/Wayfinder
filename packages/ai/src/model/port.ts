// The only way the rest of the system talks to a language model.
// Adapters (Groq, any OpenAI-compatible server, the scripted fake) implement this interface.

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OutputSchema {
  /** Short identifier sent to the provider, e.g. "trip_intent". */
  name: string;
  /** JSON Schema the provider should follow. Our own Zod validation still runs afterwards. */
  jsonSchema: Record<string, unknown>;
  /** Ask the provider for constrained decoding when it supports it. */
  strict: boolean;
}

export interface StructuredRequest {
  /** Which pipeline step is calling, for usage records and traces (e.g. "intent.extract"). */
  step: string;
  messages: ChatMessage[];
  schema: OutputSchema;
  maxOutputTokens: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface StructuredResponse {
  /** Raw text the model produced. Callers parse and validate it; it is untrusted. */
  text: string;
  usage: TokenUsage;
  model: string;
  latencyMs: number;
}

export interface ModelClient {
  readonly name: string;
  readonly model: string;
  completeJson(request: StructuredRequest): Promise<StructuredResponse>;
}
