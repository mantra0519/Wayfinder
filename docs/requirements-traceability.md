# Requirements traceability

Every requirement in the Hariat brief, where it is implemented, and how it is verified.
Status: ✅ done and tested · 🟡 in progress · ⬜ not started · 📝 design note only.

## Baseline (section 2)

| Requirement | Where | Status | Evidence |
|---|---|---|---|
| Location permission, current location, graceful denial | `apps/web` | ⬜ | |
| Natural-language destination and waypoints, targeted clarification | `packages/contracts/intent.ts`, `packages/ai` | 🟡 | `TripIntent` schema: `contracts/test/intent.test.ts`; extraction with clarifications, invented-coordinate rejection and one repair: `ai/test/extractIntent.test.ts` (fake model); one live Groq extraction with `npm run smoke:groq` on 2026-12-21 (ADR 0007) |
| Geocoding and place resolution through a provider; never fabricate | `packages/maps` | 🟡 | Google Places adapter with validated responses: `maps/test/googleMapsProvider.test.ts`; strict intent schema: `intent.test.ts` |
| Route, map, distance, ETA, multi-stop | `packages/maps`, `apps/web` | 🟡 | Routes API adapter with legs and decoded geometry, up to 10 stops: `googleMapsProvider.test.ts` (map display not started) |
| Live location, off-route detection, recalculation | `packages/domain/offRoute.ts` | 🟡 | `domain/test/offRoute.test.ts` (3 consecutive fixes, accuracy-aware) |
| Trip history with view and delete | `apps/api`, `packages/db` | 🟡 | Schema: `trip`, `trip_stop` with cascade delete |
| Node.js + Express + PostgreSQL + REST | `apps/api`, `packages/db` | 🟡 | `apps/api/test/app.test.ts` |
| AI timeout (10 s) falls back to manual entry | `apps/api/config.ts`, `packages/ai` | 🟡 | `AI_TIMEOUT_MS` default 10 000: `config.test.ts`; 10 s across all attempts, call aborted, fallback keeps the user's text: `extractIntent.test.ts` (UI side not started) |

## Advanced capabilities (section 3)

| Capability | Planned depth | Where | Status |
|---|---|---|---|
| A. Agentic trip-planning orchestrator (mandatory) | Full | `packages/ai` | 🟡 intent extraction (ADR 0007) and orchestrator (ADR 0009): fixed multi-step plan, tool registry with per-step allow-lists and Zod arguments, one retry, failed-tool recovery, proposal / clarify / conflict / fallback outcomes: `planTrip.test.ts`, `toolRegistry.test.ts`, `handleTurn.test.ts` (fake model, simulated places). Not yet behind an API route |
| B. Constraint solving, multi-objective | Full | `packages/domain/src/solver` | 🟡 solver done (ADR 0008): hard vs soft, deadline and detour from a route matrix, exact search over stop orders, smallest relaxations, explanation by code: `solver.test.ts`, `solverProblem.test.ts`, `solverExplain.test.ts`. Used by the orchestrator (`planTrip.test.ts`) |
| C. Voice agent | Design note | `docs/` | 📝 |
| D. Privacy-aware memory | Small, working | `preference` table, `apps/api` | 🟡 schema only |
| E. Predictive ETA with uncertainty | Prototype, labelled | `packages/domain` | ⬜ |
| F. Disruption intelligence | Simulated, labelled | `packages/maps` | ⬜ |
| G. Multimodal scene understanding | Design note | `docs/` | 📝 |
| H. Retrieval over local knowledge | If time allows | `packages/ai`, pgvector | ⬜ |
| I. Evaluation and observability | Full | `evals/`, `packages/observability` | 🟡 redaction + per-request usage tracking tested; every model call records step, tokens, cost and latency: `ai/test/budget.test.ts` |
| J. Security and prompt-injection resistance | Full | across packages | 🟡 RLS + least privilege tested; user text marked as data and tag escapes blocked: `ai/test/promptRegistry.test.ts`; budget caps against runaway cost: `budget.test.ts` |

## Architecture and engineering controls (section 4)

