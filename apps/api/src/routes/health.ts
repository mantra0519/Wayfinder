import { Router } from "express";

export interface HealthDependencies {
  checkDatabase: () => Promise<boolean>;
  mapsProvider: string;
  modelProvider: string;
}

export function healthRouter(deps: HealthDependencies): Router {
  const router = Router();
  router.get("/health", async (_req, res) => {
    const database = await deps.checkDatabase().catch(() => false);
    res.status(database ? 200 : 503).json({
      status: database ? "ok" : "degraded",
      checks: { database },
      providers: { maps: deps.mapsProvider, model: deps.modelProvider },
    });
  });
  return router;
}
