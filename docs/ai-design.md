# AI design

What the model does, what it is not allowed to do, and how well it does it. The overall system is in
[architecture.md](architecture.md). Written 2026-12-22 from the code as it stands.

## The rule: the model proposes, code decides

| The model does | Code does |
|---|---|
| Reads the request and fills in a typed `TripIntent` | Finds places, coordinates, routes and times, through the maps provider |
| Marks what is required and what is only preferred | Checks deadlines, orders the stops, does all the arithmetic |
| Writes a short question when something is unclear | Decides which tools run, and when to ask |
| | Writes every explanation, and saves only after a yes |

The model does **not** choose tools. The brief asks for tool selection, and here code makes that choice
from the typed request: a trip with no stops runs no stop search, for example. The benefit is that text
returned by a tool can never cause another tool to run. The cost is that the model can't come up with a
new approach. For trip planning the useful approaches are few and known, so the trade is worth it
([ADR 0009](adr/0009-orchestrator-plan-then-execute.md)).

## Model and settings

| Setting | Value | Why |
|---|---|---|
| Provider and model | Groq, `openai/gpt-oss-20b` | The cheapest Groq model with strict structured output |
| Temperature | 0 | Extraction should not be creative |
| Reasoning effort | low | Fewer output tokens |
| Output limit | 800 tokens (hard cap 1,024) | A request is small |
| Output format | JSON schema, strict mode | Generated from the Zod contract, so there is one source of truth |
| Time limit | 10 s for all attempts together | The brief's target |
| Calls per request | 1, plus at most 1 repair | A brief outage or rate limit is also retried once within the 10 s |
| Budget | 6 calls and 20,000 tokens per request, $0.50 per day | A call that could pass the daily cap is never sent |

The model sits behind a `ModelClient` port. Tests use a scripted fake one, and never call a real model.

## The typed request

`TripIntent` ([intent.ts](../packages/contracts/src/intent.ts)) has four parts:

- `destination`: text, and optionally a category
- `stops`: up to 5, each with features such as accessible parking and an optional visit time
- `constraints`: deadline, fixed order, detour limit, things to avoid, or what to optimise for
- `clarifications`: up to 3 questions

Features and constraints are marked `must` or `prefer`. There is **no field** for a coordinate, a
distance, a duration or traffic, and unknown top-level fields are rejected. The model has nowhere to put
an invented one.

Two parts of the contract are accepted but not acted on yet: `optimize_for`, and features the place
data can't confirm, such as "quiet". For the second, the plan tells the user it could not check.

## Prompt

The prompt is [versioned](../packages/ai/src/prompts/intentExtraction.ts), and a test fails if its text
changes without a new version. It follows four ideas:

1. **Narrow job.** "You do not plan the trip."
2. **Rules for the mistakes we measured.** Version 2 was written after the first evaluation. It explains
   stops versus features, required versus preferred, and unclear times.
3. **Ask instead of guessing** when a place or time is unclear.
4. **The user's text is data.** It goes inside `<user_request>` tags, and copies of that tag inside the
   text are removed.

The current local time is worked out in code and given to the model. A deadline that has already passed
is removed by code and becomes a question.

If the reply isn't valid, the model gets the exact errors and one more try. After that, the user gets the
manual form.

## Tools

All six are read-only. Each step may only call the tools on its own list, and arguments are checked by a
strict schema before anything runs.

| Step | Tool | Returns | Main limits |
|---|---|---|---|
| Find places | `geocode_place` | Up to 5 matches for a name or address | 200 characters |
| | `search_nearby_places` | Up to 5 places of a kind | Radius of 50 km |
| | `estimate_stop_duration` | The user's own number, or a labelled default | 240 minutes |
| Route | `compute_route_matrix` | Driving times between every pair of points | 625 pairs |
| | `compute_route` | Route line, distance, time | 10 stops |
| | `get_disruptions` | Reported road problems, each with its source | Radius of 50 km |

- **Saving is not a tool.** It is a separate API request that needs the user's confirmation.
- A failed call is retried once, and only if the failure is temporary.
- Every call is recorded with its status, attempts and time. "How this was planned" in the app shows the
  steps.

## Planning without the model

The [solver](../packages/domain/src/solver/solve.ts) tries every order of the stops, so its answer is the
best one for the travel times it was given. If no order meets the required rules, it looks for the
smallest changes that would: skip a stop, arrive later, allow a different order, or accept a longer
detour. Picking one makes a new plan with no model call. The research behind this split is in
[references.md](references.md).

## Results

Measured on 22 cases with simulated places and a fixed clock. The checks are code, not another model.
The full table, with expected and actual values, is in [evals/results.md](../evals/results.md).

| | Prompt v1 | Prompt v2 (in use) |
|---|---|---|
| Real model replies, whole case passes | 8 of 14 | **12 of 14** |
| Of which held out (not used to write v2) | 1 of 3 | **3 of 3** |
| Single checks on those cases | 41 of 55 | **49 of 55** |
| Scripted cases (test the code, not the model) | 8 of 8 | 8 of 8 |
| Mean model time | 729 ms | 655 ms (slowest 1,033 ms) |
| Cost of the 14 calls | $0.0032 | $0.0039, about $0.0003 each |

**Still wrong with v2:**

- "Somewhere with accessible parking" next to a fuel stop becomes a separate parking stop, and the
  deadline in that request is marked as required.
- "By 6" is guessed as am or pm instead of asked.

The set is small and was written for this project, so the gain is a good sign, not proof. Replies were recorded once and
are replayed in CI, so they show the model on the day they were recorded.

## Known weaknesses

- **English only.** No other language has been tested.
- **A wrong reading can still be valid.** The schema catches bad shapes, not misunderstandings. The user
  sees the whole plan before saving, and that is the last check.
- **Usage isn't stored.** Tokens and cost are returned with each answer but not kept, so there is no
  history to chart.
- **One provider.** If Groq is down the app uses the manual form, not a second model.
- **The live path is lightly tested.** Beyond the recorded replies, only a handful of live requests were
  run.

## Designed, not built

- **Voice.** Push-to-talk in the browser would turn speech into text, and that text would go through the
  same path as typing. The app would read back what it heard and need a spoken or tapped yes before any
  change. While the car is moving, it would accept only short answers and never show a list to read.
- **Photos.** A picture of a sign or a parking spot could suggest a search or a question. It could never
  set a position or a road condition, and any text in the picture would be treated like any other
  untrusted text. Photos would not be kept.
