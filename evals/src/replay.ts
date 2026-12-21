import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelClient, StructuredRequest, StructuredResponse } from "@wayfinder/ai";
import { z } from "zod";

/**
 * Recorded model replies. A real model is called once, on purpose (`npm run evals:record`), and its
 * raw replies are saved. Every later eval run, CI included, replays them: no network, no cost, the
 * same answer every time. Each reply is tied to a hash of the exact request that produced it, so a
 * changed prompt or schema makes the replay stale instead of silently scoring an old answer.
 */
export const ReplayReply = z.object({
  requestHash: z.string().regex(/^[0-9a-f]{64}$/),
  step: z.string(),
  text: z.string(),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  latencyMs: z.number().min(0),
});
export type ReplayReply = z.infer<typeof ReplayReply>;

export const ReplayFile = z.object({
  caseId: z.string(),
  prompt: z.string(),
  provider: z.string(),
  model: z.string(),
  recordedAt: z.iso.datetime(),
  costUsd: z.number().min(0),
  replies: z.array(ReplayReply).min(1),
});
export type ReplayFile = z.infer<typeof ReplayFile>;

/** What identifies a request: the messages, the schema and the output settings. Not the signal. */
export function requestHash(request: StructuredRequest): string {
  const stable = JSON.stringify({
    messages: request.messages,
    schema: request.schema,
    maxOutputTokens: request.maxOutputTokens,
    temperature: request.temperature ?? null,
  });
  return createHash("sha256").update(stable).digest("hex");
}

/** Thrown when a replay does not match the request being made: the recording must be redone. */
export class StaleReplayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleReplayError";
  }
}

/** Serves recorded replies in order and refuses any request that differs from the recorded one. */
export class ReplayModelClient implements ModelClient {
  readonly name = "replay";
  readonly model: string;
  private next = 0;

  constructor(private readonly file: ReplayFile) {
    this.model = file.model;
  }

  async completeJson(request: StructuredRequest): Promise<StructuredResponse> {
    const reply = this.file.replies[this.next];
    if (!reply) throw new StaleReplayError(`no recorded reply for call ${this.next + 1} (${request.step})`);
    if (reply.requestHash !== requestHash(request)) {
      throw new StaleReplayError(`call ${this.next + 1} (${request.step}) differs from the recording`);
    }
    this.next++;
    return {
      text: reply.text,
      usage: { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens },
      model: this.file.model,
      latencyMs: reply.latencyMs,
    };
  }
}

/** Wraps a live client and keeps every request and reply, so they can be saved as a replay. */
export class RecordingModelClient implements ModelClient {
  readonly name: string;
  readonly model: string;
  readonly replies: ReplayReply[] = [];
  /** The last provider error (already redacted by the adapter), so a failed recording can say why. */
  lastError: string | null = null;

  constructor(private readonly inner: ModelClient) {
    this.name = inner.name;
    this.model = inner.model;
  }

  async completeJson(request: StructuredRequest): Promise<StructuredResponse> {
    let response: StructuredResponse;
    try {
      response = await this.inner.completeJson(request);
    } catch (error) {
      this.lastError = (error as Error).message;
      throw error;
    }
    this.replies.push({
      requestHash: requestHash(request),
      step: request.step,
      text: response.text,
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
      latencyMs: response.latencyMs,
    });
    return response;
  }
}

export const REPLAY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../replays");

const fileName = (prompt: string, caseId: string) => path.join(prompt.replace(/[^a-z0-9.]/gi, "_"), `${caseId}.json`);

export function loadReplay(prompt: string, caseId: string, dir = REPLAY_DIR): ReplayFile | null {
  const file = path.join(dir, fileName(prompt, caseId));
  if (!existsSync(file)) return null;
  return ReplayFile.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function saveReplay(replay: ReplayFile, dir = REPLAY_DIR): string {
  const file = path.join(dir, fileName(replay.prompt, replay.caseId));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(ReplayFile.parse(replay), null, 2)}\n`);
  return file;
}
