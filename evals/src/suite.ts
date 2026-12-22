import path from "node:path";
import { fileURLToPath } from "node:url";
import { CASES, type EvalCase } from "./cases.ts";
import { toMarkdown } from "./report.ts";
import { CURRENT_PROMPT, EVAL_PROMPTS, runCase, type CaseResult, type EvalPrompt } from "./runCase.ts";

export const RESULTS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../results.md");

export interface PromptResults {
  prompt: string;
  results: CaseResult[];
}

/** Runs every case for one prompt version (offline: its own recordings, scripts, simulated places). */
export async function runPrompt(prompt: EvalPrompt = CURRENT_PROMPT, cases: EvalCase[] = CASES): Promise<PromptResults> {
  const results: CaseResult[] = [];
  for (const c of cases) results.push(await runCase(c, prompt));
  return { prompt: prompt.ref, results };
}

/** Every prompt version, oldest first, and the results table (details for the latest version). */
export async function runSuite(cases: EvalCase[] = CASES): Promise<{ byPrompt: PromptResults[]; markdown: string }> {
  const byPrompt: PromptResults[] = [];
  for (const prompt of EVAL_PROMPTS) byPrompt.push(await runPrompt(prompt, cases));
  return { byPrompt, markdown: toMarkdown(byPrompt) };
}
