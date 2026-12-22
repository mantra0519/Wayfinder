# 0011. Evals: a golden set scored in code, real model replies recorded once and replayed in CI

**Status:** Accepted, 2026-12-21

## Context

The brief asks for at least 10 test cases with expected, actual and pass or fail, and scores
"testing and evaluation" on measurable quality and honest reporting. Unit tests already cover the
code with a scripted fake model, but they say nothing about the real model: whether it marks a
deadline as required, keeps "accessible parking" on the right stop, or asks instead of guessing.
Calling the model in every test run is not an option: Groq is a shared free tier, tests must never
call a paid API, and a live model makes CI results change from run to run. The day-3 smoke run
already showed three quality issues that had no test to hold them.

## Decision

1. **One golden set, two kinds of case** (`evals/src/cases.ts`).
   - *Recorded* cases measure the real model. Their replies are recorded once, on purpose, with
     `npm run evals:record` (a hard cap of 20 model calls per run, $0.05 daily cap), and replayed
     after that.
   - *Scripted* cases fix the model's reply by hand, to test what code does with it: a repaired
     reply, two bad replies, a model or map outage, hostile text in a place description, a
     conflict followed by the user's choice. They are reported separately and never counted as
     model quality.
2. **Checks are code, not a judge model.** Each case lists small checks (`evals/src/checks.ts`)
   in four groups: intent, plan, safety, resilience. Each one states its expected result in words
   and reports the actual result, so the table is readable without the code. No model grades a
   model.
3. **Replays are tied to the exact request.** Each recorded reply stores a SHA-256 of the
   messages, schema and output settings that produced it. If the prompt, the schema or the case
   text changes, the replay no longer matches and the case is reported as `stale`, never scored
   with an old answer. A case with no recording is `not recorded`, never a pass. Provider failures
   during recording (outage, timeout, budget) are not saved, because they are not answers.
4. **Every recorded case is shown to be passable.** A test runs each recorded case with a
   hand-written correct reply and expects every check to pass. A failure after recording therefore
   points at the model, not at a case nobody could pass. This test found two problems before any
   model call: a deadline no single dropped stop could fix (the case was changed), and the planner
   geocoding the word "unknown" for a request that was not a trip (the code was fixed).
5. **The results file is a CI gate.** `evals/results.md` contains no run time, so the same code
   and recordings always give the same file. A test regenerates it and fails if it differs from
   the committed one, so any change in quality, better or worse, shows up as a diff in review.
   Known failures stay visible in the table: the gate is "no unreviewed change", not "everything
   passes".
6. **Metrics follow the TravelPlanner benchmark** (Xie et al., ICML 2024): macro (cases where
   every check passed) and micro (single checks passed), per group, plus the recorded tokens,
   cost and latency of the real calls.

## Consequences

- The first baseline, prompt `intent.extract@1` on `openai/gpt-oss-20b`: 7 of 11 recorded cases
  pass (macro), 32 of their 44 checks (micro); all 6 scripted cases pass (14 of 14 checks). 11 calls, $0.0025, mean
  latency 710 ms. The failures are about requirement strength (a required deadline marked
  "prefer", an optional one marked "must"), "keep that order" not becoming a constraint, a stop
  made out of an attribute, and "by 6" guessed instead of asked.
- A new prompt version gets its own recordings (replays live under the prompt's id), so two
  versions can be compared on the same cases. With 11 cases the set is small: an improvement on
  it is a signal, not proof, and tuning the prompt to these exact sentences would overfit. New
  failure reports should become new cases first.
- Prompt v2 (same day) spells out stops vs features, strength per item, unclear times, order and
  the time format, with examples that are not the eval sentences. Three held-out cases were
  written and recorded with v1 first. Result on 14 recorded cases: v1 8/14 (held out 1/3, checks
  41/55), v2 12/14 (held out 3/3, checks 49/55); the API now uses v2. Two cases still fail with v2
  (the attribute made into a stop with a required deadline, and "by 6" guessed). The v2 recording
  also found a provider behaviour: Groq answers 400 `json_validate_failed` when the model's JSON
  breaks the strict schema (here a time without seconds). The adapter now returns that text as an
  untrusted reply, so validation and the one repair run, instead of reporting an outage.
- Recording is paced (12 s between cases) for the free tier's 8,000 tokens a minute; without it,
  half of one run came back 429.
- Replays age: they show what the model did on the day they were recorded. The table shows the
  model and the record date of each case.
- The integration tests against PostgreSQL still need a database and are skipped in CI.
