# Requirements traceability

Every requirement in the Hariat brief, where it is implemented, and how it is verified.
Status: ✅ done and tested · 🟡 in progress · ⬜ not started · 📝 design note only.

## Baseline (section 2)

| Requirement | Where | Status | Evidence |
|---|---|---|---|
| Location permission, current location, graceful denial | `apps/web/src/lib/origin.ts` | ✅ | Asked on a button press; refusal gives a message, a pick-on-map start and a demo start. Checked by hand with a forced refusal, not with a real GPS fix (ADR 0014) |
| Natural-language destination and waypoints, targeted clarification | `packages/contracts/src/intent.ts`, `packages/ai` | ✅ | `TripIntent` schema: `contracts/test/intent.test.ts`; extraction with clarifications, invented-coordinate rejection and one repair: `ai/test/extractIntent.test.ts` (fake model); one live Groq extraction with `npm run smoke:groq` on 2026-12-21 (ADR 0007) |
| Geocoding and place resolution through a provider; never fabricate | `packages/maps` | ✅ | Google Places adapter with validated responses: `maps/test/googleMapsProvider.test.ts`; strict intent schema: `intent.test.ts` |
| Route, map, distance, ETA, multi-stop | `packages/maps`, `apps/web` | ✅ | Routes API adapter: `googleMapsProvider.test.ts`; map, stops, arrival gauge: `web/test/lib.test.ts` and checked in a browser, simulated and Google data. No street map under Google data (ADR 0014) |
| Live location, off-route detection, recalculation | `packages/domain/src/offRoute.ts`, `apps/web/src/lib/drive.ts` | ✅ | `domain/test/offRoute.test.ts`, `web/test/lib.test.ts`; in a browser, a simulated wrong turn led to a proposed new route. Not tried on a real drive |
| Trip history with view and delete | `apps/api`, `packages/db` | ✅ | `GET /trips`, `GET /trips/:id`, `DELETE /trips/:id` (hard delete, cascade): `api/test/trips.test.ts`; same store behaviour in memory and PostgreSQL: `db/test/storeContract.ts`. List, drive again and delete with a second confirmation in `apps/web` |
| Node.js + Express + PostgreSQL + REST | `apps/api`, `packages/db` | ✅ | Express 5 routes over a `TripStore` port; PostgreSQL store tested against a real database as the least-privilege login: `db/test/pgStore.integration.test.ts`; API flow: `api/test/trips.test.ts` |
| AI timeout (10 s) falls back to manual entry | `apps/api/src/config.ts`, `packages/ai` | ✅ | `AI_TIMEOUT_MS` default 10 000: `config.test.ts`; 10 s across all attempts, call aborted, fallback keeps the user's text: `extractIntent.test.ts` and the web app opens the form with the user's words |

## Advanced capabilities (section 3)

