import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";

const base = { DATABASE_URL: "postgres://app:secret@localhost:5432/navigator" };

describe("loadConfig", () => {
  it("applies safe defaults: fixture maps, fake model, 10 second AI timeout", () => {
    const config = loadConfig(base);
    expect(config.mapsProvider).toBe("fixture");
    expect(config.modelProvider).toBe("fake");
    expect(config.AI_TIMEOUT_MS).toBe(10_000);
    expect(config.DISRUPTION_FEED).toBe("none"); // no made-up closures unless asked for
    expect(loadConfig({ ...base, DISRUPTION_FEED: "simulated" }).DISRUPTION_FEED).toBe("simulated");
  });

  it("fails at startup, not on the first request, when a provider's key is missing", () => {
    expect(() => loadConfig({ ...base, MAPS_PROVIDER: "google" })).toThrow(ConfigError);
  });

  it("never echoes secret values in the error", () => {
    try {
      loadConfig({ DATABASE_URL: "mysql://root:hunter2@db/x" });
      expect.unreachable();
    } catch (error) {
      expect(String((error as Error).message)).not.toContain("hunter2");
    }
  });

  it("needs a database URL for the postgres store but not for the memory store", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL: required when STORE=postgres/);
    expect(loadConfig({ STORE: "memory" }).STORE).toBe("memory");
  });

  it("refuses the memory store in production", () => {
    expect(() => loadConfig({ ...base, STORE: "memory", NODE_ENV: "production", MODEL_PROVIDER: "groq", GROQ_API_KEY: "x".repeat(24) })).toThrow(
      /in-memory store/,
    );
  });

  it("refuses the fake model in production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production" })).toThrow(/fake model/);
  });
});
