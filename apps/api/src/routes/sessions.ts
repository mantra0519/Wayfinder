import { Router, type RequestHandler } from "express";
import { CreateSessionRequest } from "@wayfinder/contracts";
import type { TripStore } from "@wayfinder/db";

/** Demo sign-in only: no password, a new user per call. Not mounted in production. */
export function sessionsRouter(deps: { store: TripStore; clock: () => Date; limiter: RequestHandler }): Router {
  const router = Router();
  router.post("/sessions", deps.limiter, async (req, res) => {
    const body = CreateSessionRequest.parse(req.body);
    const session = await deps.store.createDemoUser(body.displayName, deps.clock());
    res.status(201).json({ userId: session.userId, token: session.token, expiresAt: session.expiresAt.toISOString() });
  });
  return router;
}
