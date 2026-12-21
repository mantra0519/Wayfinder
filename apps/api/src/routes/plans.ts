import { Router, type RequestHandler } from "express";
import { PlanRequest, ReplanRequest, type LatLng, type PlanOutcome } from "@wayfinder/contracts";
import { applyChoice, handleTurn, planTrip, type TurnDeps } from "@wayfinder/ai";
import { PROPOSAL_TTL_MS, type TripStore } from "@wayfinder/db";
import { usageSummary } from "@wayfinder/observability";
import { ApiError } from "../errors.ts";
import { userIdOf } from "../middleware/auth.ts";

export interface PlanRouteDependencies {
  store: TripStore;
  planner: TurnDeps;
  clock: () => Date;
  auth: RequestHandler;
  /** Runs before each planning request, after auth (the per-user rate limit). */
  limiter: RequestHandler;
}

export function plansRouter(deps: PlanRouteDependencies): Router {
  const router = Router();

  // A new request in the user's words: one model call, then planning in code.
  router.post("/plans", deps.auth, deps.limiter, async (req, res) => {
    const body = PlanRequest.parse(req.body);
    const now = deps.clock();
    const turn = await handleTurn(body.text, { origin: body.origin, now, timeZone: body.timeZone }, deps.planner);
    res.json({ ...(await respond(userIdOf(res), turn.outcome, body.origin, now)), prompt: turn.prompt });
  });

  // An answer to a question or a chosen conflict option. The intent comes back from the client,
  // so it is validated by the same contract as the model's output. No model call is made.
  router.post("/plans/replan", deps.auth, deps.limiter, async (req, res) => {
    const body = ReplanRequest.parse(req.body);
    let intent = body.intent;
    if (body.option) {
      try {
        intent = applyChoice(intent, body.option);
      } catch (error) {
        if (error instanceof RangeError) throw new ApiError("validation_failed", "That option does not match this trip.");
        throw error;
      }
    }
    const now = deps.clock();
    const outcome = await planTrip(
      intent,
      {
        origin: body.origin,
        now,
        timeZone: body.timeZone,
        ...(body.destinationPlaceId ? { choices: { destinationPlaceId: body.destinationPlaceId } } : {}),
      },
      deps.planner,
    );
    res.json(await respond(userIdOf(res), outcome, body.origin, now));
  });

  async function respond(userId: string, outcome: PlanOutcome, origin: LatLng, now: Date) {
    let proposalId: string | null = null;
    let expiresAt: string | null = null;
    if (outcome.kind === "proposal") {
      const expires = new Date(now.getTime() + PROPOSAL_TTL_MS);
      proposalId = await deps.store.saveProposal(userId, { proposal: outcome.proposal, intent: outcome.intent, origin, expiresAt: expires });
      expiresAt = expires.toISOString();
    }
    return { outcome, proposalId, expiresAt, usage: usageSummary() };
  }

  return router;
}
