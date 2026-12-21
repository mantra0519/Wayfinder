# 0007. AI layer: one model port, a budget guard, versioned prompts, strict intent extraction

**Status:** Accepted, 2026-12-21

## Context

The brief asks for a model adapter abstraction, prompt versions, structured-output validation, a
timeout policy (10 s, falling back to manual address entry) and bounded retries. The free Groq tier
has daily limits and other providers cost money, so every call must have a known upper bound.

Groq's docs (checked 2026-12-21, `docs/references.md`):

- `openai/gpt-oss-20b` and `openai/gpt-oss-120b` support `json_schema` output with `strict: true`;
  gpt-oss-20b is the cheaper one ($0.17 input, $0.36 output per million tokens).
- Strict mode requires every field to be required and every object to set `additionalProperties: false`.
- Structured output cannot be combined with tool use or streaming.

## Decision

1. **One port, `ModelClient.completeJson()`.** It takes messages and an output schema and returns
   raw text plus token usage. Adapters: `OpenAiCompatibleClient` (Groq by default; OpenAI or a local
   Ollama by base URL) and `FakeModelClient` (a script, for tests and evals). Tests never call a
   real model.
2. **Budget guard as a decorator** (`BudgetedModelClient`), wrapped around any client:
   - caps `max_completion_tokens` on every call, whatever the caller asked for;
   - limits calls and tokens per API request, read from the request context;
   - refuses a call if its worst case (all output tokens used) could break the daily cost cap;
   - records step, model, tokens, cost and latency into the request context after every call.
3. **Prompts are versioned and fingerprinted.** Each prompt has an id and a version (`intent.extract@1`),
   recorded with every result. A test pins the sha256 fingerprint of each version, so editing a
   prompt without bumping its version fails CI.
4. **The strict schema is generated from the contract.** `toStrictJsonSchema(TripIntent)` turns
   the Zod contract into strict-mode form (all fields required, optional ones nullable, objects
   closed, `oneOf` as `anyOf`, no regex patterns). Nulls are removed and the reply is parsed by the
   real `TripIntent` schema, so the contract is the single source of truth and Zod is the gate.
5. **One repair, then fallback.** If the reply is not JSON or fails the contract, the model gets
   one more call with the exact validation errors. Any other failure (outage, timeout, budget, a
   second bad reply) returns `status: "fallback"` with the user's original text, so the app can
   switch to manual address entry. The 10 s limit covers both attempts together.
6. **Untrusted text is marked as data.** The user's request goes inside `<user_request>` tags;
   tags inside the text are neutralised so it cannot close the block. This lowers injection risk
   but does not remove it, so code still validates everything the model returns (ADR 0004).
7. **Code does the clock work.** The current local time with its offset (St. John's is UTC-03:30)
   is computed in code and given to the model. A deadline that is already in the past is removed
   by code and turned into a clarifying question.

## Consequences

- Intent extraction and tool calling are separate calls (Groq limitation), which also matches
  plan-then-execute: the plan is fixed from the request before any tool output is read.
- The daily spend ledger is in memory and resets on restart. Acceptable for a single-instance demo;
  a shared deployment would keep it in PostgreSQL.
- If a provider leaves `usage` out, tokens are over-estimated (3 characters per token) so the
  budget errs on the safe side.
- Not yet verified against the live API: whether Groq's strict mode accepts every keyword the
  generated schema uses (`anyOf` with null, `format: date-time`, min/max). `npm run smoke:groq`
  makes one real extraction to check this.
