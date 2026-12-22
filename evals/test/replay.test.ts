import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FakeModelClient, type StructuredRequest } from "@wayfinder/ai";
import {
  CASES,
  CURRENT_PROMPT,
  loadReplay,
  RecordingModelClient,
  ReplayModelClient,
  requestHash,
  runCase,
  saveReplay,
  StaleReplayError,
  type ReplayFile,
} from "../src/index.ts";

const request = (text: string): StructuredRequest => ({
  step: "intent.extract",
  messages: [{ role: "user", content: text }],
  schema: { name: "trip_intent", jsonSchema: {}, strict: true },
  maxOutputTokens: 800,
  temperature: 0,
});
const dir = mkdtempSync(path.join(tmpdir(), "wayfinder-replays-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function record(text: string): Promise<ReplayFile> {
  const recorder = new RecordingModelClient(new FakeModelClient([{ json: { destination: { text: "Harbourview Mall" } } }]));
  await recorder.completeJson(request(text));
  return { caseId: "c1", prompt: "intent.extract@1", provider: "fake", model: "fake-model", recordedAt: "2026-12-21T12:00:00.000Z", costUsd: 0, replies: recorder.replies };
}

describe("recorded replies", () => {
  it("hashes the request content, not the abort signal", () => {
    const a = request("Take me to the mall");
    expect(requestHash(a)).toBe(requestHash({ ...a, signal: new AbortController().signal }));
    expect(requestHash(a)).not.toBe(requestHash(request("Take me to the mal")));
  });

  it("replays the recorded reply for the same request", async () => {
    const replay = new ReplayModelClient(await record("Take me to the mall"));
    const response = await replay.completeJson(request("Take me to the mall"));
    expect(JSON.parse(response.text)).toEqual({ destination: { text: "Harbourview Mall" } });
  });

  it("refuses a changed request, and a call that was never recorded", async () => {
    await expect(new ReplayModelClient(await record("Take me to the mall")).completeJson(request("changed prompt"))).rejects.toBeInstanceOf(
      StaleReplayError,
    );
    const once = new ReplayModelClient(await record("Take me to the mall"));
    await once.completeJson(request("Take me to the mall"));
    await expect(once.completeJson(request("Take me to the mall"))).rejects.toBeInstanceOf(StaleReplayError);
  });

  it("saves and loads a replay file, and finds nothing for an unknown case", async () => {
    saveReplay(await record("Take me to the mall"), dir);
    expect(loadReplay("intent.extract@1", "c1", dir)?.replies).toHaveLength(1);
    expect(loadReplay("intent.extract@1", "missing", dir)).toBeNull();
  });

  it("reports a recorded case without a recording as not recorded, and a mismatched one as stale", async () => {
    const c = CASES.find((x) => x.id === "simple-destination")!;
    expect((await runCase(c, CURRENT_PROMPT, () => null)).status).toBe("not_recorded");
    const stale = await runCase(c, CURRENT_PROMPT, () => ({ ...OLD_RECORDING, caseId: c.id }));
    expect(stale.status).toBe("stale");
  });
});

const OLD_RECORDING: ReplayFile = {
  caseId: "x",
  prompt: "intent.extract@1",
  provider: "fake",
  model: "fake-model",
  recordedAt: "2026-12-21T12:00:00.000Z",
  costUsd: 0,
  replies: [{ requestHash: "0".repeat(64), step: "intent.extract", text: "{}", inputTokens: 1, outputTokens: 1, latencyMs: 1 }],
};
