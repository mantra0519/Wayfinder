import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "../src/index.ts";

const ownerUrl = process.env.TEST_DATABASE_OWNER_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const migrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");
const ANN = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

describe.skipIf(!ownerUrl || !appUrl)("row-level security against a real PostgreSQL", () => {
  const database = `wayfinder_test_${Date.now()}`;
  let owner: pg.Client;
  let app: pg.Client;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`create database ${database}`);
    await admin.end();

    owner = new pg.Client({ connectionString: withDatabase(ownerUrl!, database) });
    await owner.connect();
    await applyMigrations(owner, migrations);
    await owner.query("grant app_rw to navigator_app");
    await owner.query("insert into app_user (id, display_name) values ($1, 'Ann'), ($2, 'Bob')", [ANN, BOB]);
    await owner.query("insert into trip (user_id, status) values ($1, 'planned'), ($2, 'planned')", [ANN, BOB]);

    app = new pg.Client({ connectionString: withDatabase(appUrl!, database) });
    await app.connect();
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    const admin = new pg.Client({ connectionString: ownerUrl });
    await admin.connect();
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  });

  async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
    await app.query("begin");
    try {
      await app.query("select set_config('app.user_id', $1, true)", [userId]);
      return await work();
    } finally {
      await app.query("rollback");
    }
  }

  it("shows a user only their own trips", async () => {
    const rows = await asUser(ANN, async () => (await app.query("select user_id from trip")).rows);
    expect(rows).toEqual([{ user_id: ANN }]);
  });

  it("shows nothing when no user is set", async () => {
    expect((await app.query("select count(*)::int as n from trip")).rows[0].n).toBe(0);
  });

  it("refuses to write a row for another user", async () => {
    await expect(
      asUser(ANN, () => app.query("insert into trip (user_id, status) values ($1, 'planned')", [BOB])),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot change the schema", async () => {
    await expect(app.query("create table evil (x int)")).rejects.toThrow(/permission denied/);
    await expect(app.query("drop table trip")).rejects.toThrow(/must be owner/);
  });
});
