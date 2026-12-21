import { FakeModelClient, INTENT_EXTRACTION_V1, PromptRegistry, type ScriptedReply } from "@wayfinder/ai";
import { InMemoryTripStore } from "@wayfinder/db";
import { FixtureMapsProvider, loadFixtureDataset, SYNTHETIC_DATASET_PATH } from "@wayfinder/maps";
import { createLogger } from "@wayfinder/observability";
import { createApp, type AppDependencies } from "../src/app.ts";

// Fake model, simulated places, in-memory store: no paid API and no database in these tests.
export const NOW = new Date("2026-12-21T15:00:00Z"); // 11:30 in St. John's
const dataset = loadFixtureDataset(SYNTHETIC_DATASET_PATH);

export function testApp(options: { replies?: ScriptedReply[]; databaseUp?: boolean; overrides?: Partial<AppDependencies> } = {}) {
  const store = new InMemoryTripStore(() => NOW);
  const model = new FakeModelClient(options.replies ?? []);
  const app = createApp({
    logger: createLogger({ level: "silent" }),
    health: { checkDatabase: async () => options.databaseUp ?? true, mapsProvider: "fixture", modelProvider: "fake" },
    store,
    planner: {
      maps: new FixtureMapsProvider(dataset),
      model,
      prompt: new PromptRegistry().register(INTENT_EXTRACTION_V1),
      modelTimeoutMs: 10_000,
      registry: { sleeper: { sleep: async () => undefined } },
    },
    clock: () => NOW,
    ...options.overrides,
  });
  return { app, store, model };
}
