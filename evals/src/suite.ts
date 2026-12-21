import path from "node:path";
import { fileURLToPath } from "node:url";
import { CASES, type EvalCase } from "./cases.ts";
import { toMarkdown } from "./report.ts";
import { EVAL_PROMPT, runCase, type CaseResult } from "./runCase.ts";
import { loadReplay, type ReplayFile } from "./replay.ts";

export const RESULTS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../results.md");

/** Runs every case in order (offline: replays and scripts only) and builds the results table. */
export async function runSuite(
  cases: EvalCase[] = CASES,
  replays: (id: string) => ReplayFile | null = (id) => loadReplay(EVAL_PROMPT.ref, id),
): Promise<{ results: CaseResult[]; markdown: string }> {
  const results: CaseResult[] = [];
  for (const c of cases) results.push(await runCase(c, replays));
  return { results, markdown: toMarkdown(results, EVAL_PROMPT.ref) };
}
