# 0004. The model proposes, code decides

**Status:** Accepted, 2026-12-19

## Context

The brief says AI must never invent coordinates, road conditions, places, traffic or travel times,
and must not do arithmetic that should be deterministic. Research on travel planning agrees: on the
TravelPlanner benchmark even strong models rarely produce a plan that meets every constraint, while
letting a solver do the planning, with the model only translating the request, succeeds far more
often (Hao et al., NAACL 2025).

## Decision

1. The model's only output is a **typed `TripIntent`**, validated with a strict Zod schema. It does not
   choose tools: code does, from the intent (ADR 0009). The intent schema has no field for coordinates, durations or distances, and
   unknown fields are rejected rather than ignored.
2. Places, coordinates, routes and travel times come only from the maps provider.
3. Ordering, deadlines, detours and feasibility are computed in `packages/domain`. When constraints
   cannot all be met, the solver explains why and proposes the smallest changes that would work.
4. **Plan-then-execute:** which tools run is decided from the user's request before any tool output
   is read. Tool output (place descriptions, retrieved notes) can fill in data but cannot add actions
   (Beurer-Kellner et al., 2025).
5. Every material change is a **proposal** first. Only the user's explicit confirmation, carrying an
   idempotency key and the trip version, commits it.

## Consequences

- Wrong model output becomes a validation failure and a bounded retry, never a wrong plan.
- The model does less, so smaller and cheaper models are good enough.
- The planner cannot do anything a tool does not offer, which is the point.