| Control | Where | Status | Evidence |
|---|---|---|---|
| Orchestration and privileged tools server-side only | `apps/api`, `packages/ai` | 🟡 | By design (ADR 0004, 0009); only read-only tools exist, saving needs confirmation |
| Documented schema: users/sessions, trips, stops, preferences, evaluation events | `packages/db/migrations/0001_schema.sql` | ✅ | `db/test/migrations.test.ts` |
| REST endpoints with examples and validation; auth assumptions documented | `apps/api` | 🟡 | Consistent error body with request ID: `app.test.ts` |
| Model adapter, prompt versions, structured output validation, tool registry, timeout policy | `packages/ai` | 🟡 | `ModelClient` port, Groq/OpenAI-compatible and fake adapters: `openAiCompatibleClient.test.ts`; pinned prompt versions: `promptRegistry.test.ts`, `extractIntent.test.ts`; strict schema from the contract: `strictSchema.test.ts`; timeout: `extractIntent.test.ts`; tool registry with allow-lists and argument schemas: `toolRegistry.test.ts`, `choosePlacesAndTools.test.ts` |
| Provider-specific mapping logic behind an adapter | `packages/maps` | ✅ | `MapsProvider` port; Google, fixture and resilient implementations (ADR 0002, 0006) |
| Idempotent trip mutations | `idempotency_key` table | 🟡 schema only | |
| Bounded retries, graceful degradation, rate limiting, useful errors | `packages/resilience`, `apps/api` | 🟡 | Timeout, bounded retry, circuit breaker: `resilience/test/policies.test.ts`; failed-tool recovery: `maps/test/fixtureAndResilience.test.ts`; error handler: `app.test.ts` |
| Minimal location data, retention, secrets, deletion | `packages/observability`, `packages/db` | 🟡 | Coordinates coarsened in logs: `redact.test.ts`; fail-fast secrets: `config.test.ts` |
| Least-privilege database access | `0002_roles_and_row_security.sql` | ✅ | `db/test/rowSecurity.integration.test.ts` |
| Unit, integration and end-to-end tests | all | 🟡 | 177 tests (173 unit, 4 database integration) |

## Acceptance scenarios (section 5)

| Scenario | Capability | Status |
|---|---|---|
| Ambiguous request asks, does not guess | A | 🟡 "the mall" returns a question with both malls as options, and the chosen one is planned (`planTrip.test.ts`); not yet behind the API or UI |
| Constraint conflict explained with alternatives | A + B | 🟡 solver side: "No plan meets every requirement" plus options such as "skip Coffee shop" or "arrive by 4:30 PM instead of 4:25 PM" (`solverExplain.test.ts`); from a request: conflict with options, then the chosen option gives a plan that meets the deadline (`planTrip.test.ts`); not yet behind the API or UI |
| Mid-trip change keeps the deadline | A + B | ⬜ |
| Untrusted place content is not followed | J | 🟡 a listing with "Ignore previous instructions" changes no tool call and is never shown (`planTrip.test.ts`); descriptions left out of `PlaceSummary` |
| Provider or model outage keeps the user's input | A + reliability | 🟡 intent step: outage, timeout and budget fallbacks keep the text (`extractIntent.test.ts`); maps outage keeps the intent, failed matrix recovered, transient failure retried (`planTrip.test.ts`) |
| Saved preference influences a trip and can be deleted | D | ⬜ |
| Simulated closure changes ETA with source shown | F + E | ⬜ |

## Deliverables (section 8)

| # | Deliverable | Where | Status |
|---|---|---|---|
| 1 | Repository with setup instructions | `README.md` | 🟡 |
| 2 | Summary of features, scenarios, personal contribution, AI tools | `README.md` + video | ⬜ |
| 3 | Screen recording, at least 10 minutes, face and screen | email | ⬜ |
| 4 | At least 10 test cases with expected, actual, pass/fail | `evals/results.md` | ⬜ |
| 5 | Architecture and AI design note | `docs/architecture.md`, `docs/ai-design.md` | ⬜ |
| 6 | Security and privacy note | `docs/security-privacy.md` | ⬜ |
