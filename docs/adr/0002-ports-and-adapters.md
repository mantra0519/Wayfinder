# 0002. Ports and adapters for maps and model providers

**Status:** Accepted, 2026-12-19

## Context

The brief asks for provider-specific mapping logic behind an adapter and a model adapter
abstraction. Providers also fail, rate-limit and cost money, and tests must not depend on them.

## Decision

The domain and the orchestrator depend on interfaces (ports) such as `MapsProvider`, `ModelClient`
and `Clock`. Concrete adapters live at the edge and are chosen in one place, the API's composition
root:

| Port | Adapters |
|---|---|
| `MapsProvider` | Google (Routes API, Places API New, Geocoding), Fixture (recorded St. John's responses) |
| `ModelClient` | OpenAI-compatible (Groq, OpenAI or local Ollama by configuration), Fake (scripted, for tests) |

The default configuration is `fixture` + `fake`, so the whole app and its tests run offline with no
keys. Real providers are opt-in through `.env`, and a missing key stops the process at startup.

## Consequences

- Every test is deterministic and free, and the demo survives a provider outage.
- Swapping Google for another provider touches one adapter.
- Fixture data must be clearly labelled as recorded, never presented as live.

Reference: Alistair Cockburn, *Hexagonal Architecture*.
