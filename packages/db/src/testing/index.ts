// Test databases (TEST-PLAN §6.6, OQ-45). One Postgres server per worker: DP_TEST_POSTGRES_URL
// if set (e.g. the Railway dev Postgres), otherwise a Testcontainers postgres:18. The schema is
// migrated once into a template database; each test file gets a fresh clone, dropped afterwards.
import { sha256Hex } from '@dotpane/crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

import { type DbHandle, MIGRATIONS_FOLDER, createDb, migrateDb } from '../client.ts';

export const POSTGRES_TEST_IMAGE =
  'postgres:18.6-alpine@sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395';
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

let server: Promise<string> | undefined;

async function startServer(): Promise<string> {
  const external = process.env['DP_TEST_POSTGRES_URL'];
  if (external !== undefined && external !== '') return external;
  const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
  const container = await new PostgreSqlContainer(POSTGRES_TEST_IMAGE).start();
  return container.getConnectionUri();
}

/** Connection string for the server's maintenance database with another database name. */
export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

function migrationsHash(): string {
  const files = readdirSync(MIGRATIONS_FOLDER, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.sql') || f.endsWith('_journal.json'))
    .sort();
  return sha256Hex(
    files.map((f) => `${f}\n${readFileSync(join(MIGRATIONS_FOLDER, f), 'utf8')}`).join('\n'),
  ).slice(0, 12);
}

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

async function withAdmin<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // Serialise template creation and cloning across workers and parallel CI jobs.
    await client.query('select pg_advisory_lock(727001)');
    return await fn(client);
  } finally {
    await client.query('select pg_advisory_unlock(727001)').catch(() => undefined);
    await client.end();
  }
}

async function ensureTemplate(url: string, template: string): Promise<void> {
  await withAdmin(url, async (admin) => {
    const exists = await admin.query('select 1 from pg_database where datname = $1', [template]);
    if (exists.rowCount === 1) return;
    await admin.query(`create database ${ident(template)}`);
    const handle = createDb(withDatabase(url, template), { max: 1 });
    try {
      await migrateDb(handle.db);
    } finally {
      await handle.close();
    }
  });
}

async function sweepStale(admin: pg.Client): Promise<void> {
  const rows = await admin.query<{ datname: string }>(
    "select datname from pg_database where datname like 'dp_t_%'",
  );
  for (const { datname } of rows.rows) {
    const born = Number.parseInt(datname.split('_')[2] ?? '', 36);
    if (Number.isFinite(born) && Date.now() - born > STALE_AFTER_MS) {
      await admin.query(`drop database if exists ${ident(datname)} with (force)`);
    }
  }
}

export interface TestDatabase extends DbHandle {
  url: string;
  name: string;
  /** Drops the database. Call in afterAll. */
  destroy: () => Promise<void>;
}

/** A fresh, migrated database for one test file. */
export async function createTestDatabase(): Promise<TestDatabase> {
  server ??= startServer();
  const url = await server;
  const template = `dp_tpl_${migrationsHash()}`;
  await ensureTemplate(url, template);
  const name = `dp_t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await withAdmin(url, async (admin) => {
    await sweepStale(admin);
    await admin.query(`create database ${ident(name)} template ${ident(template)}`);
  });
  const dbUrl = withDatabase(url, name);
  const handle = createDb(dbUrl, { max: 5 });
  return {
    ...handle,
    url: dbUrl,
    name,
    destroy: async () => {
      await handle.close();
      await withAdmin(url, async (admin) => {
        await admin.query(`drop database if exists ${ident(name)} with (force)`);
      });
    },
  };
}

/** For migration tests: an empty database (no template), dropped by destroy(). */
export async function createEmptyDatabase(): Promise<TestDatabase> {
  server ??= startServer();
  const url = await server;
  const name = `dp_t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await withAdmin(url, async (admin) => {
    await admin.query(`create database ${ident(name)}`);
  });
  const dbUrl = withDatabase(url, name);
  const handle = createDb(dbUrl, { max: 2 });
  return {
    ...handle,
    url: dbUrl,
    name,
    destroy: async () => {
      await handle.close();
      await withAdmin(url, async (admin) => {
        await admin.query(`drop database if exists ${ident(name)} with (force)`);
      });
    },
  };
}
export * from './factories.ts';
