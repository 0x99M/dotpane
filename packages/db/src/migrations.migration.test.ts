// TC-DB-001…003 (TEST-PLAN §3.20). Each test gets an empty database.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER, migrateDb } from './client.ts';
import { createEmptyDatabase } from './testing/index.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const EXPECTED_TABLES = [
  'access_tokens',
  'alerts',
  'audit_log',
  'billing',
  'canvas_shares',
  'canvases',
  'instance_secret_bindings',
  'instance_storage',
  'instances',
  'invites',
  'key_redemptions',
  'license_key_listings',
  'license_keys',
  'listing_pictures',
  'listing_reports',
  'listing_versions',
  'listings',
  'magic_links',
  'oauth_clients',
  'oauth_codes',
  'oauth_grants',
  'oauth_tokens',
  'pane_versions',
  'panes',
  'people_share_emails',
  'people_share_groups',
  'people_shares',
  'plan_grants',
  'preview_bindings',
  'proxy_logs',
  'referral_codes',
  'referral_rewards',
  'referrals',
  'secrets',
  'seller_profiles',
  'sessions',
  'share_group_members',
  'share_groups',
  'share_viewer_keys',
  'share_viewers',
  'usage_monthly',
  'users',
  'wall_draws',
  'wall_panes',
  'wall_reports',
  'wall_stats',
];

async function tables(db: Awaited<ReturnType<typeof createEmptyDatabase>>) {
  const r = await db.pool.query<{ t: string }>(
    "select table_name as t from information_schema.tables where table_schema = 'public' order by 1",
  );
  return r.rows.map((x) => x.t);
}

async function schemaFingerprint(db: Awaited<ReturnType<typeof createEmptyDatabase>>) {
  const r = await db.pool.query<{ f: string }>(`
    select string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, ''), '|' order by table_name, column_name) as f
    from information_schema.columns where table_schema = 'public'`);
  const c = await db.pool.query<{ f: string }>(
    "select string_agg(conname || ':' || pg_get_constraintdef(oid), '|' order by conname) as f from pg_constraint where connamespace = 'public'::regnamespace",
  );
  return `${r.rows[0]?.f ?? ''}#${c.rows[0]?.f ?? ''}`;
}

async function appliedCount(db: Awaited<ReturnType<typeof createEmptyDatabase>>) {
  const r = await db.pool.query<{ n: number }>(
    'select count(*)::int as n from drizzle.__drizzle_migrations',
  );
  return r.rows[0]?.n ?? 0;
}

