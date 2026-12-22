# Architecture decision records

Short records of decisions that shape the code: the context, the decision, and what it costs.
Format adapted from Michael Nygard's ADRs (see `docs/references.md`).

| # | Decision | Status |
|---|---|---|
| [0001](0001-typescript-monorepo.md) | TypeScript monorepo with npm workspaces | Accepted |
| [0002](0002-ports-and-adapters.md) | Ports and adapters for maps and model providers | Accepted |
| [0003](0003-database-least-privilege.md) | Least-privilege roles and row-level security in PostgreSQL | Accepted |
| [0004](0004-model-proposes-code-decides.md) | The model proposes, code decides | Accepted |
| [0005](0005-privacy-in-logs.md) | Redact secrets and coarsen location in every log and trace | Accepted |
| [0006](0006-maps-provider-cost-and-resilience.md) | Maps provider: cheapest fields by default, resilience as a decorator | Accepted |
| [0007](0007-ai-layer-budget-and-intent-extraction.md) | AI layer: one model port, a budget guard, versioned prompts, strict intent extraction | Accepted |
| [0008](0008-constraint-solver-exact-search.md) | Constraint solver: exact search in plain code, relaxations instead of "impossible" | Accepted |
| [0009](0009-orchestrator-plan-then-execute.md) | Orchestrator: plan-then-execute, a tool registry with allow-lists, one model call per turn | Accepted |
| [0010](0010-api-two-phase-confirm-and-storage.md) | API: proposals confirmed once with an Idempotency-Key; one storage port, two stores | Accepted |
| [0011](0011-evals-recorded-replays.md) | Evals: a golden set scored in code, real model replies recorded once and replayed in CI | Accepted |
| [0012](0012-preferences-and-mid-trip-change.md) | Saved preferences applied in code; mid-trip changes confirmed against the trip's version | Accepted |
| [0013](0013-simulated-disruptions-and-arrival-range.md) | Simulated disruptions counted before solving; an arrival range from fixed assumptions | Accepted |
| [0014](0014-web-app-map-and-live-drive.md) | Web app: our own map style, no street map under Google data, tracking in the browser | Accepted |
| [0015](0015-data-retention-and-account-deletion.md) | Keep less: rounded start, hourly clean-up, account deletion | Accepted |
