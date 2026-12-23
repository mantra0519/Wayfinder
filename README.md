# Wayfinder

An AI navigation assistant built for the Hariat Technologies Associate AI Engineer assessment. You
describe a trip in plain language ("Take me to the Avalon Mall, stop for fuel, find a quiet coffee
shop with accessible parking, and arrive before 4:30 pm"), and it plans a multi-stop journey from
verified places and routes, explains its choices, and adapts as the trip goes on.

**The rule the whole design follows: the model proposes, code decides.** The language model turns
text into a typed intent. Deterministic code decides which tools run, validates every argument, does
every calculation and owns every write. The model never invents a place, a coordinate, a travel time
or a traffic condition.

> Status: API, web app, evaluation and design notes are complete. Voice, photos and local knowledge
> search are not built. [docs/requirements-traceability.md](docs/requirements-traceability.md) lists
> every requirement, with the test that covers it.

## What it does

| Feature | Acceptance scenario it covers |
|---|---|
| Trip requests in plain words, with a question when something is unclear | Ambiguous request |
| Multi-stop plans checked against deadlines, detour limits and stop order, with options when nothing fits | Constraint conflict |
| Live or simulated drive, wrong-turn detection, adding or skipping a stop on the way | Mid-trip change |
| Fixed plan, tool allow-lists, and place text that never reaches the model | Untrusted place content |
| Manual form and kept input when the model or the maps service fails | Provider or model outage |
| Saved preferences you can see, change and delete | Personalization control |
| One simulated road closure and an arrival range, with the source shown | Disruption and uncertainty |

It also keeps a trip history, and lets you delete a trip or your whole account.

## Repository layout

```
apps/
  api/            Express 5 REST API: composition root, routes, auth, rate limits, idempotent confirm
  web/            React, Vite and MapLibre: planning, map, arrival gauge, live drive, trips, preferences
packages/
  contracts/      Zod schemas shared by the API, the web app and the model's structured output
  domain/         Pure planning logic with no I/O (geometry, off-route detection, solver)
  observability/  Request context, redaction of secrets and location, structured logs
  db/             SQL migrations, roles, row-level security, TripStore (PostgreSQL and in-memory)
  resilience/     Timeouts, bounded retries with backoff, circuit breaker
  maps/           MapsProvider port: Google adapter, synthetic fixture adapter, resilience decorator
  ai/             Model port and adapters, budget guard, versioned prompts, intent extraction,
                  tool registry and the plan-then-execute orchestrator
evals/            Golden set: recorded model replies, scripted failure cases, results table
docs/             Plan, ADRs, requirements traceability, references
```

## Running it

Requirements: Node.js 22+, Docker Desktop (for PostgreSQL).

```bash
npm install
cp .env.example .env            # then fill in your own keys; .env is never committed
npm run db:up                   # PostgreSQL 17 with pgvector, in Docker
DATABASE_OWNER_URL=postgres://navigator_owner:owner-dev-only@localhost:5432/navigator npm run db:migrate
npm run dev:api                 # http://localhost:4000/api/v1/health
npm run dev:web                 # http://localhost:5173 (needs the API running)
npm run check                   # typecheck + tests
npm run smoke:google            # one real call each: Places, Routes, travel-time matrix
npm run smoke:groq              # one real intent extraction with your Groq key (1 to 2 model calls)
npm run evals                   # offline eval suite: writes evals/results.md (no API calls)
npm run evals:record            # record real Groq replies for the eval cases (at most 20 calls)
```

The web app shows simulated places on an OpenStreetMap map. With `MAPS_PROVIDER=google` it draws the
route with no street map underneath, because Google's terms do not allow its results on another
company's map (ADR 0014). "Demo start" and the simulated drive show the whole flow from anywhere.

In VS Code, after the install, `.env` and migrate steps: open Run and Debug, choose **Wayfinder** and
press F5. It starts the database, the API and the web app with the simulated demo settings (it needs a
Groq key in `.env`), and opens the browser. **Wayfinder (AI off)** does the same without the model.

To run the API with no database at all: `STORE=memory`. The defaults are the simulated St.
John's places (`MAPS_PROVIDER=fixture`) and the fake model (`MODEL_PROVIDER=fake`), which answers
every request with the manual-entry fallback; set `MODEL_PROVIDER=groq` for real requests.

On Windows PowerShell, set the variable first: `$env:DATABASE_OWNER_URL="postgres://..."; npm run db:migrate`.

The database integration tests run when `TEST_DATABASE_OWNER_URL` and `TEST_DATABASE_APP_URL` are
set, and are skipped otherwise.

## Evaluation

The golden set has 22 cases, all run against the simulated St. John's places and a fixed clock
(ADR 0011). 14 *recorded* cases replay real `openai/gpt-oss-20b` replies recorded once from Groq,
for each prompt version; 3 of them are *held out* (written before prompt v2 and not used to write
it). 8 *scripted* cases fix the model reply to test what code does with it (outages, repairs,
hostile place data, a saved preference, a simulated closure). Checks are code, not a judge model. Full table, expected and actual per check:
[evals/results.md](evals/results.md). CI regenerates it and fails if it changed unreviewed.

| Prompt | Recorded cases (macro) | Held out | Checks in recorded cases (micro) | Scripted cases | Calls, cost, mean latency |
|---|---|---|---|---|---|
| `intent.extract@1` | 8/14 | 1/3 | 41/55 | 8/8 | 14, $0.0032, 729 ms |
| `intent.extract@2` (used by the API) | 12/14 | 3/3 | 49/55 | 8/8 | 14, $0.0039, 655 ms |

Still failing with v2, kept visible on purpose: "somewhere with accessible parking" next to a fuel
stop still becomes a separate parking stop, with the deadline marked required; and "by 6" is still
guessed instead of asked. The set is small, so the gain is a signal, not proof.

## API

All under `/api/v1`. Request bodies are checked by the Zod schemas in
`packages/contracts/src/api.ts`. Errors share one shape:
`{ "error": { "code", "message", "requestId", "details?" } }`.

| Method and path | What it does | Auth |
|---|---|---|
| `GET /health` | Database check and which providers and store are in use | none |
| `POST /sessions` | Demo sign-in: `{ "displayName" }` gives a bearer token (off in production) | none |
| `POST /plans` | `{ "text", "origin", "timeZone" }`: one model call, then planning in code | bearer |
| `POST /plans/replan` | `{ "intent", "origin", "timeZone", "destinationPlaceId?", "option?" }` (`option` is one change or up to three together): answer a question or pick a conflict option, no model call | bearer |
| `GET /proposals/:id` | A stored proposal (pending for 30 minutes) | bearer |
| `POST /proposals/:id/confirm` | Save the trip. Needs an `Idempotency-Key` header; a retry gets the same trip | bearer |
| `GET /trips`, `GET /trips/:id`, `DELETE /trips/:id` | Trip history: list, view, delete for good | bearer |
| `POST /trips/:id/replan` | Change a saved trip on the way: `{ "baseVersion", "origin", "timeZone", "visitedStops", "change" }` (add a stop, drop one, or plan again from here). Keeps the deadline; confirming updates the trip only if it is still at `baseVersion` (else 409) | bearer |
| `GET /preferences`, `PUT /preferences/:key`, `DELETE /preferences/:key`, `DELETE /preferences` | Saved preferences (avoid tolls or highways, a detour cap, accessibility needs): view, set, delete one, delete all | bearer |
| `DELETE /me` | Delete the signed-in user and everything they own, for good | bearer |

Every planning answer is a `PlanOutcome` with a `kind`: `proposal`, `clarify` (with place
options), `conflict` (explanation plus options), or `fallback` (the user's text is kept for manual
entry). It also carries the tool trace and the request's model usage. A proposal also lists the
reported disruptions it counted (each with its source) and a rough arrival range (`arrivalRange`,
from fixed assumptions, ADR 0013). `DISRUPTION_FEED=simulated` turns on one made-up closure near
Harbourview Mall (test) for the demo.

```bash
TOKEN=$(curl -s -X POST localhost:4000/api/v1/sessions -H 'content-type: application/json' \
  -d '{"displayName":"Demo"}' | sed -E 's/.*"token":"([^"]+)".*/\1/')
curl -s -X POST localhost:4000/api/v1/plans -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"text":"Take me to the mall, gas first","origin":{"lat":47.565,"lng":-52.71},"timeZone":"America/St_Johns"}'
curl -s -X POST localhost:4000/api/v1/proposals/<proposalId>/confirm -H "authorization: Bearer $TOKEN" \
  -H 'Idempotency-Key: confirm-0001' -H 'content-type: application/json' -d '{}'
```

Auth is a demo assumption: a random token per sign-in, stored only as a hash, with every query run
under PostgreSQL row-level security for that user. A real deployment would use an OIDC provider
(ADR 0010).

## Documentation

| Document | What it covers |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Diagrams, request flow, packages, data model, failure handling, limits |
| [docs/ai-design.md](docs/ai-design.md) | What the model does, prompt, schemas, tools, settings, results, weaknesses |
| [docs/security-privacy.md](docs/security-privacy.md) | Data collected, who sees it, deletion, injection controls, what is missing |
| [docs/00-plan.md](docs/00-plan.md) | The plan written before the build: scope, architecture, schedule, risks |
| [docs/requirements-traceability.md](docs/requirements-traceability.md) | Every requirement in the brief, where it lives, and its status |
| [docs/adr/](docs/adr/) | Architecture decision records |
| [docs/inspiration-map.md](docs/inspiration-map.md) | Which earlier projects each design decision comes from |
| [docs/references.md](docs/references.md) | Every outside source used, and what for |
| [evals/results.md](evals/results.md) | Eval results: expected, actual, pass or fail for every case |

## My Contributions & Engineering Decisions

Coming from a C#/.NET and Python background with limited TypeScript experience, I applied my existing engineering knowledge while adapting to a new technology stack.

- **Architecture:** Translated familiar .NET design principles into a modular TypeScript architecture with shared contracts, dependency injection and provider abstractions.
- **AI Design:** Applied my previous agentic AI experience to separate LLM reasoning from deterministic planning, validation and tool execution.
- **Reliability & Security:** Incorporated circuit breakers, bounded retries, row-level security and idempotency patterns from my professional experience.
- **Technical Problem-Solving:** Chose algorithms based on problem complexity, resolved provider-specific challenges and designed graceful fallback mechanisms.
- **Testing & Evaluation:** Documented 15 architectural decisions and improved recorded model case pass rates from 57% to 86% through evaluation-driven prompt refinement.

## AI coding tools

Claude (Anthropic) was used as a pair-programming assistant on this project. I reviewed, ran and
verified the code. The design decisions, and the reasons for them, are in the ADRs.