describe('migrations (TEST-PLAN §3.20)', () => {
  it('TC-DB-001 applies cleanly on an empty database and the schema has no drift', async () => {
    const db = await createEmptyDatabase();
    try {
      await migrateDb(db.db);
      expect(await tables(db)).toEqual(EXPECTED_TABLES);
    } finally {
      await db.destroy();
    }
    // Drift: generating from src/schema.ts into a copy of the migrations must produce nothing new.
    // drizzle-kit only handles a relative --out path, so the copy lives inside the package (gitignored).
    const tmp = mkdtempSync(join(PKG, '.drift-'));
    try {
      cpSync(MIGRATIONS_FOLDER, tmp, { recursive: true });
      const before = readdirSync(tmp).sort();
      const out = spawnSync(
        'pnpm',
        [
          'exec',
          'drizzle-kit',
          'generate',
          '--dialect',
          'postgresql',
          '--schema',
          './src/schema.ts',
          '--out',
          relative(PKG, tmp),
          '--name',
          'drift_probe',
        ],
        { cwd: PKG, encoding: 'utf8' },
      );
      expect(out.status, out.stderr).toBe(0);
      expect(readdirSync(tmp).sort()).toEqual(before);
      expect(out.stdout).toMatch(/No schema changes/i);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    // A fresh database plus a spawned drizzle-kit: 15-27 s on a loaded machine, against the
    // project's 30 s default. Same steps and assertions, more time.
  }, 120_000);

  it('TC-DB-002 upgrades from the previous release schema with its seed data intact', async () => {
    // OQ-25: until the first release tag exists the previous schema is the empty database.
    let previousFolder: string | undefined;
    const tag = spawnSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], {
      cwd: PKG,
      encoding: 'utf8',
    });
    const tmp = mkdtempSync(join(tmpdir(), 'dp-prev-'));
    if (tag.status === 0) {
      const ref = tag.stdout.trim();
      const archive = execFileSync('git', ['archive', ref, 'migrations'], { cwd: PKG });
      execFileSync('tar', ['-x', '-C', tmp], { input: archive });
      previousFolder = join(tmp, 'migrations');
    }
    const db = await createEmptyDatabase();
    try {
      // Rows inserted under the previous schema that survive the upgrade (none without a release).
      let preserved = 0;
      if (previousFolder === undefined) {
        // OQ-25: no release yet, so the previous schema is the empty database: nothing to keep.
        await migrateDb(db.db);
      } else {
        const { migrate } = await import('drizzle-orm/node-postgres/migrator');
        await migrate(db.db, { migrationsFolder: previousFolder });
        await db.pool.query("insert into users (email) values ('prev@e2e.dotpane.test')");
        await migrateDb(db.db);
        const r = await db.pool.query<{ n: number }>(
          "select count(*)::int as n from users where email = 'prev@e2e.dotpane.test'",
        );
        preserved = r.rows[0]?.n ?? 0;
      }
      expect(preserved).toBe(previousFolder === undefined ? 0 : 1);
      expect(await tables(db)).toEqual(EXPECTED_TABLES);
    } finally {
      await db.destroy();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('TC-DB-003 re-running migrations is a no-op', async () => {
    const db = await createEmptyDatabase();
    try {
      await migrateDb(db.db);
      const count = await appliedCount(db);
      const fingerprint = await schemaFingerprint(db);
      await migrateDb(db.db);
      expect(await appliedCount(db)).toBe(count);
      expect(await schemaFingerprint(db)).toBe(fingerprint);
    } finally {
      await db.destroy();
    }
  });

  it('TC-DB-007 the Free plan migration keeps Pro for every account and invite before it (FR-12.7)', async () => {
    // The migrations up to 0005, then rows, then 0006.
    const tmp = mkdtempSync(join(tmpdir(), 'dp-0005-'));
    const db = await createEmptyDatabase();
    try {
      cpSync(MIGRATIONS_FOLDER, tmp, { recursive: true });
      const journalFile = join(tmp, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as {
        entries: { tag: string }[];
      };
      const at = journal.entries.findIndex((e) => e.tag === '0006_plan_grants');
      expect(at).toBeGreaterThan(0);
      journal.entries = journal.entries.slice(0, at);
      writeFileSync(journalFile, JSON.stringify(journal));
      const { migrate } = await import('drizzle-orm/node-postgres/migrator');
      await migrate(db.db, { migrationsFolder: tmp });
      await db.pool.query(
        "insert into users (email) values ('old@e2e.dotpane.test'), ('both@e2e.dotpane.test')",
      );
      await db.pool.query(
        "insert into invites (email) values ('invited@e2e.dotpane.test'), ('both@e2e.dotpane.test')",
      );
      await migrateDb(db.db);
      const grants = await db.pool.query<{ email: string; plan: string }>(
        'select email, plan from plan_grants order by email',
      );
      expect(grants.rows).toEqual([
        { email: 'both@e2e.dotpane.test', plan: 'pro' },
        { email: 'invited@e2e.dotpane.test', plan: 'pro' },
        { email: 'old@e2e.dotpane.test', plan: 'pro' },
      ]);
      // An account made after it gets no grant: it starts on Free.
      await db.pool.query("insert into users (email) values ('new@e2e.dotpane.test')");
      const after = await db.pool.query<{ n: number }>(
        "select count(*)::int as n from plan_grants where email = 'new@e2e.dotpane.test'",
      );
      expect(after.rows[0]?.n).toBe(0);
    } finally {
      await db.destroy();
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 120_000);
});
