import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { TripStore } from "@wayfinder/db";
import { ApiError } from "../errors.ts";
import { userIdOf } from "../middleware/auth.ts";

const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) });

export function tripsRouter(deps: { store: TripStore; auth: RequestHandler }): Router {
  const router = Router();

  router.get("/trips", deps.auth, async (req, res) => {
    const { limit } = ListQuery.parse(req.query);
    res.json({ trips: await deps.store.listTrips(userIdOf(res), limit) });
  });

  router.get("/trips/:id", deps.auth, async (req, res) => {
    const trip = await deps.store.getTrip(userIdOf(res), String(req.params.id));
    if (!trip) throw new ApiError("not_found", "No such trip.");
    res.json({ trip });
  });

  // A hard delete: the trip, its stops and its proposal go (database cascade).
  router.delete("/trips/:id", deps.auth, async (req, res) => {
    if (!(await deps.store.deleteTrip(userIdOf(res), String(req.params.id)))) throw new ApiError("not_found", "No such trip.");
    res.status(204).end();
  });

  return router;
}
