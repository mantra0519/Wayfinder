// Runs the golden set offline (recorded replies and scripts, simulated places) and writes
// evals/results.md. No network calls: safe to run anywhere, any number of times.
import { writeFileSync } from "node:fs";
import { summarise } from "./report.ts";
import { RESULTS_PATH, runSuite } from "./suite.ts";

const { results, markdown } = await runSuite();
writeFileSync(RESULTS_PATH, markdown);
const s = summarise(results);
for (const r of results) {
  const failed = r.checks.filter((c) => !c.pass).map((c) => `${c.expected} (got ${c.actual})`);
  console.log(`${r.status.toUpperCase().padEnd(12)} ${r.id}${failed.length ? `: ${failed.join("; ")}` : r.detail ? `: ${r.detail}` : ""}`);
}
console.log(`\n${s.byStatus.pass}/${s.cases} cases pass. Check pass rate ${s.checkPassRate.all.passed}/${s.checkPassRate.all.total}. Wrote ${RESULTS_PATH}`);
