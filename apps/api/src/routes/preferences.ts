import { Router, type RequestHandler } from "express";
import { Preference, PreferenceKey, SetPreferenceRequest } from "@wayfinder/contracts";
import type { TripStore } from "@wayfinder/db";
import { ApiError } from "../errors.ts";
import { userIdOf } from "../middleware/auth.ts";

/** Saved preferences: only what the user sets here, visible in full and deletable at any time. */
export function preferencesRouter(deps: { store: TripStore; auth: RequestHandler; clock: () => Date }): Router {
  const router = Router();

  router.get("/preferences", deps.auth, async (_req, res) => {
    res.json({ preferences: await deps.store.listPreferences(userIdOf(res)) });
  });

  router.put("/preferences/:key", deps.auth, async (req, res) => {
    const key = PreferenceKey.safeParse(req.params.key);
    if (!key.success) throw new ApiError("not_found", "No such preference.");
    const { value } = SetPreferenceRequest.parse(req.body);
    const preference = Preference.parse({ key: key.data, value });
    res.json({ preference: await deps.store.setPreference(userIdOf(res), preference, deps.clock()) });
  });

  router.delete("/preferences/:key", deps.auth, async (req, res) => {
    const key = PreferenceKey.safeParse(req.params.key);
    if (!key.success || !(await deps.store.deletePreference(userIdOf(res), key.data))) {
      throw new ApiError("not_found", "No such saved preference.");
    }
    res.status(204).end();
  });

  router.delete("/preferences", deps.auth, async (_req, res) => {
    await deps.store.deleteAllPreferences(userIdOf(res));
    res.status(204).end();
  });

  return router;
}
