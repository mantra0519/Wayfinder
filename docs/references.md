# References

Every outside source used in this project, what it was used for, and when it was checked.
Statuses: **used** (shaped code or docs), **checked** (read to make a decision), **background** (a known
idea or a further reading link, not re-read for this project).

## From the assessment brief

| Source | Used for | Status |
|---|---|---|
| [OpenAI function calling](https://help.openai.com/en/articles/8555517-function-calling-in-the-openai-api) | Tool definitions and structured arguments | background |
| [OpenAI Realtime API](https://developers.openai.com/api/docs/guides/realtime) | Voice design note (capability C) | background |
| [Google Maps Routes API](https://developers.google.com/maps/documentation/routes) | Routes, waypoints, route matrix | background |
| [Routes API traffic options](https://developers.google.com/maps/documentation/routes/traffic-opt) | Traffic-aware trade-offs, ETA note | background |

## Provider decisions (checked 2026-12-19)

| Source | What it told us | Status |
|---|---|---|
| [Google Maps pricing categories](https://developers.google.com/maps/billing-and-pricing/pricing-categories) | Essentials SKUs: 10,000 free requests/month each; Enterprise SKUs: 1,000 | checked |
| [Google Maps March 2025 billing changes](https://developers.google.com/maps/billing-and-pricing/march-2025) | Free usage caps replaced the old $200 monthly credit | checked |
| [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) | Public server: limited capacity, max 1 request/second, attribution; LLM-generated code must follow the policy | checked |
| [openrouteservice plans](https://openrouteservice.org/plans/) | Free standard plan: directions 2,000/day, 40/min; matrix 500/day | checked |
| [OSRM demo server note](https://community.openstreetmap.org/t/osrm-route-api-rate-limit/114082) | The public OSRM server is a demo only; heavy use not allowed | checked |
| [Groq structured outputs](https://console.groq.com/docs/structured-outputs) | `json_schema` strict mode on supported models; not combined with tool use | checked |
| [Groq tool use](https://console.groq.com/docs/tool-use) | OpenAI-compatible tool definitions (JSON Schema parameters) | checked |
| [Groq structured outputs](https://console.groq.com/docs/structured-outputs) (re-read 2026-12-21) | Strict mode on `openai/gpt-oss-20b` and `-120b`; all fields required, `additionalProperties: false`; no tools or streaming with it. Shaped `toStrictJsonSchema` and the adapter request (ADR 0007) | used |
| [Groq models and prices](https://console.groq.com/docs/models) (checked 2026-12-21) | gpt-oss-20b $0.17 / $0.36 and gpt-oss-120b $0.33 / $0.71 per million input / output tokens: `GROQ_PRICES` in the budget guard | used |
| [Groq rate limits](https://console.groq.com/docs/rate-limits) (checked 2026-12-21) | Rate-limit headers and `retry-after`; the page did not make clear which numbers are free-tier | checked |

## Design references

| Source | Used for | Status |
|---|---|---|
| [Hexagonal architecture (Cockburn)](https://alistair.cockburn.us/hexagonal-architecture/) | Ports and adapters for maps and model providers | background |
| [Documenting architecture decisions (Nygard)](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions) | ADR format in `docs/adr/` | background |
| [OWASP Top 10 for LLM applications](https://genai.owasp.org/llm-top-10/) | Prompt-injection and excessive-agency controls | background |
| [Spotlighting against indirect prompt injection (Hines et al., 2024)](https://arxiv.org/abs/2403.14720) | Marking untrusted text before it reaches the model: the idea behind the `untrusted()` tag wrapper in the prompt registry (paper not yet re-read in full) | used |
| [Stripe: idempotent requests](https://docs.stripe.com/api/idempotent_requests) | Idempotency-Key design for trip mutations | background (not re-read; the IETF draft below was used instead) |
| [IETF draft: The Idempotency-Key HTTP Header Field (draft-ietf-httpapi-idempotency-key-header-09, 2026-11-21)](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) (checked 2026-12-21) | Missing key 400, key reused with a different payload 422, concurrent duplicate 409; the confirm route follows the first two (ADR 0010) | used |
| [PostgreSQL: CREATE FUNCTION, "Writing SECURITY DEFINER Functions Safely"](https://www.postgresql.org/docs/current/sql-createfunction.html) (checked 2026-12-21) | Set `search_path` with `pg_temp` last; revoke `execute` from public in the same transaction: `0003_session_lookup.sql` | used |
| [PostgreSQL row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) | Per-user isolation in the database | background |
| [Reciprocal rank fusion (Cormack et al., 2009)](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf) | Hybrid retrieval for capability H | background |
| [The Twelve-Factor App: config](https://12factor.net/config) | Secrets and config from the environment | background |

## Web app references (checked 2026-12-22)

| Source | Used for | Status |
|---|---|---|
| [Google Maps Platform service specific terms](https://cloud.google.com/maps-platform/terms/maps-service-terms) | Sections 15 and 20: Places and Routes results may not be used with a non-Google map, but may be shown without a map (ADR 0014) | used |
| [Google Maps Platform service specific terms](https://cloud.google.com/maps-platform/terms/maps-service-terms), 15.3 and 20.3 | Latitude and longitude may be cached for at most 30 days (security note) | used |
| [Groq: Your Data](https://console.groq.com/docs/your-data) | What Groq keeps from requests, and the Zero Data Retention setting (security note) | used |
| [OpenFreeMap](https://openfreemap.org) | Free OpenStreetMap vector tiles, OpenMapTiles schema, attribution | used |
| [NN/g: Bottom sheets](https://www.nngroup.com/articles/bottom-sheet/) | A sheet that keeps the map usable on phones | search summary only |
| [Android for Cars: navigation template](https://developer.android.com/design/ui/cars/guides/templates/navigation-template) | Full-screen dark map with separate guidance | search summary only |
| [Pentagram: Rivian](https://www.pentagram.com/work/rivian/story), [Android Authority: Polestar maps](https://www.androidauthority.com/google-maps-custom-design-elements-polestar-3564135) | One accent colour and strong numerals in a car display | search summary only |
| [Overpass (Fontsource)](https://fontsource.org/fonts/overpass) | Typeface based on highway signs, bundled with the app | used |

## Similar work and research (checked 2026-12-19)

| Source | Idea we take | Status |
|---|---|---|
| [Hao et al., LLMs Can Solve Real-World Planning Rigorously with Formal Verification Tools (NAACL 2025)](https://arxiv.org/abs/2404.11891) | LLM translates the request, a solver plans; when unsatisfiable, suggest relaxations | used (ADR 0008); abstract and approach checked, paper not re-read in full |
| [Xie et al., TravelPlanner: A Benchmark for Real-World Planning with Language Agents (ICML 2024)](https://arxiv.org/abs/2402.01622) | Macro and micro pass rates (section 3.4) in the eval table | checked 2026-12-21; used (ADR 0011) |
| [Beurer-Kellner et al., Design Patterns for Securing LLM Agents against Prompt Injections (2025)](https://arxiv.org/abs/2506.08837) | Plan-then-execute: tool outputs cannot change which actions run | checked; used (ADR 0009) |
| [Del Rosario et al., Secure Plan-then-Execute Implementations (2025)](https://arxiv.org/abs/2509.08646) | Separating planning from execution for injection resistance | checked; used (ADR 0009) |
| [Google Navigation SDK agentic capabilities](https://developers.google.com/maps/documentation/navigation/android-sdk/agentic-capabilities) | Orchestrator + tool declarations + tool executor split | checked |
| [Google Cloud: Build trusted AI agents with Google Maps Platform](https://docs.cloud.google.com/architecture/agentic-ai-system-with-grounding-using-maps) | Reference architecture for grounded map agents | background |
| [Maps Grounding Lite (MCP)](https://developers.google.com/maps/ai/grounding-lite) | Considered; its place summaries are AI-generated, so not used as a source of facts | checked |
| [Google Route Optimization API: time windows](https://developers.google.com/maps/documentation/route-optimization/time-windows) | Hard vs soft time-window vocabulary | checked |
| [TomTom AI map agent plugin](https://docs.tomtom.com/maps-sdk-js/guides/plugins/ai-agent) | Selecting a tool subset per message | checked |
| [Mapbox MCP server](https://docs.mapbox.com/location-ai/mcp-servers/mcp-server/) | Geo tools exposed over MCP | checked |

## AI coding tools

| Tool | How it was used |
|---|---|
| Claude (Anthropic) | Pair-programming assistant. I reviewed, ran and verified the code |
