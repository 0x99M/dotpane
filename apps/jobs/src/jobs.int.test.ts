// TC-JOB-001…007 (FR-11.2, FR-10.1) against a real Postgres (Testcontainers, migrated) and Redis.
import { Writable } from 'node:stream';

import { upsertUsage, USAGE_CHUNK, USAGE_ONCE } from '@dotpane/db';
import { createTestDatabase, createUser, type TestDatabase } from '@dotpane/db/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { REDIS_TEST_IMAGE } from '../../../tooling/vitest/constants.ts';
import { runCleanup } from './cleanup.ts';
import { createLogger } from './logger.ts';
import { runBin } from './process.int.test.ts';
import { rollupMonths, runRollup, USAGE_TTL_SECONDS } from './rollup.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-15T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let t: TestDatabase;
let redis: Redis;
let redisUrl: string;

async function startRedis(): Promise<string> {
  const external = process.env['DP_TEST_REDIS_URL'];
  if (external !== undefined && external !== '') return external;
  const { GenericContainer, Wait } = await import('testcontainers');
  const c = await new GenericContainer(REDIS_TEST_IMAGE)
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
    .start();
  return `redis://${c.getHost()}:${String(c.getMappedPort(6379))}/3`;
}

beforeAll(async () => {
  t = await createTestDatabase();
  redisUrl = await startRedis();
  redis = new Redis(redisUrl);
});
afterAll(async () => {
  redis.disconnect();
  await t.destroy();
});
beforeEach(async () => {
  await redis.flushdb();
  await t.pool.query(
    'truncate proxy_logs, sessions, magic_links, audit_log, usage_monthly, alerts, oauth_clients cascade',
  );
});

function capture() {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      done();
    },
  });
  return { logger: createLogger('debug', stream), lines };
}

const count = async (table: string) =>
  Number((await t.pool.query<{ n: string }>(`select count(*) as n from ${table}`)).rows[0]?.n);

