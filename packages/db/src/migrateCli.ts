import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { applyMigrations } from "./migrations.ts";

const ownerUrl = process.env.DATABASE_OWNER_URL;
if (!ownerUrl) {
  console.error("DATABASE_OWNER_URL is not set. Migrations run as the schema owner, never as the app role.");
  process.exit(1);
}

export const migrationsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");
const client = new pg.Client({ connectionString: ownerUrl });

try {
  await client.connect();
  const applied = await applyMigrations(client, migrationsDirectory);
  for (const migration of applied) console.log(`applied ${migration.version}_${migration.name}`);
  if (applied.length === 0) console.log("database is up to date");
  await client.query("grant app_rw to navigator_app").catch(() => undefined);
} catch (error) {
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`migration failed: ${message.replace(/postgres(ql)?:\/\/\S+/g, "[redacted]")}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
