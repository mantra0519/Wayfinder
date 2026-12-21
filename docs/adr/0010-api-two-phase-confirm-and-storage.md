# 0010. API: proposals are confirmed once with an Idempotency-Key; one storage port, two stores

**Status:** Accepted, 2026-12-21

## Context

The brief asks for REST endpoints with validation and documented auth assumptions, trip history
with view and delete, idempotent trip mutations, rate limiting, and minimal location data. The
planner (ADR 0009) only proposes; something has to turn a proposal into a saved trip exactly once,
even if the phone retries the request on a bad connection.

## Decision

1. **Two phases.** `POST /plans` and `POST /plans/replan` return a `PlanOutcome`. A `proposal` is
   stored as `pending` for 30 minutes and nothing else is written. Only
   `POST /proposals/:id/confirm` creates a trip, on the user's explicit yes.
2. **Idempotency-Key on confirm**, following the IETF draft (`docs/references.md`):
   - The header is required (8 to 100 characters); missing or malformed gives 400.
   - The same key with the same request replays the first answer (200 and
     `Idempotent-Replayed: true`); the same key with a different request (another title) gives 422.
   - In PostgreSQL the key row is inserted first inside the same transaction as the trip, with
     `on conflict do nothing`. A concurrent duplicate waits on that row, then reads the stored
     answer, so two requests at once still make one trip (tested). If confirming fails (expired,
     already confirmed), the transaction rolls back and the key is not used up.
   - An expired or already-confirmed proposal gives 409 with a message telling the user what to do.
3. **Follow-ups do not call the model.** `replan` takes the intent from the last answer, plus a
   chosen place or conflict option, and plans again in code. That intent comes from the client, so
   it passes the same `TripIntent` contract as the model's output.
4. **Demo auth, stated plainly.** `POST /sessions` creates a user and returns a random 256-bit
   bearer token. Only its SHA-256 hash is stored. It is off in production (`demoSignIn: false`); a
   real deployment would put an OIDC provider in front. A token is resolved through one
   `security definer` function, `app_session_user(hash)`, which returns only a user id. The app role
   keeps no way around row security. As the PostgreSQL docs advise, the function sets
   `search_path = public, pg_temp` and `execute` is revoked from public, in the same migration
   transaction. Every other query runs in `withUser()`: one transaction with `app.user_id` set, so
   row-level security (ADR 0003) limits it to that user's rows.
5. **One storage port, two stores.** `TripStore` has a PostgreSQL implementation and an in-memory
   one (`STORE=memory`, for tests and an offline demo; refused in production). A single contract
   test suite runs against both, the PostgreSQL run as the least-privilege login, so they cannot
   drift apart.
6. **Less location kept:**
   - A stored proposal has no route line, because the line starts at the user's exact position
     and can be recomputed.
   - A saved trip's start is rounded to 3 decimals (about 100 m) and named "Start (approximate)".
   - Delete is a hard delete; the stops and the proposal go with the trip (cascade).
7. **Per-user rate limit on planning** (30 per 10 minutes, `Retry-After` on 429), because planning
   can call a paid model. Sign-in has its own limit. Both are in memory, for one API instance.

## Consequences

- The web app can retry a confirm safely with the same key and never makes a duplicate trip.
- Only one API instance is supported as built: the rate limits and the budget ledger (ADR 0007)
  are in memory. Several instances would share them in PostgreSQL or Redis.
- `base_version` on proposals (editing an existing trip mid-route) is in the schema but not used
  yet; the mid-trip change scenario will need it.
- Proposal times come from planning time; an old proposal expires after 30 minutes rather than
  being saved with stale times.
- The memory store gives the same answers but none of the database's guarantees (row security,
  durability). Health reports which store is in use.