describe('cleanup (FR-11.2)', () => {
  it('TC-JOB-001 proxy logs older than 30 days go, in batches; newer ones stay', async () => {
    const user = await createUser(t.db);
    await t.pool.query(
      `insert into proxy_logs (user_id, method, host, url_template, duration_ms, created_at)
       select $1, 'GET', 'h.example.com', 'https://h.example.com/' || n, 1, $2::timestamptz
       from generate_series(1, 1050) n`,
      [user, ago(31 * DAY)],
    );
    await t.pool.query(
      `insert into proxy_logs (user_id, method, host, url_template, duration_ms, created_at)
       select $1, 'GET', 'h.example.com', 'https://h.example.com/new' || n, 1, $2::timestamptz
       from generate_series(1, 5) n`,
      [user, ago(29 * DAY)],
    );
    const { logger, lines } = capture();
    const result = await runCleanup({ db: t.db, now: NOW, batchSize: 100, logger });
    expect(result.proxyLogs).toBe(1050);
    const batches = lines.filter((l) => l['msg'] === 'batch' && l['table'] === 'proxy_logs');
    expect(batches.map((b) => b['deleted'])).toEqual([...Array<number>(10).fill(100), 50]);
    expect(await count('proxy_logs')).toBe(5);
  });

  it('TC-JOB-007 each table stops at its own share of the run, so a large one never keeps the rest from being cleaned (LR-69)', async () => {
    const user = await createUser(t.db);
    await t.pool.query(
      `insert into proxy_logs (user_id, method, host, url_template, duration_ms, created_at)
       select $1, 'GET', 'h.example.com', 'https://h.example.com/' || n, 1, $2::timestamptz
       from generate_series(1, 500) n`,
      [user, ago(31 * DAY)],
    );
    await t.pool.query(
      `insert into audit_log (user_id, action, created_at) values ($1, 'login', $2)`,
      [user, ago(366 * DAY)],
    );
    await t.pool.query(`insert into sessions (id, user_id, expires_at) values ('gone', $1, $2)`, [
      user,
      ago(60 * 1000),
    ]);
    // A clock that moves a minute every time it is read; a 10-minute run gives proxy logs
    // 4 minutes, so they stop after a few batches and the other tables are still cleaned.
    let ms = 0;
    const clock = () => (ms += 60_000);
    const { logger, lines } = capture();
    const result = await runCleanup({
      db: t.db,
      now: NOW,
      batchSize: 100,
      logger,
      budgetMs: 10 * 60_000,
      clock,
    });
    expect(result.proxyLogs).toBeGreaterThan(0);
    expect(result.proxyLogs).toBeLessThan(500);
    expect(result).toMatchObject({ sessions: 1, auditLog: 1 });
    expect(
      lines.some(
        (l) =>
          l['msg']?.toString().startsWith('cleanup time up') === true &&
          l['table'] === 'proxy_logs',
      ),
    ).toBe(true);
    // The next run carries on where this one stopped.
    const rest = await runCleanup({ db: t.db, now: NOW, batchSize: 100, logger });
    expect(result.proxyLogs + rest.proxyLogs).toBe(500);
    expect(await count('proxy_logs')).toBe(0);
  });

  it('TC-JOB-002 expired sessions, links over a day old, audit rows over a year old and alerts over 90 days old go; the rest stay', async () => {
    const user = await createUser(t.db);
    await t.pool.query(
      `insert into sessions (id, user_id, expires_at) values ('expired', $1, $2), ('live', $1, $3)`,
      [user, ago(60 * 60 * 1000), ago(-DAY)],
    );
    await t.pool.query(
      `insert into magic_links (token_hash, email, expires_at, created_at)
       values ('old', 'a@example.com', $1, $2), ('new', 'b@example.com', $3, $4)`,
      [ago(2 * DAY - 15 * 60 * 1000), ago(2 * DAY), ago(45 * 60 * 1000), ago(60 * 60 * 1000)],
    );
    await t.pool.query(
      `insert into audit_log (user_id, action, created_at) values ($1, 'login', $2), ($1, 'login', $3)`,
      [user, ago(366 * DAY), ago(300 * DAY)],
    );
    await t.pool.query(
      `insert into alerts (user_id, pane_name, canvas_name, title, created_at)
       values ($1, 'P', 'C', 'old', $2), ($1, 'P', 'C', 'new', $3)`,
      [user, ago(91 * DAY), ago(89 * DAY)],
    );
    const { logger } = capture();
    expect(await runCleanup({ db: t.db, now: NOW, batchSize: 1000, logger })).toEqual({
      proxyLogs: 0,
      sessions: 1,
      magicLinks: 1,
      auditLog: 1,
      alerts: 1,
      oauth: 0,
    });
    expect((await t.pool.query('select title from alerts')).rows).toEqual([{ title: 'new' }]);
    expect((await t.pool.query('select id from sessions')).rows).toEqual([{ id: 'live' }]);
    expect((await t.pool.query('select token_hash from magic_links')).rows).toEqual([
      { token_hash: 'new' },
    ]);
    expect(await count('audit_log')).toBe(1);
    // A second run finds nothing more.
    expect(await runCleanup({ db: t.db, now: NOW, batchSize: 1000, logger })).toEqual({
      proxyLogs: 0,
      sessions: 0,
      magicLinks: 0,
      auditLog: 0,
      alerts: 0,
      oauth: 0,
    });
  });

  it('TC-JOB-005 agents’ expired grants, codes and tokens go, and apps never granted after 30 days (LR-63)', async () => {
    const user = await createUser(t.db);
    await t.pool.query(
      `insert into oauth_clients (id, name, redirect_uris, created_at) values
       ('dpc_used', 'Used', $3, $1), ('dpc_idle', 'Idle', $3, $1), ('dpc_fresh', 'Fresh', $3, $2)`,
      [ago(40 * DAY), ago(5 * DAY), JSON.stringify(['https://agent.example/cb'])],
    );
    const grant = async (client: string, expires: string) =>
      (
        await t.pool.query<{ id: string }>(
          `insert into oauth_grants (user_id, client_id, scope, resource, expires_at)
           values ($1, $2, 'read', 'https://app.example/v1/mcp', $3) returning id`,
          [user, client, expires],
        )
      ).rows[0]?.id ?? '';
    const live = await grant('dpc_used', ago(-DAY));
    const ended = await grant('dpc_fresh', ago(DAY));
    await t.pool.query(
      `insert into oauth_codes (code_hash, grant_id, redirect_uri, code_challenge, expires_at) values
       ('code-old', $1, 'https://x', 'c', $2), ('code-new', $1, 'https://x', 'c', $3)`,
      [live, ago(60 * 1000), ago(-60 * 1000)],
    );
    await t.pool.query(
      `insert into oauth_tokens (token_hash, grant_id, kind, expires_at) values
       ('tok-old', $1, 'access', $2), ('tok-new', $1, 'refresh', $3), ('tok-ended', $4, 'refresh', $3)`,
      [live, ago(60 * 1000), ago(-DAY), ended],
    );
    const { logger } = capture();
    // The ended grant with its token, one code, one token, and the idle app.
    expect((await runCleanup({ db: t.db, now: NOW, batchSize: 1000, logger })).oauth).toBe(4);
    expect((await t.pool.query('select id from oauth_clients order by id')).rows).toEqual([
      { id: 'dpc_fresh' },
      { id: 'dpc_used' },
    ]);
    expect((await t.pool.query('select id from oauth_grants')).rows).toEqual([{ id: live }]);
    expect((await t.pool.query('select code_hash from oauth_codes')).rows).toEqual([
      { code_hash: 'code-new' },
    ]);
    expect((await t.pool.query('select token_hash from oauth_tokens')).rows).toEqual([
      { token_hash: 'tok-new' },
    ]);
    expect((await runCleanup({ db: t.db, now: NOW, batchSize: 1000, logger })).oauth).toBe(0);
  });
});