| Capability | Planned depth | Where | Status |
|---|---|---|---|
| A. Agentic trip-planning orchestrator (mandatory) | Full | `packages/ai` | ✅ intent extraction (ADR 0007) and orchestrator (ADR 0009): fixed multi-step plan, tool registry with per-step allow-lists and Zod arguments, one retry, failed-tool recovery, proposal / clarify / conflict / fallback outcomes: `planTrip.test.ts`, `toolRegistry.test.ts`, `handleTurn.test.ts` (fake model, simulated places). Served by `POST /plans` and used by the web app |
| B. Constraint solving, multi-objective | Full | `packages/domain/src/solver` | ✅ solver done (ADR 0008): hard vs soft, deadline and detour from a route matrix, exact search over stop orders, smallest relaxations, explanation by code: `solver.test.ts`, `solverProblem.test.ts`, `solverExplain.test.ts`. Used by the orchestrator (`planTrip.test.ts`) |
| C. Voice agent | Design note | `docs/ai-design.md` | 📝 |
| D. Privacy-aware memory | Small, working | `preference` table, `apps/api` | ✅ explicit preferences only (avoid tolls or highways, detour cap, accessibility), view, set, delete one or all; applied in code, the user's words win, never copied into a trip; no stored home location (ADR 0012): `ai/test/preferences.test.ts`, `api/test/preferences.test.ts`, store contract tests |
| E. Predictive ETA with uncertainty | Prototype, labelled | `packages/domain` | ✅ prototype, as planned: arrival range from fixed, documented assumptions (`method: fixed_assumptions`), deadline risk noted; not learned from data (ADR 0013): `domain/test/disruption.test.ts` |
| F. Disruption intelligence | Simulated, labelled | `packages/maps` | ✅ simulated feed behind a `DisruptionFeed` port and the `get_disruptions` tool; delays counted before solving; source shown on every report; feed failure degrades with a note (ADR 0013): `ai/test/disruptions.test.ts` |
| G. Multimodal scene understanding | Design note | `docs/ai-design.md` | 📝 |
| H. Retrieval over local knowledge | If time allows | `packages/ai`, pgvector | ⬜ not built |
| I. Evaluation and observability | Full | `evals/`, `packages/observability` | ✅ golden set of 22 cases (14 recorded Groq replies per prompt version, 3 of them held out; 8 scripted), prompt v1 vs v2 compared (v2 12/14, used by the API), checks in code, macro and micro pass rates, results table regenerated and gated in CI (ADR 0011): `evals/test/suite.test.ts`, `evals/test/replay.test.ts`; redaction and per-call usage (step, tokens, cost, latency): `ai/test/budget.test.ts` |
| J. Security and prompt-injection resistance | Full | across packages | ✅ RLS + least privilege tested; user text marked as data and tag escapes blocked: `ai/test/promptRegistry.test.ts`; budget caps against runaway cost: `budget.test.ts`; eval cases `injection-in-request` (real model, system prompt not shown) and `injection-in-place-data` (place description text never shown, only allow-listed tools ran) |

## Architecture and engineering controls (section 4)

| Control | Where | Status | Evidence |
|---|---|---|---|
| Orchestration and privileged tools server-side only | `apps/api`, `packages/ai` | ✅ | By design (ADR 0004, 0009); only read-only tools exist, saving needs confirmation |
| Documented schema: users/sessions, trips, stops, preferences, evaluation events | `packages/db/migrations/0001_schema.sql` | ✅ | `db/test/migrations.test.ts` |
| REST endpoints with examples and validation; auth assumptions documented | `apps/api`, `README.md` | ✅ | Endpoints, Zod request contracts (`contracts/src/api.ts`), 400 / 401 / 404 / 409 / 422 / 429 cases: `trips.test.ts`; demo bearer-token auth documented (ADR 0010). Endpoint table and curl examples in the README |
| Model adapter, prompt versions, structured output validation, tool registry, timeout policy | `packages/ai` | ✅ | `ModelClient` port, Groq/OpenAI-compatible and fake adapters: `openAiCompatibleClient.test.ts`; pinned prompt versions: `promptRegistry.test.ts`, `extractIntent.test.ts`; strict schema from the contract: `strictSchema.test.ts`; timeout: `extractIntent.test.ts`; tool registry with allow-lists and argument schemas: `toolRegistry.test.ts`, `choosePlacesAndTools.test.ts` |
| Provider-specific mapping logic behind an adapter | `packages/maps` | ✅ | `MapsProvider` port; Google, fixture and resilient implementations (ADR 0002, 0006) |
| Idempotent trip mutations | `routes/proposals.ts`, `pgStore.ts` | ✅ | Replay, key reused for a different request, two confirms at once make one trip, failed confirm frees the key: `storeContract.ts` (memory and PostgreSQL), `trips.test.ts` (ADR 0010) |
| Bounded retries, graceful degradation, rate limiting, useful errors | `packages/resilience`, `apps/api` | ✅ | Timeout, bounded retry, circuit breaker: `resilience/test/policies.test.ts`; failed-tool recovery: `maps/test/fixtureAndResilience.test.ts`; error handler: `app.test.ts`; per-user planning rate limit with Retry-After: `trips.test.ts` |
| Minimal location data, retention, secrets, deletion | `packages/observability`, `packages/db` | ✅ | Coordinates coarsened in logs: `redact.test.ts`; fail-fast secrets: `config.test.ts`; saved trip start rounded to about 100 m, stored proposals keep no route line, hard delete: `storeContract.ts`; only a rounded start is stored, expired rows are removed hourly, `DELETE /me` removes a user and all they own (ADR 0015): `storeContract.ts`, `account.test.ts` |
| Least-privilege database access | `0002_roles_and_row_security.sql`, `0003_session_lookup.sql` | ✅ | `db/test/rowSecurity.integration.test.ts`; every store query runs in `withUser()` under row security, token lookup through one narrow `security definer` function: `pgStore.integration.test.ts` |
| Unit, integration and end-to-end tests | all | 🟡 | 292 tests (270 unit, API, web logic and eval, 22 database integration, run against Docker PostgreSQL on 2026-12-23); CI runs typecheck and tests on every push (`.github/workflows/ci.yml`), without the database tests. No automated browser tests: the web flows were checked by hand |

