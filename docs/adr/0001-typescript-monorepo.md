# 0001. TypeScript monorepo with npm workspaces

**Status:** Accepted, 2026-12-19

## Context

The brief requires Node.js, Express and PostgreSQL. My production experience is mostly C#/.NET and
Python, where strong types and clear project boundaries catch whole classes of mistakes before they
run. The same schemas must be shared by three consumers: the API, the web app, and the model's
structured output.

## Decision

- **TypeScript in strict mode** (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
  for every package. Type checking runs with `tsc --noEmit`; code runs through `tsx` and Vitest, so
  there is no build step to keep in sync during the five days.
- **npm workspaces**, one package per responsibility, with dependencies pointing inwards only:
  `contracts` depends on nothing but Zod, `domain` on `contracts`, and adapters and apps on both.
  The layering mirrors how I structure .NET services: a contracts project with no dependencies, a
  core with no I/O, infrastructure behind interfaces, separate migrations, and tests at three levels.
- **Zod** schemas are the single source of truth for shapes; TypeScript types are inferred from them.

## Consequences

- A change to a schema is a compile error everywhere it matters, including model-output parsing.
- More `package.json` files than a single-folder app, which costs a little ceremony.
- Running TypeScript without a build is fine for an assessment; a production deploy would add a
  bundling step.
