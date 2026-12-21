# 0009. Orchestrator: plan-then-execute, a tool registry with allow-lists, one model call per turn

**Status:** Accepted, 2026-12-21

## Context

Capability A asks for a typed plan, tools such as `geocode_place`, tool selection, clarification,
bounded retries and deterministic validation, and the demo must show a multi-step plan and a
failed-tool recovery. Place listings come from a provider and can contain text written by
anyone ("Ignore previous instructions..."), so they must never decide what the agent does next
(Beurer-Kellner et al., 2025; Del Rosario et al., 2025). Groq cannot combine structured output with
tool calls in one request (ADR 0007).

## Decision

1. **The model says what, code decides how.** The model makes one call per user message and
   returns a typed `TripIntent` (ADR 0007). The steps are then fixed in code from that intent:
   find the destination, find each stop, get stop times, get a travel-time matrix, solve, draw the
   route. Which tools run, and in which order, follows from the intent's fields, not from any tool
   output. This is plan-then-execute in its strictest form: there is no model in the loop after the
   plan, so a place description has no path to change it.
2. **Every tool call goes through `ToolRegistry`.**
   - Each step has an allow-list: `resolve_places` may call `geocode_place`,
     `search_nearby_places` and `estimate_stop_duration`; `route` may call `compute_route_matrix`
     and `compute_route`. Nothing that writes is a tool here: saving a trip happens only through the
     API after the user confirms (two-phase change, plan section 3).
   - Arguments are parsed by each tool's strict Zod schema before it runs (coordinates in range,
     radius up to 50 km, at most 5 results, matrix within 625 elements, no unknown fields).
     Arguments are built by code today; the check stays so the same registry is safe if a model or
     an MCP client ever proposes calls.
   - Retryable failures (timeout, 429, 5xx) are retried once (2 attempts); others are not.
   - Every call is traced (step, tool, status, attempts, latency), and the trace is returned with
     the outcome for the UI and the evals.
3. **Code decides when to ask.** A place whose name contains every word the user said is a strong
   match. One strong match is chosen; several are offered as options (at most 3); with none, the
   provider's first result is used unless the model already flagged the destination as ambiguous.
   Questions no tool can answer (deadline, which stop) go back before any tool runs.
4. **Stops:** searched around the middle of the trip; places that do not confirm a must attribute
   are dropped (unknown is not a yes); attributes the data cannot check (quiet, fuel type) are
   reported in the notes. For each stop, the candidate that adds the least driving (from the
   matrix) is used, then the solver (ADR 0008) orders the stops.
5. **Recovery, in order of preference:**
   - a transient failure is retried once (registry);
   - nothing found for a stop: search once more with three times the radius, then ask;
   - the matrix fails: keep the user's stop order, time that one route with `compute_route`, and
     still run the solver on it, so the deadline is still checked; the note says orders were not
     compared;
   - the final route drawing fails: return the checked plan with `route: null` and a note;
   - the destination search fails: return `fallback` with reason `maps_unavailable`, keeping the
     intent so nothing the user said is lost.
6. **One outcome type** in `packages/contracts` (`PlanOutcome`): `proposal` (pending, never saved),
   `clarify` (with place options), `conflict` (explanation plus options), or `fallback`. A chosen
   conflict option is applied to the intent in code (`applyChoice`) and planned again, without a
   model call.

## Consequences

- One model call per turn keeps latency and cost low (about 0.8 s and $0.00025 for the live
  extraction in ADR 0007), and the plan is reproducible from the intent in tests.
- The cost: the model cannot invent a new strategy mid-trip (for example "try the other side of
  town"). For this product the strategies are few and known, so code covers them; a future
  model-proposed plan would go through the same registry and allow-lists.
- Choosing each stop's candidate on its own (least detour) and then ordering is not a joint
  optimum when stops interact. With at most 3 candidates per stop a joint search would be cheap;
  it is left for later and named here.
- Proposal times come from the matrix; the drawn route may use traffic and differ slightly.
- Tested with the fake model and the simulated St. John's fixture only (`planTrip.test.ts`,
  `handleTurn.test.ts`): ambiguity, multi-step plan, attribute filtering, injection text in a
  listing, deadline conflict and the replanned option, matrix failure recovery, transient retry,
  maps outage, wider search. Not yet run against the live Google provider end to end.
