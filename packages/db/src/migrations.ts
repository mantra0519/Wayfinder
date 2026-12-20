import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export interface Migration {
  version: string;
  name: string;
  sql: string;
  checksum: string;
}

const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export function parseMigrationFileName(fileName: string): { version: string; name: string } | null {
  const match = MIGRATION_FILE.exec(fileName);
  return match ? { version: match[1]!, name: match[2]! } : null;
}

export async function loadMigrations(directory: string): Promise<Migration[]> {
  const files = (await readdir(directory)).filter((file) => file.endsWith(".sql")).sort();
  const migrations: Migration[] = [];
  for (const file of files) {
    const parsed = parseMigrationFileName(file);
    if (!parsed) throw new Error(`Migration file name must look like 0001_name.sql: ${file}`);
    const sql = await readFile(path.join(directory, file), "utf8");
    migrations.push({ ...parsed, sql, checksum: createHash("sha256").update(sql).digest("hex") });
  }
  const versions = migrations.map((m) => m.version);
  if (new Set(versions).size !== versions.length) throw new Error("Two migrations share a version number");
  return migrations;
}

export interface AppliedMigration {
  version: string;
  checksum: string;
}

export function pendingMigrations(all: Migration[], applied: AppliedMigration[]): Migration[] {
  const appliedByVersion = new Map(applied.map((m) => [m.version, m.checksum]));
  for (const migration of all) {
    const checksum = appliedByVersion.get(migration.version);
    if (checksum && checksum !== migration.checksum) {
      throw new Error(`Migration ${migration.version}_${migration.name} was edited after it was applied`);
    }
  }
  return all.filter((m) => !appliedByVersion.has(m.version));
}

export interface SqlClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export async function applyMigrations(client: SqlClient, directory: string): Promise<Migration[]> {
  await client.query(`create table if not exists schema_migration (
    version text primary key, name text not null, checksum text not null, applied_at timestamptz not null default now())`);
  const applied = (await client.query("select version, checksum from schema_migration")).rows;
  const pending = pendingMigrations(await loadMigrations(directory), applied);
  for (const migration of pending) {
    await client.query("begin");
    try {
      await client.query(migration.sql);
      await client.query("insert into schema_migration (version, name, checksum) values ($1, $2, $3)", [
        migration.version,
        migration.name,
        migration.checksum,
      ]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
  return pending;
}
