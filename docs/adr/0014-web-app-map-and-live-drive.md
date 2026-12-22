# 0014. Web app: our own map style, no street map under Google data, tracking in the browser

**Status:** Accepted, 2026-12-22

## Context

The web app has to show the plan on a map, follow the user's position, notice a missed route, and
make every outcome of the planner usable: a question, a conflict with options, a fallback, a
proposal. Google's service terms limit where its results may appear: Places and Routes content may
not be used with a non-Google map (sections 15.2 and 20.2), but may be shown with no map (15.1 and
20.1).

## Decision

1. **React, Vite and MapLibre; the browser holds no provider key.** The app talks only to our REST
   API (Vite forwards `/api`, so there is no CORS to open). Every response is parsed with the shared
   Zod contracts.
2. **The map follows the data source.** With the simulated places, the route is drawn on
   OpenStreetMap vector tiles from OpenFreeMap in our own style (`map/style.ts`). When the API
   reports Google as its provider, no tiles are requested: the route is drawn on a plain chart
   credited to Google Maps.
3. **Nothing changes without a yes.** Leaving the route asks for a new plan at once, but it is shown
   as a proposal, like an added or skipped stop. The Idempotency-Key is the proposal's id, so a
   double click saves one trip.
4. **Live tracking stays in the tab.** Position fixes go through the shared `OffRouteDetector`.
   A position is sent only as the start of a plan. Location is asked for on a button press; if it is
   refused, the user picks a point on the map or the demo start. When the start is not the device,
   the drive is simulated and says so.
5. **The arrival range is drawn, not only written.** The dash shows the estimate, its range and the
   deadline on one scale, and turns amber when the late end passes the deadline.
6. **Look: "Night drive".** Warm asphalt, bone text, lime for the route and the main action, amber
   only for warnings. Type is Overpass, drawn after highway signs. Motion shows cause (the route
   draws from the start, digits roll to a new time) and is off when the system asks for less motion.

## Consequences

- With Google data there is no street map yet. Adding one means the Google Maps JavaScript API with
  a second, referrer-restricted browser key.
- OpenFreeMap sees which map tiles are viewed, so roughly the area on screen.
- The demo session token is in `localStorage`, readable by any script on the page. Acceptable for a
  demo sign-in; a real one would use an HttpOnly cookie.
- Ending a drive is not saved: the API has no route to complete a trip.
- Pure logic (times, gauge, driving, API client) has unit tests. Screens were checked by hand in a
  browser; there are no automated browser tests.
