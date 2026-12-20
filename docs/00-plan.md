# Hariat assessment: build plan

Written 2026-12-19, before the build started. Progress is tracked in `requirements-traceability.md`.

## 1. What Hariat is scoring

Brief: an AI navigation app. It reads a free-form trip request, plans a multi-stop journey with
verified places and routes, and adapts as the trip goes on. **AI must never invent coordinates,
places, traffic or travel times.**

| Rubric area | Points | What wins it |
|---|---|---|
| Core product | 20 | A full journey that works: map, geocoding, stops, GPS updates, ETA |
| AI reasoning and orchestration | 20 | Typed intent, schema outputs, tool choice, clarification, bounded retries, deterministic validation |
| Advanced capabilities | 20 | Depth in at least two capabilities from B to J that actually run, not mock-ups |
| Architecture and code quality | 15 | Separation of concerns, API and DB design, docs |
| Reliability, security, privacy | 10 | Fallbacks, injection resistance, secrets, minimal data, safe tools |
| Testing and evaluation | 10 | Edge cases, regression suite, honest numbers |
| Communication | 5 | Being able to defend the trade-offs |

Their own guidance: *a small, reliable implementation with transparent limitations scores higher than a
broad but non-functional demo.* The plan follows that.

## 2. Scope: what we build, and how deep

**Baseline (all of it):** location permission with a denial fallback, NL request to typed intent,
clarifying questions, geocoding and place search through a provider, multi-stop route with map,
distance and ETA, live location with off-route detection and recalculation, trip history with
view and delete, Node + Express + PostgreSQL REST API, AI timeout (10 s) falling back to manual
address entry.

| Capability | Depth | Why it is ours |
|---|---|---|
| **A. Agentic orchestrator** (mandatory) | Full | Same pattern as the Travel Planner rebuild: typed request, narrow tools, a deterministic supervisor, human approval before commit |
| **B. Constraint solving** | Full | "Costs in code, never in the model" (Travel Planner). Hard vs soft constraints, feasibility, explanation |
| **I. Evaluation and observability** | Full | Golden set + recorded replays in CI (Travel Planner), per-request token/cost accounting (enterprise AI assistant work), redacted logs |
| **J. Security and injection resistance** | Full | Row-level security, least-privilege DB roles, fail-fast config, signed requests, no credentials in logs (work stories S3, credential-leak fix); injection guard (Travel Planner) |
| **H. RAG over local notes** | Full if Day 4 allows, else prototype | Hybrid retrieval (full-text + vector, rank fusion), cite or abstain: the core of the retrieval work |
| **D. Preference memory** | Working, small | Explicit preferences only, inspect/edit/delete, session vs long-term split |
| **F. Disruption** | Working, simulated | Simulated closure labelled SIMULATED, reroute proposal with impact and source |
| **E. ETA range** | Prototype | Provider ETA + simple uncertainty band from a reproducible simulated dataset, clearly labelled |
| **C. Voice** | Design note, optional push-to-talk prototype | Browser speech in/out, confirm before changes, never while moving |
| **G. Image understanding** | Design note only | |

**Acceptance scenarios to demo (target 6 of 7, minimum 2):** ambiguous request, constraint
conflict, mid-trip change, untrusted place content, provider/model outage, personalization control,
plus disruption if F is ready.

## 3. Architecture

### Principles we will be able to defend on the call

1. **The model proposes, code decides.** The LLM only produces a typed `TripIntent` and proposes
   tool calls. Deterministic services validate every argument, run the tools, do all arithmetic and
   own every write.
2. **Ports and adapters.** The domain knows interfaces (`MapsProvider`, `ModelClient`,
   `Clock`, `TripRepository`), never vendors. Google, OpenStreetMap, a recorded fixture provider and
   a fake model are interchangeable adapters wired in one composition root.
3. **Validate at every boundary.** One set of Zod schemas in a shared `contracts` package is used by
   the API, the web app and the model's structured output.
4. **Two-phase change.** Material changes become a `PlanProposal` first; only an explicit user
   confirmation commits it (Idempotency-Key + version check). This is the human-approval step from
   my Travel Planner and the idempotency semantics from my HarborShield project.
5. **Untrusted by default.** User text, place descriptions, retrieved notes and API responses are
   data. They never become instructions, URLs or SQL.
6. **Fail fast at startup, degrade gracefully at runtime.** Bad config stops the process; a slow
   model or a failed provider gives a clear fallback and keeps what the user typed.
7. **Measure before claiming.** Every quality claim in the README comes from the eval runner's
   output.

### What makes this stand out (from the research on similar work)

- **LLM as translator, solver as planner.** The model turns the request into typed constraints and
  a solver does the planning (Hao et al., NAACL 2025). When the constraints cannot all be met, the
  solver proposes the smallest relaxations ("drop the coffee stop, or arrive 4:42"), instead of only
  saying "impossible".
