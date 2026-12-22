# 0013. Simulated disruptions counted before solving; an arrival range from fixed assumptions

**Status:** Accepted, 2026-12-22

## Context

The acceptance scenario "a simulated closure changes the ETA, with its source shown" covers
capabilities F (disruption intelligence, simulated and labelled) and E (predictive ETA with
uncertainty, a labelled prototype). Google Maps Platform gives traffic-aware durations but no
public incidents feed to list closures, and there is no trip history to learn arrival times from.
The brief requires simulated data to be labelled as such.

## Decision

1. **A `DisruptionFeed` port** in `packages/maps`, read-only like the maps port, and a tool
   `get_disruptions` on the route step's allow-list, so the call is validated, retried and traced
   like any other. The only implementation is `FixtureDisruptionFeed`: one made-up lane closure
   near Harbourview Mall (test), with times relative to the request so the demo works on any day.
   Every report carries `source: "simulated"` to the screen. It is off unless
   `DISRUPTION_FEED=simulated`.
2. **Delays go into the travel-time matrix before solving** (`applyDisruptions`, pure). A leg is
   affected when the straight line between its ends passes within the report's radius; its delay
   is added. The solver then sees the slower times, so the deadline check, the choice of stop and
   the relaxation options already count the closure. A broken deadline becomes the usual conflict,
   whose explanation names the closure.
3. **The proposal shows what was counted:** the disruptions on the legs actually driven, each with
   its delay, report time and source, and a note such as "about 12 min added (simulated report,
   11:20 AM)". If the feed fails, the plan is still made and says no disruptions were counted.
4. **An arrival range, not a single promise** (`arrivalRange`, pure): driving 10% faster to 25%
   slower, stops up to 20% longer, reported delays between half and one and a half times their
   estimate. These are fixed, documented assumptions (`method: "fixed_assumptions"`), not a learned
   model. When the late end passes the deadline, the plan says so.

## Consequences

- The straight-line test is an approximation: a road that curves around a closure is still
  counted, which errs towards warning. A real feed would match reports to the route polyline or
  road segments.
- The range is a prototype: nothing is calibrated against real arrivals. With trip history it
  could be replaced by quantiles learned per road and time of day.
- A real incidents source (a city open-data feed, a commercial traffic API) would be a second
  `DisruptionFeed` implementation; the planner would not change.
