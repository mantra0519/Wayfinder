// Runs the golden set offline for every prompt version (recorded replies and scripts, simulated
// places) and writes evals/results.md. No network calls: safe to run anywhere, any number of times.
import { writeFileSync } from "node:fs";
import { summarise } from "./report.ts";
import { RESULTS_PATH, runSuite } from "./suite.ts";

const { byPrompt, markdown } = await runSuite();
writeFileSync(RESULTS_PATH, markdown);
for (const { prompt, results } of byPrompt) {
  const s = summarise(results);
  console.log(`\n${prompt}: ${s.byStatus.pass}/${s.cases} cases pass, recorded ${s.casePassRate.recorded.passed}/${s.casePassRate.recorded.total}, checks ${s.checkPassRate.all.passed}/${s.checkPassRate.all.total}`);
  for (const r of results.filter((x) => x.source === "recorded")) {
    const failed = r.checks.filter((c) => !c.pass).map((c) => `${c.expected} (got ${c.actual})`);
    console.log(`  ${r.status.toUpperCase().padEnd(12)} ${r.id}${failed.length ? `: ${failed.join("; ")}` : r.detail ? `: ${r.detail}` : ""}`);
  }
}
console.log(`\nWrote ${RESULTS_PATH}`);