describe('usage rollup (FR-10.1)', () => {
  it('TC-JOB-006 usage for more users than one statement can hold is written in chunks (LR-69)', async () => {
    const n = 2 * USAGE_CHUNK + 500;
    const ids = (
      await t.pool.query<{ id: string }>(
        `insert into users (id, email) select gen_random_uuid(), 'many-' || g || '@example.com'
         from generate_series(1, $1) g returning id`,
        [n],
      )
    ).rows.map((r) => r.id);
    const rows = [
      ...ids.map((userId) => ({ userId, month: '2026-11-01', proxyCalls: 3, cacheHits: 1 })),
      // A user that no longer exists is skipped (OQ-03).
      {
        userId: '01930000-0000-7000-8000-0000000000ff',
        month: '2026-11-01',
        proxyCalls: 1,
        cacheHits: 0,
      },
    ];
    expect(await upsertUsage(t.db, rows)).toBe(n);
    expect(await count('usage_monthly')).toBe(n);
    // Again: the same values, nothing added.
    expect(await upsertUsage(t.db, rows)).toBe(n);
    expect(
      (await t.pool.query<{ s: string }>('select sum(proxy_calls) as s from usage_monthly')).rows[0]
        ?.s,
    ).toBe(String(3 * n));
    await t.pool.query("delete from users where email like 'many-%'");
  });

  it('TC-JOB-003 this and last month are upserted with exact values; a second run is identical', async () => {
    const a = await createUser(t.db);
    const gone = '01930000-0000-7000-8000-00000000dead';
    const [now, previous] = rollupMonths(NOW);
    await redis.mset(
      `usage:${a}:${now.compact}`,
      '42',
      `usage-hits:${a}:${now.compact}`,
      '7',
      `usage:${a}:${previous.compact}`,
      '100',
      `usage:${a}:202608`,
      '999', // older than last month: not rolled up
      `usage:${gone}:${now.compact}`,
      '5', // the account was deleted (OQ-03)
    );
    const rows = async () =>
      (
        await t.pool.query<Record<string, unknown>>(
          `select user_id, to_char(month, 'YYYY-MM-DD') as month, proxy_calls, cache_hits
           from usage_monthly order by month`,
        )
      ).rows;
    expect(await runRollup({ db: t.db, redis, now: NOW })).toEqual({ rows: 2, restored: 0 });
    const first = await rows();
    expect(first).toEqual([
      { user_id: a, month: previous.firstDay, proxy_calls: 100, cache_hits: 0 },
      { user_id: a, month: now.firstDay, proxy_calls: 42, cache_hits: 7 },
    ]);
    await runRollup({ db: t.db, redis, now: NOW });
    expect(await rows()).toEqual(first);
    // Counters keep growing: the row takes the new value, it is not added to.
    await redis.set(`usage:${a}:${now.compact}`, '50');
    await runRollup({ db: t.db, redis, now: NOW });
    expect((await rows())[1]).toMatchObject({ proxy_calls: 50, cache_hits: 7 });
  });

  it('TC-JOB-008 Redis lost the counters: the rows are never lowered, and the counters get them back, with the calls made since (LR-49)', async () => {
    const a = await createUser(t.db);
    const b = await createUser(t.db);
    const [now] = rollupMonths(NOW);
    await redis.mset(`usage:${a}:${now.compact}`, '1000', `usage-hits:${a}:${now.compact}`, '40');
    await redis.set(`usage:${b}:${now.compact}`, '3');
    await runRollup({ db: t.db, redis, now: NOW });
    // Redis is lost; afterwards a makes 5 calls and b none.
    await redis.flushdb();
    await redis.set(`usage:${a}:${now.compact}`, '5');
    expect(await runRollup({ db: t.db, redis, now: NOW })).toEqual({ rows: 2, restored: 2 });
    expect(await redis.mget(`usage:${a}:${now.compact}`, `usage-hits:${a}:${now.compact}`)).toEqual(
      ['1005', '40'],
    );
    expect(await redis.get(`usage:${b}:${now.compact}`)).toBe('3');
    expect(await redis.ttl(`usage:${b}:${now.compact}`)).toBeGreaterThan(0);
    const calls = async () =>
      (
        await t.pool.query<{ user_id: string; proxy_calls: number }>(
          'select user_id, proxy_calls from usage_monthly where user_id = any($1) order by proxy_calls',
          [[a, b]],
        )
      ).rows;
    expect(await calls()).toEqual([
      { user_id: b, proxy_calls: 3 },
      { user_id: a, proxy_calls: 1005 },
    ]);
    // Nothing more to restore; the same again.
    expect(await runRollup({ db: t.db, redis, now: NOW })).toEqual({ rows: 2, restored: 0 });
    expect(await redis.get(`usage:${a}:${now.compact}`)).toBe('1005');
    // A row is never written lower, even by a counter that dropped.
    await redis.set(`usage:${b}:${now.compact}`, '1');
    await upsertUsage(t.db, [{ userId: b, month: now.firstDay, proxyCalls: 1, cacheHits: 0 }]);
    expect((await calls())[0]).toEqual({ user_id: b, proxy_calls: 3 });
  });

  it('TC-JOB-009 the calls Free gets once are saved and put back like a month’s, and kept for years (OQ-136)', async () => {
    const a = await createUser(t.db);
    const once = `usage:${a}:${USAGE_ONCE.compact}`;
    await redis.set(once, '9000');
    await runRollup({ db: t.db, redis, now: NOW });
    const saved = async () =>
      (
        await t.pool.query<{ month: string; proxy_calls: number }>(
          "select to_char(month, 'YYYY-MM-DD') as month, proxy_calls from usage_monthly where user_id = $1",
          [a],
        )
      ).rows;
    expect(await saved()).toEqual([{ month: USAGE_ONCE.firstDay, proxy_calls: 9000 }]);
    // Redis is lost, and 20 more calls are made before the next run: nobody gets a fresh 10,000.
    await redis.flushdb();
    await redis.set(once, '20');
    await runRollup({ db: t.db, redis, now: NOW });
    expect(await redis.get(once)).toBe('9020');
    expect(await redis.ttl(once)).toBeGreaterThan(USAGE_TTL_SECONDS);
    expect(await saved()).toEqual([{ month: USAGE_ONCE.firstDay, proxy_calls: 9020 }]);
    // A later month's run still carries it.
    await runRollup({ db: t.db, redis, now: new Date(NOW.getTime() + 90 * 86_400_000) });
    expect(await redis.get(once)).toBe('9020');
  });
});

describe('TC-JOB-004 each job runs once as a process and exits (with a database)', () => {
  it('cleanup and rollup exit 0 when done', async () => {
    const databaseUrl = t.url;
    const cleanup = await runBin('cleanup', { DATABASE_URL: databaseUrl });
    expect(cleanup.code, cleanup.out).toBe(0);
    expect(cleanup.out).toContain('"msg":"job done"');
    const rollup = await runBin('rollup', { DATABASE_URL: databaseUrl, REDIS_URL: redisUrl });
    expect(rollup.code, rollup.out).toBe(0);
    expect(rollup.out).not.toContain('hunter2');
  });
});
