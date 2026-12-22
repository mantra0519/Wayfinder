# Architecture

How Wayfinder is put together and why. The model, prompts and tools are covered in
[ai-design.md](ai-design.md), and data protection in [security-privacy.md](security-privacy.md).
Written 2026-12-22 from the code as it stands.

## In one minute

- You type a trip in your own words. A language model turns the words into a typed request (a
  `TripIntent`), and that is all it does.
- Code finds the places, gets travel times from the maps provider, works out the best order, checks
  the deadline, and shows a proposal.
- Nothing is saved or changed until you confirm.
- If the model or the maps service fails, your words are kept and you can carry on by hand.

## System and trust boundaries

```mermaid
flowchart LR
  subgraph device["Your device (untrusted input)"]
    web["Web app<br/>React, MapLibre<br/>live tracking stays here"]
  end
  subgraph server["Our server (trusted)"]
    api["REST API, Express 5<br/>auth, rate limit, Zod"]
    orch["Orchestrator<br/>fixed plan, tool allow-lists"]
    solver["Solver<br/>pure code"]
    store["TripStore"]
  end
  subgraph db["PostgreSQL"]
    pg[("Row-level security<br/>per user")]
  end
  subgraph outside["Outside services (untrusted output)"]
    groq["Groq<br/>gpt-oss-20b"]
    maps["Google Maps<br/>or simulated places"]
    tiles["OpenFreeMap<br/>map tiles"]
  end
  web -->|"text, start position, token"| api
  api --> orch
  orch -->|"request text, local time"| groq
  groq -->|"JSON, checked by Zod"| orch
  orch -->|"searches, points"| maps
  maps -->|"places, times, checked by Zod"| orch
  orch --> solver
  api --> store
  store -->|"least-privilege login"| pg
  web -->|"visible map area, simulated data only"| tiles
```

Everything that crosses a boundary is checked by a Zod schema on the way in: user requests, the
model's reply, and Google's responses. Provider keys exist only on the server.

## What happens to one request

```mermaid
sequenceDiagram
  actor U as User
  participant A as API
  participant M as Model
  participant T as Maps tools
  participant S as Solver
  participant D as Database
  U->>A: "Take me to the mall, gas first"
  A->>M: request text and local time (10 s in total)
  M-->>A: TripIntent JSON
  A->>T: find the destination
  T-->>A: two malls match
  A-->>U: Which mall?
  U->>A: this one (no second model call)
  A->>T: destination, stops, travel times, disruptions
  A->>S: times, deadline, rules
  S-->>A: best order, or the smallest changes that would work
  A->>T: route line
  A->>D: proposal, pending for 30 minutes
  A-->>U: proposal
  U->>A: confirm, with an Idempotency-Key
  A->>D: trip and key, in one transaction
  A-->>U: saved trip
```

Every planning request ends in one of four outcomes, and the web app has a screen for each:

| Outcome | Meaning |
|---|---|
| `proposal` | A plan that meets every required rule, waiting for a yes |
| `clarify` | A question, with the places found as options when there are any |
| `conflict` | No plan fits. Says why, and lists the smallest changes that would work |
| `fallback` | The model or maps service failed. The user's words are kept |

## Packages

Dependencies point inwards, so the planning rules can be tested with no network, database or model.

```mermaid
flowchart TD
  web["apps/web"] --> contracts
  web --> domain
  api["apps/api"] --> ai
  api --> db
  api --> maps
  ai["packages/ai"] --> maps
  ai --> domain
  maps["packages/maps"] --> domain
  maps --> resilience["packages/resilience"]
  ai --> resilience
  db["packages/db"] --> contracts
  domain["packages/domain"] --> contracts["packages/contracts"]
```

This shows the main dependencies. `packages/observability` (request context and redaction) is also
used by the API and the AI package.

