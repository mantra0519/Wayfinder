import { Router, type RequestHandler } from "express";
import { PlanRequest, ReplanRequest, TripReplanRequest, type LatLng, type PlanOutcome, type RelaxationChoice, type TripIntent } from "@wayfinder/contracts";
import { applyChoice, handleTurn, planTrip, remainingIntent, TripChangeError, type TurnDeps } from "@wayfinder/ai";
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
    const preferences = await preferencesOf(userIdOf(res));
    const turn = await handleTurn(body.text, { origin: body.origin, now, timeZone: body.timeZone, preferences }, deps.planner);
    res.json({ ...(await respond(userIdOf(res), turn.outcome, body.origin, now)), prompt: turn.prompt });
  });

  // An answer to a question or a chosen conflict option. The intent comes back from the client,
  // so it is validated by the same contract as the model's output. No model call is made.
  router.post("/plans/replan", deps.auth, deps.limiter, async (req, res) => {
    const body = ReplanRequest.parse(req.body);
    const intent = withOption(body.intent, body.option);
    const now = deps.clock();
    const outcome = await planTrip(
      intent,
      {
        origin: body.origin,
        now,
        timeZone: body.timeZone,
        preferences: await preferencesOf(userIdOf(res)),
        ...(body.destinationPlaceId ? { choices: { destinationPlaceId: body.destinationPlaceId } } : {}),
      },
      deps.planner,
    );
    res.json(await respond(userIdOf(res), outcome, body.origin, now));
  });

  // A change on the way: plan the rest of a saved trip from where the user is now, keeping its
  // deadline. The answer is a proposal like any other; confirming it updates the trip, but only
  // if the trip is still at the version the change was planned from.
  router.post("/trips/:id/replan", deps.auth, deps.limiter, async (req, res) => {
    const body = TripReplanRequest.parse(req.body);
    const userId = userIdOf(res);
    const saved = await deps.store.getTripPlan(userId, String(req.params.id));
    if (!saved) throw new ApiError("not_found", "No such trip.");
    if (saved.trip.version !== body.baseVersion) {
      throw new ApiError("conflict", `This trip changed (now version ${saved.trip.version}). Reload it, then make the change again.`);
    }
    let intent: TripIntent;
    try {
      intent = remainingIntent(saved.intent, saved.proposal, body.visitedStops, body.change);
    } catch (error) {
      if (error instanceof TripChangeError) throw new ApiError("validation_failed", error.message);
      throw error;
    }
    intent = withOption(intent, body.option);
    const now = deps.clock();
    const outcome = await planTrip(
      intent,
      {
        origin: body.origin,
        now,
        timeZone: body.timeZone,
        preferences: await preferencesOf(userId),
        choices: { destinationPlaceId: saved.proposal.destination.providerPlaceId },
      },
      deps.planner,
    );
    const edit = { tripId: saved.trip.id, baseVersion: saved.trip.version };
    res.json({ ...(await respond(userId, outcome, body.origin, now, edit)), tripId: edit.tripId, baseVersion: edit.baseVersion });
  });

  function withOption(intent: TripIntent, option: ReplanRequest["option"]): TripIntent {
    if (!option) return intent;
    try {
      const changes = Array.isArray(option) ? option : [option];
      // Stops are dropped from the last to the first, so an earlier drop never shifts a later index.
      const indexOf = (c: RelaxationChoice) => (c.kind === "drop_stop" ? c.requestIndex : -1);
      return [...changes].sort((a, b) => indexOf(b) - indexOf(a)).reduce(applyChoice, intent);
    } catch (error) {
      if (error instanceof RangeError) throw new ApiError("validation_failed", "That option does not match this trip.");
      throw error;
    }
  }

  // Read on every plan, so a deleted preference stops applying at once.
  async function preferencesOf(userId: string) {
    return (await deps.store.listPreferences(userId)).map((saved) => saved.preference);
  }

  async function respond(userId: string, outcome: PlanOutcome, origin: LatLng, now: Date, edit?: { tripId: string; baseVersion: number }) {
    let proposalId: string | null = null;
    let expiresAt: string | null = null;
    if (outcome.kind === "proposal") {
      const expires = new Date(now.getTime() + PROPOSAL_TTL_MS);
      proposalId = await deps.store.saveProposal(userId, {
        proposal: outcome.proposal,
        intent: outcome.intent,
        origin,
        expiresAt: expires,
        ...(edit ? { edit } : {}),
      });
      expiresAt = expires.toISOString();
    }
    return { outcome, proposalId, expiresAt, usage: usageSummary() };
  }

  return router;
}
