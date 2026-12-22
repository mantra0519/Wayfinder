import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "../src/migrations.ts";
import { createPool, PgTripStore } from "../src/pgStore.ts";
import { sampleIntent, sampleProposal, storeContract } from "./storeContract.ts";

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
  let owner: pg.Client;
  let oldProposalId: string;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`create database ${database}`);
    await admin.end();
    owner = new pg.Client({ connectionString: withDatabase(ownerUrl!, database) });
    await owner.connect();
    oldProposalId = await seedBeforeRetention(owner);
    await applyMigrations(owner, migrations);
    await owner.query("grant app_rw to navigator_app");
    // The store connects as the least-privilege app login, so row security is really in force.
    pool = createPool(withDatabase(appUrl!, database));
  });

  afterAll(async () => {
    await pool?.end();
    await owner?.end();
    const admin = new pg.Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  });

  const storedOrigin = async (id: string) => (await owner.query("select plan->'origin' as origin from plan_proposal where id = $1", [id])).rows[0].origin;

  it("rounds the start in proposals saved before the retention migration", async () => {
    expect(await storedOrigin(oldProposalId)).toEqual({ lat: 47.565, lng: -52.71 });
  });

  it("stores only a rounded start for a new proposal", async () => {
    const store = new PgTripStore(pool);
    const { userId } = await store.createDemoUser("Ann", new Date());
    const id = await store.saveProposal(userId, { proposal: sampleProposal, intent: sampleIntent, origin: { lat: 47.565123, lng: -52.710456 }, expiresAt: new Date(Date.now() + 60_000) });
    expect(await storedOrigin(id)).toEqual({ lat: 47.565, lng: -52.71 });
  });

  storeContract("PgTripStore", () => new PgTripStore(pool));
});

/** Applies the migrations up to 0003 and saves a proposal the old way, with the exact start. */
async function seedBeforeRetention(owner: pg.Client): Promise<string> {
  const before = await mkdtemp(path.join(tmpdir(), "wayfinder-migrations-"));
  try {
    for (const file of await readdir(migrations)) if (file < "0004") await copyFile(path.join(migrations, file), path.join(before, file));
    await applyMigrations(owner, before);
  } finally {
    await rm(before, { recursive: true });
  }
  const user = await owner.query("insert into app_user (display_name) values ('Before') returning id");
  const saved = await owner.query(
    "insert into plan_proposal (user_id, status, plan, expires_at) values ($1, 'pending', $2, now() + interval '1 hour') returning id",
    [user.rows[0].id, { origin: { lat: 47.565123, lng: -52.710456 } }],
  );
  return saved.rows[0].id;
}