## Acceptance scenarios (section 5)

| Scenario | Capability | Status |
|---|---|---|
| Ambiguous request asks, does not guess | A | ✅ "the mall" returns a question with both malls as options, and the chosen one is planned (`planTrip.test.ts`); through the API: question, then `replan` with the chosen mall, no second model call (`trips.test.ts`). In the web app the options are buttons |
| Constraint conflict explained with alternatives | A + B | ✅ solver side: "No plan meets every requirement" plus options such as "skip Coffee shop" or "arrive by 4:30 PM instead of 4:25 PM" (`solverExplain.test.ts`); from a request: conflict with options, then the chosen option gives a plan that meets the deadline (`planTrip.test.ts`, and through the API in `trips.test.ts`). In the web app each option is a button with its new arrival time; options with several changes: `webContract.test.ts` |
| Mid-trip change keeps the deadline | A + B | ✅ add or drop a stop or replan from the current position, deadline kept, conflict with options if it no longer fits, version check on confirm (409 for a stale change) (ADR 0012): `api/test/tripChange.test.ts`, store contract tests; in the web app |
| Untrusted place content is not followed | J | ✅ a listing with "Ignore previous instructions" changes no tool call and is never shown (`planTrip.test.ts`); descriptions left out of `PlaceSummary` |
| Provider or model outage keeps the user's input | A + reliability | ✅ intent step: outage, timeout and budget fallbacks keep the text (`extractIntent.test.ts`); maps outage keeps the intent, failed matrix recovered, transient failure retried (`planTrip.test.ts`) |
| Saved preference influences a trip and can be deleted | D | ✅ an accessibility preference changes the chosen stop and the plan says so; deleted, the next plan is back to before: `api/test/preferences.test.ts`, eval `saved-preference`; in the web app |
| Simulated closure changes ETA with source shown | F + E | ✅ the closure adds 12 min, is named with "simulated report" and its time, and turns a tight deadline into a conflict with options: `ai/test/disruptions.test.ts`, eval `simulated-closure`; in the web app |

## Deliverables (section 8)

| # | Deliverable | Where | Status |
|---|---|---|---|
| 1 | Repository with setup instructions | `README.md` | ✅ |
| 2 | Summary of features, scenarios, personal contribution, AI tools | `README.md` + video | 🟡 features, scenarios and AI tools in the README; personal contribution to add |
| 3 | Screen recording, at least 10 minutes, face and screen | email | ⬜ |
| 4 | At least 10 test cases with expected, actual, pass/fail | `evals/results.md` | ✅ 22 cases, every check with expected, actual and result |
| 5 | Architecture and AI design note | `docs/architecture.md`, `docs/ai-design.md` | ✅ |
| 6 | Security and privacy note | `docs/security-privacy.md` | ✅ |