- **Plan-then-execute as a named security pattern.** The plan is fixed from the user's request;
  tool outputs (place descriptions, notes) can fill in data but can never change which actions run
  (Beurer-Kellner et al., 2025).
- **Benchmark-style metrics.** The eval suite reports constraint pass rates in the style of the
  TravelPlanner benchmark, not just "tests passed".
- **Same split as Google's own agentic navigation SDK:** orchestrator, tool declarations, tool
  executor.
- **Optional:** the same tool registry exposed as an MCP server (as in HarborShield and the Travel
  Planner).

### Request flow (agent turn)

```
user text ─▶ API (auth, rate limit, Zod) ─▶ Orchestrator
                                              │ 1. ModelClient → TripIntent (schema output, 10 s timeout)
                                              │ 2. Clarify?  ── yes ─▶ question back to user
                                              │ 3. Tool loop (allow-list per step, Zod args, ≤2 retries)
                                              │      geocode_place · search_nearby_places
                                              │      compute_route · estimate_stop_duration
                                              │ 4. Constraint solver (pure code) → feasible plan + explanation
                                              │ 5. PlanProposal saved (pending)
user confirms ─▶ API (Idempotency-Key) ─▶ save_trip (only tool that writes)
```

### Repository layout (npm workspaces, TypeScript)

Modelled on the layered .NET service layout I use at work: a contracts package with no dependencies, a core with
no I/O, infrastructure behind interfaces, a typed client, separate migrations, and three test levels.

```
apps/
  api/            Express 5: composition root, routes, middleware (auth, rate limit, idempotency, errors)
  web/            React + Vite + MapLibre: chat panel, map, trip view, history, preferences
packages/
  contracts/      Zod schemas + inferred types shared by api, web and the model (no deps)
  domain/         Pure logic: constraint solver, ETA band, off-route check, plan validation (no I/O)
  ai/             ModelClient adapters, prompt registry (versioned), tool registry, orchestrator, guard
  maps/           MapsProvider port + adapters: google, osm, fixture (recorded St. John's data)
  db/             SQL migrations, roles and RLS policies, repositories (no ORM)
  observability/  request context (AsyncLocalStorage), redacting logger, trace + cost events
evals/            golden cases, recorded model replays, runner, results table
docs/             plan, architecture, AI design, security/privacy, ADRs, references, test results
```

### Database (PostgreSQL)

`users`, `sessions`, `trips`, `trip_versions`, `stops`, `plan_proposals`, `preferences`,
`idempotency_keys`, `agent_traces` / `eval_events`, `knowledge_docs` + `knowledge_chunks` (for H).
Row-level security on everything user-owned; three roles (`migrator`, `app_rw`, `eval_reader`).
No raw GPS trail stored by default; live positions stay in memory, and only stop arrivals are kept.

### Providers

- **Maps:** adapter interface with three implementations: Google (Routes API + Places API New),
  OpenStreetMap (Nominatim + Overpass + OpenRouteService) and a fixture provider replaying recorded
  St. John's responses for tests, evals and an offline demo. Decision needed, see section 7.
- **Model:** one OpenAI-compatible adapter (Groq, OpenAI or local Ollama by config) plus a
  deterministic fake/replay model for tests. Groq cannot combine `json_schema` output with tools in
  one call, so intent extraction and tool calling are separate calls.

## 4. Schedule (calendar days, India time)

| Day | Date | Goal | Done when |
|---|---|---|---|
| 1 | Sat Dec 19 | Repo, workspaces, DB schema + migrations, contracts, maps adapters + fixture, app shell with map and location permission | `npm test` green; map shows your location or the denial fallback |
| 2 | Sun Dec 20 | Intent extraction, clarification, tool registry, geocode/search/route, multi-stop route on map | "Take me to the mall and stop for gas" asks which mall |
| 3 | Mon Dec 21 | Orchestrator loop + retries + failed-tool recovery, constraint solver, proposals + confirm, timeout fallback | Constraint-conflict and outage scenarios pass |
| 4 | Tue Dec 22 | Live tracking + off-route + reroute, preferences, injection defences, eval suite (≥10 cases) in CI, RAG if time | Eval table generated; injection case passes |
| 5 | Wed Dec 23 | Docs (architecture, AI design, security/privacy), README, results, rehearse and record video | Video ≥10 min recorded |
| Buffer | Thu Dec 24 | Fixes, final review, email repo + video link | Sent before the deadline |

## 5. Risks

| Risk | Mitigation |
|---|---|
| Provider quotas or keys | Fixture provider runs the whole demo and every test offline |
| Model latency or quota on a free tier | 10 s timeout + manual entry fallback; fake model in CI |
| Scope creep | Tiers above; anything unfinished becomes a design note, not a broken feature |
| Node/TypeScript less familiar than C#/Python | Same patterns as my .NET work (DI, middleware, typed contracts), strict typing, ADR per decision |

