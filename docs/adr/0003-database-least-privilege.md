# 0003. Least-privilege roles and row-level security in PostgreSQL

**Status:** Accepted, 2026-12-19

## Context

The brief asks for least-privilege database access and says the model must never execute arbitrary
SQL. Even with no model anywhere near SQL, an application bug in a WHERE clause is the most common
way one user sees another's data.

## Decision

- Three roles: the **owner** runs migrations; `app_rw` (used by the API's `navigator_app` login) can
  read and write rows but cannot create, alter or drop anything; `eval_reader` can only read traces
  and evaluation events.
- **Row-level security** on every user-owned table. The API sets `app.user_id` once per transaction;
  the database itself then hides other users' rows and refuses writes for another user.
- With no user set, a query sees nothing (fail closed).
- Plain SQL migrations with checksums: editing a migration that was already applied stops the run.
- No ORM. Repositories use parameterised queries only, and no tool exposed to the model accepts SQL.

## Consequences

- Tenant isolation holds even if application code forgets a filter. Verified by
  `packages/db/test/rowSecurity.integration.test.ts` against a real PostgreSQL.
- Every request that touches user data must run inside a transaction that sets `app.user_id`.
- The login password lives only in the environment, never in a migration.
