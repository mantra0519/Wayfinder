import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe } from "vitest";
import { applyMigrations } from "../src/migrations.ts";
import { createPool, PgTripStore } from "../src/pgStore.ts";
import { storeContract } from "./storeContract.ts";

const ownerUrl = process.env.TEST_DATABASE_OWNER_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

describe.skipIf(!ownerUrl || !appUrl)("PgTripStore against a real PostgreSQL", () => {
  const database = `wayfinder_store_${Date.now()}`;
  let pool: pg.Pool;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`create database ${database}`);
    await admin.end();
    const owner = new pg.Client({ connectionString: withDatabase(ownerUrl!, database) });
    await owner.connect();
    await applyMigrations(owner, migrations);
    await owner.query("grant app_rw to navigator_app");
    await owner.end();
    // The store connects as the least-privilege app login, so row security is really in force.
    pool = createPool(withDatabase(appUrl!, database));
  });

  afterAll(async () => {
    await pool?.end();
    const admin = new pg.Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  });

  storeContract("PgTripStore", () => new PgTripStore(pool));
});
