import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FakeModelClient } from "@wayfinder/ai";
import { CASES, evaluate, RESULTS_PATH, runSuite, runWithModel } from "../src/index.ts";
import { IDEAL_REPLIES } from "./idealReplies.ts";

// Offline only: recorded replies and scripts, simulated places. No model or maps call.
describe("the golden set", () => {
  it("has at least 10 cases, unique ids, and at least one check each", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    for (const c of CASES) expect(c.checks.length, c.id).toBeGreaterThan(0);
    for (const c of CASES.filter((x) => x.source === "scripted")) expect(c.script?.length, c.id).toBeGreaterThan(0);
  });

  it.each(CASES.filter((c) => c.source === "recorded").map((c) => [c.id, c] as const))(
    "%s can be passed by a correct model answer",
    async (_id, c) => {
      const reply = IDEAL_REPLIES[c.id];
      expect(reply, `no ideal reply for ${c.id}`).toBeDefined();
      const run = await runWithModel(c, new FakeModelClient([{ json: reply }]));
      const failed = c.checks.map((check) => evaluate(check, run)).filter((r) => !r.pass);
      expect(failed).toEqual([]);
    },
  );

  it("passes every scripted case and errors on none", async () => {
    const { results } = await runSuite();
    expect(results.filter((r) => r.source === "scripted" && r.status !== "pass")).toEqual([]);
    expect(results.filter((r) => r.status === "error" || r.status === "stale")).toEqual([]);
  });

  it("matches the committed results table (run npm run evals and review the diff if this fails)", async () => {
    const { markdown } = await runSuite();
    expect(markdown).toBe(readFileSync(RESULTS_PATH, "utf8"));
  });
});
