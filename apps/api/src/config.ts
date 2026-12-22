import { z } from "zod";

const ConfigSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// URL").optional(),
  STORE: z.enum(["postgres", "memory"]).default("postgres"),
  GOOGLE_MAPS_API_KEY: z.string().min(20).optional(),
  GROQ_API_KEY: z.string().min(20).optional(),
  MAPS_PROVIDER: z.enum(["google", "fixture"]).default("fixture"),
  MODEL_PROVIDER: z.enum(["groq", "openai_compatible", "fake"]).default("fake"),
  /** "simulated" turns on the made-up closure feed for the demo; every report it gives is labelled simulated. */
  DISRUPTION_FEED: z.enum(["none", "simulated"]).default("none"),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(10_000),
});

export type Config = z.infer<typeof ConfigSchema> & {
  mapsProvider: "google" | "fixture";
  modelProvider: "groq" | "openai_compatible" | "fake";
};

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));
  }
  const config = parsed.data;
  const problems: string[] = [];
  if (config.STORE === "postgres" && !config.DATABASE_URL) {
    problems.push("DATABASE_URL: required when STORE=postgres");
  }
  if (config.NODE_ENV === "production" && config.STORE === "memory") {
    problems.push("STORE: the in-memory store loses every trip on restart; use postgres in production");
  }
  if (config.MAPS_PROVIDER === "google" && !config.GOOGLE_MAPS_API_KEY) {
    problems.push("GOOGLE_MAPS_API_KEY: required when MAPS_PROVIDER=google");
  }
  if (config.MODEL_PROVIDER === "groq" && !config.GROQ_API_KEY) {
    problems.push("GROQ_API_KEY: required when MODEL_PROVIDER=groq");
  }
  if (config.NODE_ENV === "production" && config.MODEL_PROVIDER === "fake") {
    problems.push("MODEL_PROVIDER: the fake model is for tests and demos, not production");
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return { ...config, mapsProvider: config.MAPS_PROVIDER, modelProvider: config.MODEL_PROVIDER };
}
