# 0005. Redact secrets and coarsen location in every log and trace

**Status:** Accepted, 2026-12-19

## Context

Logs and traces are copied, shipped and kept longer than application data. A navigation app's logs
would otherwise hold precise home and work locations, and error messages often carry connection
strings or keys.

## Decision

- One `redact()` function in `packages/observability` runs on every log line before it is written,
  and will run on every stored trace.
- Keys that name secrets (`password`, `token`, `apiKey`, `authorization`, `databaseUrl`, ...) and
  contact details (`email`, `phone`, `address`) are replaced with `[redacted]`.
- Known secret formats inside free text (Google keys, Groq and OpenAI keys, Postgres URLs) and email
  addresses are replaced too.
- Coordinates are rounded to 2 decimal places (about 1 km).
- Configuration errors name the missing setting, never its value.
- Each request carries a context (`AsyncLocalStorage`) holding its request ID and the model usage
  of every step, so tokens and cost are counted per request even across parallel tool calls.

## Consequences

- Traces stay useful for debugging (step, tool, latency, status) without being a location history.
- Exact positions are not available in logs when debugging; that trade-off is deliberate.
