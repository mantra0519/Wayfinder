# 0008. Constraint solver: exact search in plain code, relaxations instead of "impossible"

**Status:** Accepted, 2026-12-21

## Context

Capability B asks for hard and soft constraints, a feasibility check, an explanation, and help when
the constraints cannot all be met. ADR 0004 says the model never does arithmetic, so the plan
itself (stop order, arrival times, detour) has to come from code, using durations from the maps
provider's route matrix.

Hao et al. (NAACL 2025, `docs/references.md`) let the model translate the request and hand the
constraints to an SMT solver (Z3), which also explains why a request is unsatisfiable and proposes
changes. Their trips are large; ours are small: `TripIntent` allows at most 5 stops.

## Decision

1. **Exact enumeration, no solver library.** Every allowed subset of stops is tried in every order
   (at most 6 stops, so under 2,000 orders, well under a millisecond each). The chosen plan is the
   true best for the matrix, there is nothing to tune, and the code is small enough to read on the
   call. An SMT solver or a heuristic would only pay off with many more stops.
2. **Hard and soft come straight from the intent's `must` / `prefer`.**
   - must: a plan that breaks it is not a plan. Requested stops are must by default.
   - prefer: allowed to break, at a cost in "seconds of equivalent driving" (`DEFAULT_SOFT_WEIGHTS`:
     skipped stop 30 min, each late second counts 4 times, changed order 5 min, each second over a
     detour cap counts twice). The plan with the lowest drive + visit + penalty wins; ties go to
     fewer skipped stops, then to the user's own order, so the result is deterministic.
   - A leg with no route is always hard.
3. **Detour is driving only.** Detour = drive time of the plan minus the direct origin to
   destination drive. Time spent at stops is the user's choice and does not count as detour.
4. **Smallest relaxations when infeasible.** Each must can be "given up" by turning it into a
   prefer: skip one stop, move the deadline, allow a new order, raise the detour cap. The solver
   tries one at a time, then pairs, up to three, and returns only the smallest sets that produce a
   plan (at most 3, earliest arrival first). Because a given-up deadline stays as a prefer, the
   suggested new deadline is the earliest one that works, rounded up to the minute.
5. **The explanation is written by code from the numbers** (`explainResult`), not by the model, so
   it can never disagree with the plan. It names the order, the time saved by reordering, the
   margin to the deadline, skipped stops, and for an infeasible request what blocks it and each
   option with its arrival time. No em dashes.
6. **The solver only sees what it decides.** `constraintsFromIntent` keeps the strictest deadline,
   order rule and detour cap; `avoid` goes to the route request and `optimize_for` to ranking, and
   both are returned to the caller instead of being silently dropped.

## Consequences

- Pure code with no I/O: 31 unit tests on a small simulated matrix (labelled simulated in
  `solverFixtures.ts`) cover search, every relaxation kind, two-change fixes, unreachable legs and
  the explanation text.
- The weights are a judgement call, written down in one place and overridable per problem; an
  eval case can show their effect. They are not learned from data.
- More than 6 stops is refused (`InvalidProblemError`); the intent contract already stops at 5.
- Only one deadline (at the destination) is modelled. Time windows at stops (a pharmacy that
  closes at 6) are not; they would be a per-stop latest-arrival check in `evaluateOrder`.
- Durations are fixed for the trip. Traffic that changes by time of day is not modelled; the
  matrix is asked for at departure time.
