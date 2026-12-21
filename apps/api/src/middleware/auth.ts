import type { RequestHandler, Response } from "express";
import type { TripStore } from "@wayfinder/db";
import { ApiError } from "../errors.ts";

const BEARER = /^Bearer ([A-Za-z0-9_-]{20,200})$/;

/**
 * Demo auth: an opaque bearer token from POST /sessions, checked by hash in the database. Every
 * later query runs as this user under row-level security. A real deployment would put an OIDC
 * provider in front and map its subject to a user here.
 */
export function requireUser(store: TripStore): RequestHandler {
  return async (req, res, next) => {
    const match = BEARER.exec(req.header("authorization") ?? "");
    const userId = match ? await store.userForToken(match[1]!) : null;
    if (!userId) return next(new ApiError("unauthorized", "Sign in first: send a valid bearer token."));
    res.locals.userId = userId;
    next();
  };
}

export function userIdOf(res: Response): string {
  const userId = res.locals.userId;
  if (typeof userId !== "string") throw new ApiError("unauthorized", "Sign in first: send a valid bearer token.");
  return userId;
}
