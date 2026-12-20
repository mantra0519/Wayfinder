import express, { type Express } from "express";
import type { Logger } from "@wayfinder/observability";
import { errorHandler, notFound } from "./middleware/errorHandler.ts";
import { requestContext } from "./middleware/requestContext.ts";
import { healthRouter, type HealthDependencies } from "./routes/health.ts";

export interface AppDependencies {
  logger: Logger;
  health: HealthDependencies;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestContext);
  app.use(express.json({ limit: "32kb" }));
  app.use("/api/v1", healthRouter(deps.health));
  app.use(notFound);
  app.use(errorHandler(deps.logger));
  return app;
}
