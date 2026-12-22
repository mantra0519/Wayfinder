import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadMigrations, parseMigrationFileName, pendingMigrations } from "../src/index.ts";

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

describe("migrations", () => {
  it("parses versioned file names and rejects others", () => {
    expect(parseMigrationFileName("0001_schema.sql")).toEqual({ version: "0001", name: "schema" });
    expect(parseMigrationFileName("schema.sql")).toBeNull();
  });

  it("loads the repository's migrations in order", async () => {
    const migrations = await loadMigrations(directory);
    expect(migrations.map((m) => m.version)).toEqual(["0001", "0002", "0003", "0004"]);
  });

  it("returns only migrations not yet applied", async () => {
    const all = await loadMigrations(directory);
    const pending = pendingMigrations(all, [{ version: "0001", checksum: all[0]!.checksum }]);
    expect(pending.map((m) => m.version)).toEqual(["0002", "0003", "0004"]);
  });

  it("refuses to continue when an applied migration was edited", async () => {
    const all = await loadMigrations(directory);
    expect(() => pendingMigrations(all, [{ version: "0001", checksum: "edited" }])).toThrow(/edited after it was applied/);
  });
});
