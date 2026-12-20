# Wayfinder

An AI navigation assistant built for the Hariat Technologies Associate AI Engineer assessment. You
describe a trip in plain language ("Take me to the Avalon Mall, stop for fuel, find a quiet coffee
shop with accessible parking, and arrive before 4:30 pm"), and it plans a multi-stop journey from
verified places and routes, explains its choices, and adapts as the trip goes on.

**The rule the whole design follows: the model proposes, code decides.** The language model turns
text into a typed intent and proposes tool calls. Deterministic code validates every argument, runs
every tool, does every calculation and owns every write. The model never invents a place, a
coordinate, a travel time or a traffic condition.

> Status: in progress (Day 1 of 5). See [docs/requirements-traceability.md](docs/requirements-traceability.md)
> for what is done, with the test that proves each item.

## Repository layout

```
apps/
  api/            Express 5 REST API: composition root, routes, middleware
packages/
  contracts/      Zod schemas shared by the API, the web app and the model's structured output
  domain/         Pure planning logic with no I/O (geometry, off-route detection, solver)
  observability/  Request context, redaction of secrets and location, structured logs
  db/             SQL migrations, database roles and row-level security
  resilience/     Timeouts, bounded retries with backoff, circuit breaker
  maps/           MapsProvider port: Google adapter, synthetic fixture adapter, resilience decorator
docs/             Plan, ADRs, requirements traceability, references
```

Planned next: `packages/ai` (model adapters,
prompt registry, tool registry, orchestrator), `apps/web` (React + MapLibre), `evals/`.

## Running it

Requirements: Node.js 22+, Docker Desktop (for PostgreSQL).

```bash
npm install
cp .env.example .env            # then fill in your own keys; .env is never committed
npm run db:up                   # PostgreSQL 17 with pgvector, in Docker
DATABASE_OWNER_URL=postgres://navigator_owner:owner-dev-only@localhost:5432/navigator npm run db:migrate
npm run dev:api                 # http://localhost:4000/api/v1/health
npm run check                   # typecheck + tests
npm run smoke:google            # one real Places + Routes call with your key from .env
```

On Windows PowerShell, set the variable first: `$env:DATABASE_OWNER_URL="postgres://..."; npm run db:migrate`.

The database integration tests run when `TEST_DATABASE_OWNER_URL` and `TEST_DATABASE_APP_URL` are
set, and are skipped otherwise.

## Documentation

| Document | What it covers |
|---|---|
| [docs/00-plan.md](docs/00-plan.md) | Scope, architecture, schedule, risks |
| [docs/requirements-traceability.md](docs/requirements-traceability.md) | Every requirement in the brief, where it lives, and its status |
| [docs/adr/](docs/adr/) | Architecture decision records |
| [docs/inspiration-map.md](docs/inspiration-map.md) | Which earlier projects each design decision comes from |
| [docs/references.md](docs/references.md) | Every outside source used, and what for |

## AI coding tools

Claude (Anthropic) was used as a pair-programming assistant for design discussion and for drafting
code and tests, which I reviewed, ran and verified. The design decisions, and the reasons for them,
are documented in the ADRs.
