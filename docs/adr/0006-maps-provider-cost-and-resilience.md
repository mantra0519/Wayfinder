# 0006. Maps provider: cheapest fields by default, resilience as a decorator

**Status:** Accepted, 2026-12-19

## Context

Google bills Places (New) by the most expensive field in the field mask and Routes by the features a
request uses (checked 2026-12-19, see `docs/references.md`):

- Text Search: `places.accessibilityOptions` and `places.location` are Pro; `places.currentOpeningHours`
  is Enterprise; `places.editorialSummary` is Enterprise + Atmosphere.
- Routes: up to 10 intermediate stops with basic features is Essentials; `TRAFFIC_AWARE` is Pro.
- Route matrix: at most 625 elements (origins × destinations).

Free monthly caps are per SKU, so each step up the tiers has a smaller free allowance.

Providers also fail: slow responses, 429 rate limits, 5xx outages, or a response in an unexpected
shape.

## Decision

1. **Field masks are fixed per detail level** in the adapter. The default (`standard`) asks only for
   id, name, address, location, types and accessibility, which is the Pro tier we need for the
   accessible-parking constraint. Opening hours are an explicit opt-in. Editorial summaries are never
   requested.
2. **Routes are traffic-unaware by default** (Essentials); traffic-aware is opt-in per request, with
   a departure time. The route matrix used by the solver is always traffic-unaware.
3. **Limits are enforced before the call:** more than 10 stops or more than 625 matrix elements is
   refused locally, so a bug cannot produce an expensive request.
4. **Every response is parsed with a Zod schema.** A response in an unexpected shape is a provider
   error (`invalid_response`), never data. External API output is untrusted input.
5. **Resilience is a decorator** (`ResilientMapsProvider`) that wraps any provider with a 5 s
   timeout, 2 attempts with jittered exponential backoff (honouring `Retry-After`), and a circuit
   breaker that stops calling after 5 consecutive outages for 30 s. Only timeouts, 429 and 5xx are
   retried; a bad request or a rejected key is not.
6. **The fixture provider** serves synthetic places (fictional names, marked `simulated`) and
   computes legs as straight-line distance × 1.35 at 40 km/h. It is for tests, offline demos and
   failure injection, and every result it returns is labelled `simulated`.

## Consequences

- The adapter, the decorator and the fixture all implement the same `MapsProvider` port, so the
  orchestrator cannot tell them apart and tests exercise the real retry and timeout code.
- Failed attempts are reported through a callback, which feeds the agent trace (failed-tool recovery
  is visible in the demo).
- Traffic-aware ETAs cost more and are used only where the user sees an ETA, not inside the solver.