| Package | Its one job |
|---|---|
| `contracts` | The shapes everything agrees on. One set of Zod schemas for the API, the web app and the model's output |
| `domain` | Pure logic: solver, arrival range, disruption delays, off-route detection |
| `maps` | The `MapsProvider` port, with a Google adapter and a simulated one |
| `ai` | The `ModelClient` port, budget guard, prompts, tool registry, orchestrator |
| `db` | Migrations and the `TripStore` port, with PostgreSQL and in-memory versions |
| `resilience` | Timeout, bounded retry, circuit breaker |
| `api` | HTTP, sign-in, rate limits. `compose.ts` is the only file that chooses real adapters |

Because Google, the simulated places, Groq and the fake model sit behind ports, tests and evals run
the same planner as the live app without calling a paid service.

## Data model

| Table | Holds |
|---|---|
| `app_user`, `user_session` | A display name, and the hash of each sign-in token |
| `trip`, `trip_stop` | Saved trips with a `version` number, and their stops |
| `plan_proposal` | Proposals, with the typed request each one came from |
| `preference` | One row per saved preference |
| `idempotency_key` | Confirm requests already answered |
| `agent_trace`, `eval_event` | Defined in the schema, **not written yet** |

Two rules protect writes:

- **Confirm happens once.** The key and the trip are written in the same transaction. A retry, or two
  clicks at the same moment, gives one trip.
- **No lost updates.** A change to a saved trip applies only if the trip is still at the version the
  change was planned from. Otherwise the API answers 409.

## When something fails

| Failure | What the user gets |
|---|---|
| Model is slow, down, over budget, or gives two bad replies | The manual form, with their words kept. The limit is 10 s in total |
| One maps call fails briefly | One retry, which they don't notice |
| Travel-time comparison fails | A plan in the order they gave, with a note saying so |
| Route line fails | The checked plan, without the line |
| Disruption feed fails | A plan, with a note that disruptions were not checked |
| Maps service is down | A clear message, with the request kept. After 5 failures in a row, calls stop for 30 s |
| Database is down | Health reports 503. Saving is not possible |
| Location is refused | Pick a start on the map, or use the demo start |

The travel-time fallback has been used for real: on 2026-12-22 Google refused the route matrix with a
403 for the project's key, while places and routes worked, and the app still produced a plan.

## Main decisions

| Decision | Gained | Given up | ADR |
|---|---|---|---|
| Model extracts, code plans | Checkable, repeatable plans on a small, cheap model | The model can't invent a new strategy | [0004](adr/0004-model-proposes-code-decides.md), [0009](adr/0009-orchestrator-plan-then-execute.md) |
| Exact search over stop orders | The true best order for the given times | Works only because trips have at most 5 stops | [0008](adr/0008-constraint-solver-exact-search.md) |
| Row-level security, no ORM | A forgotten filter can't leak another user's trips | Every query needs a transaction that sets the user | [0003](adr/0003-database-least-privilege.md) |
| Proposal, then confirm | No surprise changes, and retries are safe | One more click | [0010](adr/0010-api-two-phase-confirm-and-storage.md) |
| Live tracking in the browser | Position history never reaches the server | No tracking once the tab is closed | [0014](adr/0014-web-app-map-and-live-drive.md) |
| No street map with Google data | Follows Google's terms | That mode shows only a route line | [0014](adr/0014-web-app-map-and-live-drive.md) |

## Known limits

- **One API instance.** Rate limits and the daily model budget are kept in memory. Several instances
  would need to share them, for example in Redis.
- **Travel times ignore some rules.** The solver compares times without live traffic and without
  "avoid tolls" or "avoid highways". Those rules apply only to the final route request, so the drawn
  route can take longer than the plan says.
- **Stops are chosen one at a time**, by least detour, before they are ordered. The combination is not
  always the best one.
- **The arrival range uses fixed assumptions**, not learned data.
- **Disruptions are simulated.** There is one made-up closure, labelled as simulated on screen.
- **Tests.** The database tests don't run in CI, and there are no automated browser tests.
