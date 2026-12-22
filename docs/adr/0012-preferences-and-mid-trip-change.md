# 0012. Saved preferences applied in code; mid-trip changes confirmed against the trip's version

**Status:** Accepted, 2026-12-22

## Context

Two acceptance scenarios were left: "a saved preference influences a trip and can be deleted"
(capability D, privacy-aware memory) and "a mid-trip change keeps the deadline". The schema
already had a `preference` table under row-level security and `trip.version` /
`plan_proposal.base_version` columns, unused until now.

Memory is a privacy risk: an assistant that learns from trips ends up holding a profile of where
someone goes. A change on the way is a concurrency risk: the same trip can be open on a phone and a
laptop, and the later save must not silently undo the earlier one.

## Decision

**Preferences**

1. **Only what the user sets, nothing inferred.** Four keys: avoid tolls, avoid highways, a
   detour cap, and accessibility needs (accessible parking, wheelchair entrance). The table also
   allows `usual_destination`, but the API does not accept it: it would be a stored home or work
   location. `GET` shows everything kept, `DELETE` removes one key or all of them, at once.
2. **Applied in code, read on every plan.** `applyPreferences` merges them into the request before
   planning. The user's words in this request win: a preference only fills a gap. Avoid rules and
   the detour cap go in as `prefer`, so a preference can never make a trip impossible. An
   accessibility need goes in as `must`, because a stop without accessible parking is no use to
   someone who needs it. The proposal says which preferences were used.
3. **Kept out of the trip.** The outcome returns the user's own request, without the preferences,
   and that is what a confirmed trip keeps. So a deleted preference stops applying on the next plan
   and is never copied into saved data.
4. **A preferred attribute now counts.** The route step chooses the stop with the least detour, so
   ranking candidates by a `prefer` attribute had no effect. Candidates without it are now left out
   when some candidate has it (and kept when none does).

**Mid-trip change**

5. **A structured change, planned in code.** `POST /trips/:id/replan` takes how many stops are done
   and one change: add a stop, drop a stop by its position, or plan again from here. The request is
   rebuilt in code from the plan the trip was confirmed from (`remainingIntent`): visited stops out,
   the change in, every constraint kept, so the deadline still holds. The destination is the one
   already chosen. No model call; a spoken change ("add a coffee stop") would need a prompt of its
   own and is left for later.
6. **Optimistic concurrency.** The request names the trip version it was made from. Planning
   refuses a stale version (409). The answer is a normal proposal; confirming it updates the trip
   in one transaction with `where version = base_version`, raising the version, so of two changes
   planned from the same version only the first is saved and the second gets 409 with the current
   version. Idempotency works as for new trips.

## Consequences

- Tested in both stores by the shared contract tests (memory and PostgreSQL as the least-privilege
  role), through the API, and as eval cases (`saved-preference`).
- Preferences are per user, not per device or per trip; there is no expiry. A user who wants none
  deletes them all with one call.
- The trip keeps only its current stops; earlier versions are not kept. The confirmed proposals
  remain until the trip is deleted.
- "Visited stops" comes from the client. Arrival detection from live position is not built.
