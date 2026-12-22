import { Router, type RequestHandler } from "express";
import type { TripStore } from "@wayfinder/db";
import { userIdOf } from "../middleware/auth.ts";

/** Deletes the signed-in user and everything they own. The token stops working at once. */
export function accountRouter(deps: { store: TripStore; auth: RequestHandler }): Router {
  const router = Router();
  router.delete("/me", deps.auth, async (_req, res) => {
    await deps.store.deleteUser(userIdOf(res));
    res.status(204).end();
  });
  return router;
}
