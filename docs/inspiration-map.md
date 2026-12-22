# Inspiration map

Where each design decision comes from: my earlier work, or published research. Work descriptions
are kept general: no employer code, internal names or customer details are used or referenced.

| Decision in this project | Where I did it before | Where it lives here |
|---|---|---|
| Typed request, strict schema output, validation in code | Agentic AI Travel Planner: Pydantic request and plan models through strict JSON-schema output | `packages/contracts` |
| Arithmetic in code, never in the model | Travel Planner: costs computed in code with exact decimals | `packages/domain` |
| Narrow tools, deterministic supervisor, critic with checks, human approval before commit | Travel Planner: LangGraph supervisor, critic with deterministic checks, approval interrupt | `packages/ai/src/orchestrator`, proposal and confirm |
| Prompt-injection defence | Travel Planner: fine-tuned MiniLM classifier for off-topic and injection | No classifier here: tagged input, a strict reply schema and fixed tools (`packages/ai`) |
| Recorded responses replayed in CI, no API keys needed | Travel Planner: golden set with recorded cassettes as a CI gate | Fixture maps adapter, `FakeModelClient`, `evals/` (recorded replies with a request hash, ADR 0011) |
| Idempotent mutations with explicit conflict semantics | HarborShield: per-client idempotency with 409/422 semantics | `idempotency_key` table, `apps/api/src/routes/proposals.ts` |
| Circuit breaker and bounded retries around an external call | HarborShield: Polly circuit breaker on the model call | `packages/resilience`, `ResilientMapsProvider` |
| One tool registry, separate from the API | HarborShield: MCP server over the same handlers as the REST API | `packages/ai/src/tools`. No MCP server is built |
| Measured, honest evaluation with known limits stated | HarborShield and Travel Planner READMEs | `evals/`, README |
| Hybrid retrieval: full-text + vector + rank fusion, cite or abstain | Enterprise AI assistant work: hybrid retrieval in PostgreSQL (pgvector + full-text) | Not built (capability H) |
| Database-enforced tenant isolation | Enterprise AI assistant work: PostgreSQL row-level security | `0002_roles_and_row_security.sql` |
| Fail-fast configuration at startup | Enterprise AI assistant work: encryption-key validation at startup instead of per request | `apps/api/src/config.ts` |
| No secrets in logs or error messages | Enterprise AI assistant work: fixed a startup error that printed a connection string | `packages/observability/src/redact.ts` |
| Per-request token and cost accounting across parallel calls | Enterprise AI assistant work: request context propagated across parallel plugin calls | `packages/observability/src/context.ts` |
| Budgets on every model call: per call, per request, per day | Enterprise AI assistant work: agentic search with per-step budgets | `packages/ai/src/model/budget.ts` |
| Strict, typed model output validated in code, with one repair | Travel Planner: strict JSON-schema output into Pydantic models | `packages/ai/src/intent/extractIntent.ts` |
| Writes that survive a crash or a retry | Enterprise AI assistant work: transactional PostgreSQL queue with crash recovery | Trip and confirm key saved in one transaction (`pgStore.ts`). No queue is needed here |
| LLM as translator, solver as planner; relaxations when infeasible | Hao et al., NAACL 2025 (exact search instead of their SMT solver, since trips have at most 5 stops) | `packages/domain/src/solver/solve.ts` |
| Plan-then-execute against indirect prompt injection | Beurer-Kellner et al., 2025 | `packages/ai/src/orchestrator/planTrip.ts` |
