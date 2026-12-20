import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";

const base = { DATABASE_URL: "postgres://app:secret@localhost:5432/navigator" };

describe("loadConfig", () => {
  it("applies safe defaults: fixture maps, fake model, 10 second AI timeout", () => {
    const config = loadConfig(base);
    expect(config.mapsProvider).toBe("fixture");
    expect(config.modelProvider).toBe("fake");
    expect(config.AI_TIMEOUT_MS).toBe(10_000);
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

  it("refuses the fake model in production", () => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production" })).toThrow(/fake model/);
  });
});
