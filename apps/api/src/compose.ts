import {
  BudgetedModelClient,
  DEFAULT_LIMITS,
  FakeModelClient,
  GROQ_DEFAULT_MODEL,
  GROQ_PRICES,
  INTENT_EXTRACTION_V2,
  OpenAiCompatibleClient,
  PromptRegistry,
  type ModelClient,
  type TurnDeps,
} from "@wayfinder/ai";
import { createPool, InMemoryTripStore, PgTripStore, type TripStore } from "@wayfinder/db";
import {
  DEFAULT_MAPS_RESILIENCE,
  FixtureDisruptionFeed,
  FixtureMapsProvider,
  GoogleMapsProvider,
  loadFixtureDataset,
  ResilientMapsProvider,
  SYNTHETIC_DATASET_PATH,
  type MapsProvider,
} from "@wayfinder/maps";
import type { Logger } from "@wayfinder/observability";
import type { AppDependencies } from "./app.ts";
import type { Config } from "./config.ts";

/** The composition root: the one place that picks real adapters from the validated config. */
export function composeDependencies(config: Config, logger: Logger): AppDependencies & { close: () => Promise<void> } {
  const pool = config.STORE === "postgres" ? createPool(config.DATABASE_URL!) : null;
  const store: TripStore = pool ? new PgTripStore(pool) : new InMemoryTripStore();
  const planner: TurnDeps = {
    maps: mapsProvider(config, logger),
    model: modelClient(config),
    prompt: new PromptRegistry().register(INTENT_EXTRACTION_V2), // the best version in evals/results.md
    modelTimeoutMs: config.AI_TIMEOUT_MS,
    ...(config.DISRUPTION_FEED === "simulated" ? { disruptions: new FixtureDisruptionFeed() } : {}),
  };
  if (config.modelProvider === "fake") {
    logger.warn("MODEL_PROVIDER=fake: every request falls back to manual entry. Use groq for real requests.");
  }
  return {
    logger,
    store,
    planner,
    demoSignIn: config.NODE_ENV !== "production",
    health: { checkDatabase: () => store.checkHealth(), mapsProvider: config.mapsProvider, modelProvider: config.modelProvider, store: config.STORE },
    close: async () => {
      await pool?.end();
    },
  };
}

function mapsProvider(config: Config, logger: Logger): MapsProvider {
  if (config.mapsProvider === "fixture") return new FixtureMapsProvider(loadFixtureDataset(SYNTHETIC_DATASET_PATH));
  // The tool registry already retries once, so the adapter only adds a timeout and a circuit breaker.
  return new ResilientMapsProvider(new GoogleMapsProvider({ apiKey: config.GOOGLE_MAPS_API_KEY!, regionCode: "CA" }), {
    ...DEFAULT_MAPS_RESILIENCE,
    retry: { ...DEFAULT_MAPS_RESILIENCE.retry, maxAttempts: 1 },
    onAttemptFailed: (operation, report) =>
      logger.warn({ operation, attempt: report.attempt, willRetry: report.willRetry, reason: report.error instanceof Error ? report.error.message : "unknown" }, "maps call failed"),
  });
}

function modelClient(config: Config): ModelClient {
  switch (config.modelProvider) {
    case "fake":
      return new FakeModelClient([]);
    case "groq":
      return new BudgetedModelClient(
        new OpenAiCompatibleClient({ apiKey: config.GROQ_API_KEY!, reasoningEffort: "low" }),
        GROQ_PRICES[GROQ_DEFAULT_MODEL]!,
        DEFAULT_LIMITS,
      );
    case "openai_compatible":
      throw new Error("MODEL_PROVIDER=openai_compatible is not wired in this build; use groq or fake");
  }
}
