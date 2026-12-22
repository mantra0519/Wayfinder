import express, { type Express } from "express";
import type { TurnDeps } from "@wayfinder/ai";
import type { TripStore } from "@wayfinder/db";
import type { Logger } from "@wayfinder/observability";
import { requireUser } from "./middleware/auth.ts";
import { errorHandler, notFound } from "./middleware/errorHandler.ts";
import { rateLimitPerUser, type RateLimitOptions } from "./middleware/rateLimit.ts";
import { requestContext } from "./middleware/requestContext.ts";
import { accountRouter } from "./routes/account.ts";
import { healthRouter, type HealthDependencies } from "./routes/health.ts";
import { plansRouter } from "./routes/plans.ts";
import { preferencesRouter } from "./routes/preferences.ts";
import { proposalsRouter } from "./routes/proposals.ts";
import { sessionsRouter } from "./routes/sessions.ts";
import { tripsRouter } from "./routes/trips.ts";

export interface AppDependencies {
  logger: Logger;
  health: HealthDependencies;
  store: TripStore;
  planner: TurnDeps;
  clock?: () => Date;
  /** Demo sign-in is off in production. */
  demoSignIn?: boolean;
  planRateLimit?: RateLimitOptions;
  signInRateLimit?: RateLimitOptions;
}

export const DEFAULT_PLAN_RATE_LIMIT: RateLimitOptions = { limit: 30, windowMs: 10 * 60_000 };
export const DEFAULT_SIGN_IN_RATE_LIMIT: RateLimitOptions = { limit: 60, windowMs: 10 * 60_000 };

export function createApp(deps: AppDependencies): Express {
  const clock = deps.clock ?? (() => new Date());
  const app = express();
  app.disable("x-powered-by");
  app.use(requestContext);
  app.use(express.json({ limit: "32kb" }));

  // Auth and limits are attached to each route, so an unknown path is still a plain 404.
  const auth = requireUser(deps.store);
  const api = express.Router();
  api.use(healthRouter(deps.health));
  if (deps.demoSignIn ?? true) {
    api.use(
      sessionsRouter({ store: deps.store, clock, limiter: rateLimitPerUser(deps.signInRateLimit ?? DEFAULT_SIGN_IN_RATE_LIMIT) }),
    );
  }
  api.use(
    plansRouter({
      store: deps.store,
      planner: deps.planner,
      clock,
      auth,
      limiter: rateLimitPerUser(deps.planRateLimit ?? DEFAULT_PLAN_RATE_LIMIT),
    }),
  );
  api.use(proposalsRouter({ store: deps.store, clock, auth }));
  api.use(tripsRouter({ store: deps.store, auth }));
  api.use(preferencesRouter({ store: deps.store, auth, clock }));
  api.use(accountRouter({ store: deps.store, auth }));

  app.use("/api/v1", api);
  app.use(notFound);
  app.use(errorHandler(deps.logger));
  return app;
}
