import { createHash } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { ConfirmProposalRequest, IdempotencyKey } from "@wayfinder/contracts";
import type { TripStore } from "@wayfinder/db";
import { ApiError } from "../errors.ts";
import { userIdOf } from "../middleware/auth.ts";

export function proposalsRouter(deps: { store: TripStore; clock: () => Date; auth: RequestHandler }): Router {
  const router = Router();

  router.get("/proposals/:id", deps.auth, async (req, res) => {
    const stored = await deps.store.getProposal(userIdOf(res), String(req.params.id));
    if (!stored) throw new ApiError("not_found", "No such proposal.");
    res.json({ id: stored.id, status: stored.status, expiresAt: stored.expiresAt.toISOString(), proposal: stored.proposal });
  });

  // The only write the planner leads to, and only on the user's explicit yes. A retried request
  // with the same Idempotency-Key gets the same trip back instead of a second one.
  router.post("/proposals/:id/confirm", deps.auth, async (req, res) => {
    // Following the IETF Idempotency-Key draft: a missing or malformed key is 400, a key reused
    // for a different request is 422. A concurrent duplicate waits on the database row lock and
    // then gets the first answer, so there is no "still processing" state to report.
    const key = IdempotencyKey.safeParse(req.header("idempotency-key"));
    if (!key.success) throw new ApiError("bad_request", "Send an Idempotency-Key header (8 to 100 letters, digits, - or _).");
    const body = ConfirmProposalRequest.parse(req.body ?? {});
    const requestHash = createHash("sha256").update(JSON.stringify({ proposal: String(req.params.id), title: body.title ?? null })).digest("hex");
    const outcome = await deps.store.confirmProposal(userIdOf(res), String(req.params.id), {
      idempotencyKey: key.data,
      requestHash,
      now: deps.clock(),
      ...(body.title ? { title: body.title } : {}),
    });
    switch (outcome.kind) {
      case "confirmed":
        if (outcome.replayed) res.setHeader("idempotent-replayed", "true");
        res.status(outcome.replayed ? 200 : 201).json({ trip: outcome.trip });
        return;
      case "not_found":
        throw new ApiError("not_found", "No such proposal.");
      case "not_pending":
        throw new ApiError("conflict", `This proposal is already ${outcome.status}.`);
      case "expired":
        throw new ApiError("conflict", "This proposal has expired. Plan the trip again to get fresh times.");
      case "version_conflict":
        throw new ApiError("conflict", `This trip changed since this plan was made (now version ${outcome.currentVersion}). Plan the change again.`);
      case "key_reused":
        throw new ApiError("validation_failed", "This Idempotency-Key was already used for a different request.");
    }
  });

  return router;
}
