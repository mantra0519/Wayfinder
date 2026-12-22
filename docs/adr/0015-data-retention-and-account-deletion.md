# 0015. Keep less: rounded start, hourly clean-up, account deletion

**Status:** Accepted, 2026-12-22

## Context

Writing the security note showed three gaps. Stored proposals kept the exact start position although
saved trips rounded it. Expired proposals, sessions and confirm keys were never removed. A user could
delete a trip or a preference, but not their account.

## Decision

1. **Only a rounded start is stored**, to three decimals (about 100 m), the same as a saved trip. It is
   rounded in one place, `forStorage()`, used by both stores. Migration 0004 rounds the rows already there.
2. **The API removes expired rows** when it starts and every hour. Sessions go once they end.
   Unconfirmed proposals and confirm keys go a day after their use ends, so a late confirm still gets a
   clear answer. A retry after that can't make a second trip, because the proposal is already confirmed.
3. **One narrow database function does the clean-up.** It must reach every user's rows, which row-level
   security stops the API from doing. `app_delete_expired()` runs as the owner, takes no arguments, and
   returns only counts, so the API can't use it to delete or read anything else.
4. **`DELETE /me` deletes the user**, and the database cascade removes everything they own. The web app
   asks twice. It never signs in to do this: a new session would be a new user, and the wrong one would
   be deleted.

## Consequences

- If the clean-up fails, it is logged and tried again an hour later. The API keeps running.
- When a demo session ends, its user can't sign in again, so any trips left behind stay in the database
  but can't be reached. They are not removed automatically, because with real sign-in the same rule would
  delete the trips of someone who was only away. Real sign-in is the fix.
- Deleting is immediate in the live database. Backups, if a deployment has them, need their own limit.
