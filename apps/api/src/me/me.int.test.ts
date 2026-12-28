// TEST-PLAN §3.5: GET /me, limit overrides and account deletion (FR-01.5, OQ-03, FR-10.2).
import { sha256Hex } from '@dotpane/crypto';
import { ACCOUNT_LOG_BATCH, schema } from '@dotpane/db';
import { createWorld } from '@dotpane/db/testing';
import { MeResponseSchema } from '@dotpane/shared';
import { getTableName, is, sql } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createTestApi,
  email,
  setCookies,
  disconnectRedis,
  reconnectRedis,
  type TestApi,
} from '../testing/harness.ts';
import { utcMonth } from './account.service.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

describe('GET /me', () => {
  it('TC-AU-029 returns the user, limits, usage and last canvas, and nothing secret', async () => {
    const address = email('me');
    const s = await t.signIn(address);
    const world = await createWorld(t.database.db, s.userId);
    await t.database.db.execute(
      sql`update users set last_canvas_id = ${world.canvas.id}, wrapped_dek = 'wrapped', kms_key_id = 'k' where id = ${s.userId}`,
    );
    const month = utcMonth(t.clock.now());
    await t.redis.set(`usage:${s.userId}:${month.compact}`, '7');
    const res = await t.request('GET', '/v1/me', { cookie: s.cookie });
    expect(res.statusCode).toBe(200);
    const body = MeResponseSchema.parse(res.json());
    expect(body).toEqual({
      user: { id: s.userId, email: address, name: null, avatarUrl: null, githubLinked: false },
      lastCanvasId: world.canvas.id,
      // On Pro (the harness's grant, FR-12.7): the configured limits.
      plan: 'pro',
      limits: {
        minRefreshSeconds: 15,
        proxyMonthly: 100_000,
        proxyPerMinute: 60,
        canvasesPerUser: 20,
        panesPerUser: 100,
        secretsPerUser: 50,
      },
      usage: { month: month.dashed, proxyCalls: 7 },
    });
    expect(res.body).not.toMatch(/wrapped|kms|dp_test_secret_value/i);
  });

  it('falls back to the rolled-up usage when Redis is down', async () => {
    const s = await t.signIn(email('me-down'));
    const month = utcMonth(t.clock.now());
    await t.database.db.execute(
      sql`insert into usage_monthly (user_id, month, proxy_calls) values (${s.userId}, ${month.firstDay}, 41)`,
    );
    await disconnectRedis(t.redis);
    try {
      const res = await t.request('GET', '/v1/me', { cookie: s.cookie });
      expect(res.json()).toMatchObject({ usage: { proxyCalls: 41 } });
    } finally {
      await reconnectRedis(t.redis);
    }
  });

  it('utcMonth uses UTC (OQ-41)', () => {
    expect(utcMonth(new Date('2026-12-31T23:59:59Z'))).toEqual({
      compact: '202612',
      dashed: '2026-12',
      firstDay: '2026-12-01',
    });
    expect(utcMonth(new Date('2027-01-01T00:00:01Z')).compact).toBe('202701');
  });

  it('TC-CFG-005 LIMIT_* overrides reach GET /me and the magic-link limiter', async () => {
    const custom = await createTestApi({
      env: {
        LIMIT_PROXY_MONTHLY: '500',
        LIMIT_PROXY_PER_MINUTE: '7',
        MIN_REFRESH_SECONDS: '30',
        LIMIT_MAGIC_LINKS_PER_HOUR: '2',
      },
    });
    try {
      const s = await custom.signIn(email('limits'));
      const me = await custom.request('GET', '/v1/me', { cookie: s.cookie });
      expect(me.json()).toMatchObject({
        limits: { minRefreshSeconds: 30, proxyMonthly: 500, proxyPerMinute: 7 },
      });
      const address = email('two-per-hour');
      const send = () =>
        custom.request('POST', '/v1/auth/magic-link', { body: { email: address } });
      expect((await send()).statusCode).toBe(202);
      expect((await send()).statusCode).toBe(202);
      expect((await send()).statusCode).toBe(429);
    } finally {
      await custom.close();
    }
  });
});

/** How each table's rows are tied to a user. A new table without an entry fails the test. */
const OWNERSHIP: Record<string, string> = {
  users: 'id = $1',
  invites: 'email = $2',
  plan_grants: 'email = $2',
  sessions: 'user_id = $1',
  magic_links: 'email = $2',
  canvases: 'user_id = $1',
  canvas_shares: 'user_id = $1',
  share_groups: 'user_id = $1',
  share_group_members: 'group_id in (select id from share_groups where user_id = $1)',
  people_shares: 'user_id = $1',
  people_share_emails: 'share_id in (select id from people_shares where user_id = $1)',
  people_share_groups: 'share_id in (select id from people_shares where user_id = $1)',
  share_viewers:
    'user_id = $1 or people_share_id in (select id from people_shares where user_id = $1) or link_share_id in (select id from canvas_shares where user_id = $1)',
  share_viewer_keys:
    'viewer_id in (select id from share_viewers where user_id = $1) or secret_id in (select id from secrets where user_id = $1)',
  alerts: 'user_id = $1',
  panes: 'user_id = $1',
  pane_versions: 'pane_id in (select id from panes where user_id = $1)',
  instances: 'canvas_id in (select id from canvases where user_id = $1)',
  secrets: 'user_id = $1',
  instance_secret_bindings: 'secret_id in (select id from secrets where user_id = $1)',
  preview_bindings: 'pane_id in (select id from panes where user_id = $1)',
  instance_storage:
    'instance_id in (select i.id from instances i join canvases c on c.id = i.canvas_id where c.user_id = $1)',
  proxy_logs: 'user_id = $1',
  usage_monthly: 'user_id = $1',
  billing: 'user_id = $1',
  // The Marketplace (FR-15): the seller's profile, listings and keys, and the buyer's own
  // redemptions and reports. Nobody else's copies of their listings are theirs.
  seller_profiles: 'user_id = $1',
  listings: 'seller_id = $1',
  listing_versions: 'listing_id in (select id from listings where seller_id = $1)',
  // FR-15.10: a version's pictures go with the listing.
  listing_pictures: 'listing_id in (select id from listings where seller_id = $1)',
  license_keys: 'seller_id = $1',
  license_key_listings: 'key_id in (select id from license_keys where seller_id = $1)',
  key_redemptions: 'user_id = $1 or listing_id in (select id from listings where seller_id = $1)',
  listing_reports:
    'reporter_id = $1 or listing_id in (select id from listings where seller_id = $1)',
  access_tokens: 'user_id = $1',
  // OAuth (FR-14.6): a client isn't anyone's data, but this user's grant names it; the grant and
  // its codes and tokens go with the user.
  oauth_clients: 'id in (select client_id from oauth_grants where user_id = $1)',
  oauth_grants: 'user_id = $1',
  oauth_codes: 'grant_id in (select id from oauth_grants where user_id = $1)',
  oauth_tokens: 'grant_id in (select id from oauth_grants where user_id = $1)',
  // Invite friends (FR-16.7): their code, the referrals they made or were made by, their months.
  referral_codes: 'user_id = $1',
  referrals: 'inviter_id = $1 or invitee_id = $1',
  referral_rewards: 'inviter_id = $1',
  // The public canvas (FR-21): their pane goes, and with it the reports of it. A report they made
  // of someone else's pane stays, with no reporter. A day's wall is nobody's: it names panes by
  // id only, and once their pane is gone an id left in it finds nothing.
  wall_panes: 'user_id = $1',
  wall_reports:
    'reporter_id = $1 or wall_pane_id in (select id from wall_panes where user_id = $1)',
  wall_stats: 'wall_pane_id in (select id from wall_panes where user_id = $1)',
  wall_draws:
    "exists (select 1 from wall_panes w where w.user_id = $1 and wall_draws.placements @> jsonb_build_array(jsonb_build_object('id', w.id::text)))",
  audit_log:
    "(user_id = $1 and action <> 'account.delete') or (target_type in ('invite', 'plan') and target_id = $2)",
};

async function ownedRows(userId: string, address: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of Object.values(schema).filter((v) => is(v, PgTable))) {
    const name = getTableName(table);
    const where = OWNERSHIP[name];
    if (where === undefined) throw new Error(`OWNERSHIP has no entry for table ${name}`);
    const r = await t.database.pool.query<{ n: number }>(
      `select count(*)::int as n from ${name} where (${where}) and $1::uuid is not null and $2::text is not null`,
      [userId, address],
    );
    out[name] = r.rows[0]?.n ?? -1;
  }
  return out;
}

async function seedEverything(userId: string, address: string) {
  const world = await createWorld(t.database.db, userId);
  const month = utcMonth(t.clock.now());
  await t.database.pool.query(
    "insert into proxy_logs (user_id, instance_id, pane_id, method, host, url_template, status, duration_ms) values ($1, $2, $3, 'GET', 'upstream.mock.dotpane.com', '/json', 200, 5)",
    [userId, world.instance.id, world.pane.id],
  );
  await t.database.pool.query(
    'insert into usage_monthly (user_id, month, proxy_calls) values ($1, $2, 3)',
    [userId, month.firstDay],
  );
  await t.database.pool.query(
    "insert into audit_log (user_id, action, ip) values ($1, 'secret.create', '127.0.0.1')",
    [userId],
  );
  await t.database.pool.query(
    "insert into audit_log (action, target_type, target_id) values ('invite.add', 'invite', $1)",
    [address],
  );
  // A plan given with the plan CLI (FR-12.7), and its audit row.
  await t.database.pool.query(
    "insert into audit_log (action, target_type, target_id) values ('plan.grant', 'plan', $1)",
    [address],
  );
  await t.database.pool.query(
    "insert into magic_links (token_hash, email, expires_at) values ($1, $2, now() + interval '1 hour')",
    [sha256Hex(`link-${address}`), address],
  );
  // A cancelled subscription: nothing left to cancel at Paddle, but the row is the user's (OQ-83).
  await t.database.pool.query(
    "insert into billing (user_id, paddle_customer_id, subscription_id, status) values ($1, $2, $3, 'canceled')",
    [userId, `ctm_${userId.replaceAll('-', '')}`, `sub_${userId.replaceAll('-', '')}`],
  );
  // The Marketplace (FR-15): a profile, a published listing with a version, a key for it, a
  // redemption of it and a report on it.
  await t.database.pool.query(
    "insert into seller_profiles (user_id, handle, display_name) values ($1, $2, 'Seller')",
    [userId, `s-${userId.slice(-12)}`],
  );
  const listing = await t.database.pool.query<{ id: string }>(
    "insert into listings (seller_id, source_pane_id, name, access, license, status, latest_version) values ($1, $2, 'Listing', 'key', 'personal', 'published', 1) returning id",
    [userId, world.pane.id],
  );
  const listingId = listing.rows[0]?.id;
  await t.database.pool.query(
    "insert into listing_versions (listing_id, number, html, css, js, manifest_text, manifest, code_hash) values ($1, 1, '', '', '', '{}', '{}', $2)",
    [listingId, `hash-${userId}`],
  );
  // FR-15.10: a picture of that version.
  await t.database.pool.query(
    "insert into listing_pictures (listing_id, version, kind, mime, width, height, bytes, sha256) values ($1, 1, 'usual', 'image/png', 400, 300, $2, 'test')",
    [listingId, Buffer.from('picture')],
  );
  const key = await t.database.pool.query<{ id: string }>(
    "insert into license_keys (seller_id, key_hash, prefix) values ($1, $2, 'DP-AAAA') returning id",
    [userId, `key-${userId}`],
  );
  await t.database.pool.query(
    'insert into license_key_listings (key_id, listing_id) values ($1, $2)',
    [key.rows[0]?.id, listingId],
  );
  await t.database.pool.query(
    'insert into key_redemptions (key_id, listing_id, user_id) values ($1, $2, $3)',
    [key.rows[0]?.id, listingId, userId],
  );
  await t.database.pool.query(
    "insert into listing_reports (listing_id, reporter_id, reason) values ($1, $2, 'Test')",
    [listingId, userId],
  );
  // An MCP access token (FR-14) and its call counters.
  const token = await t.database.pool.query<{ id: string }>(
    "insert into access_tokens (user_id, name, token_hash, prefix, scope, expires_at) values ($1, 'Agent', $2, 'dp_mcp_xxxxx', 'build', now() + interval '30 days') returning id",
    [userId, sha256Hex(`token-${address}`)],
  );
  const tokenId = token.rows[0]?.id ?? '';
  // An OAuth connection: a client, a grant, a code and a token.
  const clientId = `dpc_${userId.replaceAll('-', '').slice(0, 22)}`;
  await t.database.pool.query(
    "insert into oauth_clients (id, name, redirect_uris) values ($1, 'Agent app', '[\"https://agent.example/cb\"]')",
    [clientId],
  );
  const grantId =
    (
      await t.database.pool.query<{ id: string }>(
        "insert into oauth_grants (user_id, client_id, scope, resource, expires_at) values ($1, $2, 'build', 'https://app.test/api/v1/mcp', now() + interval '30 days') returning id",
        [userId, clientId],
      )
    ).rows[0]?.id ?? '';
  await t.database.pool.query(
    "insert into oauth_codes (code_hash, grant_id, redirect_uri, code_challenge, expires_at) values ($1, $2, 'https://agent.example/cb', 'c', now() + interval '1 minute')",
    [sha256Hex(`code-${address}`), grantId],
  );
  await t.database.pool.query(
    "insert into oauth_tokens (token_hash, grant_id, kind, expires_at) values ($1, $2, 'access', now() + interval '1 hour')",
    [sha256Hex(`oat-${address}`), grantId],
  );
  // Invite friends (FR-16.7): a code, a friend they invited, and a free month.
  await t.database.pool.query('insert into referral_codes (user_id, code) values ($1, $2)', [
    userId,
    userId.replaceAll('-', '').slice(-8),
  ]);
  const friend = await t.database.pool.query<{ id: string }>(
    'insert into users (email) values ($1) returning id',
    [`friend-${address}`],
  );
  await t.database.pool.query('insert into referrals (inviter_id, invitee_id) values ($1, $2)', [
    userId,
    friend.rows[0]?.id,
  ]);
  await t.database.pool.query('insert into referral_rewards (inviter_id) values ($1)', [userId]);
  // An alert from a pane (FR-19).
  await t.database.pool.query(
    "insert into alerts (user_id, instance_id, canvas_id, pane_name, canvas_name, title) values ($1, $2, $3, 'P', 'C', 'Alert')",
    [userId, world.instance.id, world.canvas.id],
  );
  // A read-only link to the canvas (FR-17).
  await t.database.pool.query('insert into canvas_shares (user_id, canvas_id) values ($1, $2)', [
    userId,
    world.canvas.id,
  ]);
  // A group, the canvas shared with it and an address, and the friend viewing it (FR-20).
  const group = await t.database.pool.query<{ id: string }>(
    "insert into share_groups (user_id, name) values ($1, 'Team') returning id",
    [userId],
  );
  await t.database.pool.query('insert into share_group_members (group_id, email) values ($1, $2)', [
    group.rows[0]?.id,
    `friend-${address}`,
  ]);
  const people = await t.database.pool.query<{ id: string }>(
    "insert into people_shares (user_id, canvas_id, keys) values ($1, $2, 'viewer') returning id",
    [userId, world.canvas.id],
  );
  await t.database.pool.query(
    'insert into people_share_groups (share_id, group_id) values ($1, $2)',
    [people.rows[0]?.id, group.rows[0]?.id],
  );
  await t.database.pool.query('insert into people_share_emails (share_id, email) values ($1, $2)', [
    people.rows[0]?.id,
    'someone@example.com',
  ]);
  const viewer = await t.database.pool.query<{ id: string }>(
    'insert into share_viewers (people_share_id, user_id) values ($1, $2) returning id',
    [people.rows[0]?.id, friend.rows[0]?.id],
  );
  // (A viewer's key is always their own secret; this one only ties the row to the user.)
  await t.database.pool.query(
    "insert into share_viewer_keys (viewer_id, slot, secret_id) values ($1, 'T', $2)",
    [viewer.rows[0]?.id, world.secret.id],
  );
  // Their pane on the public canvas (FR-21), public, and a report of it by the friend and by them.
  const wall = await t.database.pool.query<{ id: string }>(
    `insert into wall_panes (user_id, source_pane_id, name, "by", link, categories, live, live_at)
     values ($1, $2, 'Promo', 'Me', 'https://example.com', '["saas"]',
             '{"name":"Promo","by":"Me","tagline":"","link":"https://example.com","categories":["saas"],"html":"","css":"","js":""}', now())
     returning id`,
    [userId, world.pane.id],
  );
  await t.database.pool.query(
    "insert into wall_reports (wall_pane_id, reporter_id, reason) values ($1, $2, 'Test'), ($1, $3, 'Test')",
    [wall.rows[0]?.id, friend.rows[0]?.id, userId],
  );
  await t.database.pool.query(
    'insert into wall_stats (wall_pane_id, day, views, opens, clicks) values ($1, current_date, 5, 2, 1)',
    [wall.rows[0]?.id],
  );
  // A day's wall with their pane on it (a day of its own for each user of this test).
  await t.database.pool.query(
    `insert into wall_draws (day, placements)
     values (date '2000-01-01' + (abs(hashtext($1::text)) % 3000),
             jsonb_build_array(jsonb_build_object('id', $1::text, 'plan', 'pro', 'x', 0, 'y', 0, 'w', 4, 'h', 2)))`,
    [wall.rows[0]?.id],
  );
  await t.invite(address);
  await t.signIn(address); // a second session
  const keys = [
    `mcp:user:${userId}:20409`,
    `mcp:token:${tokenId}:29400001`,
    `mcp:token:${grantId}:29400002`,
    `usage:${userId}:${month.compact}`,
    `usage-hits:${userId}:${month.compact}`,
    `usage-panes:${userId}:${month.compact}`,
    `cache:proxy:${userId}:${sha256Hex('req')}`,
    `rl:proxy:${userId}`,
    `inflight:slots:${userId}`,
    `inflight:proxy:${userId}`,
    `cache-bytes:${userId}:493000`,
    `cache-hit-bytes:${userId}:20409`,
    `rl:magic:${sha256Hex(address)}:493000`,
    `rl:storage:${world.instance.id}`,
    `share:gets:${world.instance.id}`,
    `rl:alert:${world.instance.id}`,
    `alert:key:${world.instance.id}:${sha256Hex('k')}`,
    `rl:billing:${userId}`,
    `rl:share-mail:${userId}:20409`,
    `rl:wall:send:${userId}:20409`,
  ];
  for (const key of keys) await t.redis.set(key, '1');
  return { world, keys };
}

describe('DELETE /me (FR-01.5)', () => {
  it('TC-AU-026 deletes every row and Redis key of the user, and nothing of anyone else', async () => {
    const aAddr = email('del-a');
    const bAddr = email('del-b');
    const a = await t.signIn(aAddr);
    const b = await t.signIn(bAddr);
    const aSeed = await seedEverything(a.userId, aAddr);
    const bSeed = await seedEverything(b.userId, bAddr);
    const aBefore = await ownedRows(a.userId, aAddr);
    for (const [table, n] of Object.entries(aBefore)) expect(n, table).toBeGreaterThan(0);
    const bBefore = await ownedRows(b.userId, bAddr);

    const wrong = await t.request('DELETE', '/v1/me', {
      cookie: a.cookie,
      body: { confirm: 'wrong@e2e.dotpane.test' },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await ownedRows(a.userId, aAddr))['users']).toBe(1);

    const res = await t.request('DELETE', '/v1/me', {
      cookie: a.cookie,
      body: { confirm: aAddr.toUpperCase() },
    });
    expect(res.statusCode).toBe(204);
    expect(setCookies(res)).toEqual([
      '__Host-dp_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax',
    ]);

    const aAfter = await ownedRows(a.userId, aAddr);
    for (const [table, n] of Object.entries(aAfter)) expect(n, table).toBe(0);
    expect(await ownedRows(b.userId, bAddr)).toEqual(bBefore);

    for (const key of aSeed.keys) expect(await t.redis.exists(key), key).toBe(0);
    for (const key of bSeed.keys) expect(await t.redis.exists(key), key).toBe(1);

    const audit = await t.database.pool.query<Record<string, unknown>>(
      "select * from audit_log where action = 'account.delete' and user_id = $1",
      [a.userId],
    );
    expect(audit.rows).toHaveLength(1);
    // LR-69: the user id only, no address.
    expect(audit.rows[0]).toMatchObject({
      meta: null,
      target_type: null,
      target_id: null,
      ip: null,
    });
    expect(JSON.stringify(audit.rows[0])).not.toContain(aAddr);

    expect((await t.request('GET', '/v1/me', { cookie: a.cookie })).statusCode).toBe(401);
    expect((await t.request('GET', '/v1/me', { cookie: b.cookie })).statusCode).toBe(200);
  });

  it('TC-AU-043 a busy account: its logs go in batches and its Redis keys in one pass, however many panes it placed (LR-69)', async () => {
    const address = email('del-busy');
    const s = await t.signIn(address);
    const world = await createWorld(t.database.db, s.userId);
    // 24 more placements of the same pane, each with an alert key in Redis.
    await t.database.pool.query(
      `insert into instances (canvas_id, pane_id, x, y, w, h)
       select canvas_id, pane_id, x, y + n * 10, w, h from instances, generate_series(1, 24) n
       where id = $1`,
      [world.instance.id],
    );
    const placed = await t.database.pool.query<{ id: string }>(
      'select i.id from instances i join canvases c on c.id = i.canvas_id where c.user_id = $1',
      [s.userId],
    );
    expect(placed.rows).toHaveLength(25);
    for (const { id } of placed.rows) await t.redis.set(`alert:key:${id}:k`, '1');
    await t.redis.set('alert:key:someone-else:k', '1');
    await t.database.pool.query(
      `insert into proxy_logs (user_id, method, host, url_template, duration_ms)
       select $1, 'GET', 'h.example.com', '/x', 1 from generate_series(1, $2::int) n`,
      [s.userId, ACCOUNT_LOG_BATCH * 2 + 7],
    );
    const scan = vi.spyOn(t.redis, 'scan');
    try {
      const res = await t.request('DELETE', '/v1/me', {
        cookie: s.cookie,
        body: { confirm: address },
      });
      expect(res.statusCode).toBe(204);
      // Passes over Redis: each starts at cursor 0.
      expect(scan.mock.calls.filter((c) => c[0] === '0')).toHaveLength(1);
    } finally {
      scan.mockRestore();
    }
    const left = await t.database.pool.query<{ n: string }>(
      'select count(*) as n from proxy_logs where user_id = $1',
      [s.userId],
    );
    expect(Number(left.rows[0]?.n)).toBe(0);
    for (const { id } of placed.rows) expect(await t.redis.exists(`alert:key:${id}:k`)).toBe(0);
    expect(await t.redis.exists('alert:key:someone-else:k')).toBe(1);
    await t.redis.del('alert:key:someone-else:k');
  });

  it('a Redis failure during cleanup is logged; the account is still deleted', async () => {
    const address = email('del-redis');
    const s = await t.signIn(address);
    await disconnectRedis(t.redis);
    try {
      const res = await t.request('DELETE', '/v1/me', {
        cookie: s.cookie,
        body: { confirm: address },
      });
      expect(res.statusCode).toBe(204);
    } finally {
      await reconnectRedis(t.redis);
    }
    expect((await ownedRows(s.userId, address))['users']).toBe(0);
    expect(t.logs.text()).toContain('account deletion: redis cleanup failed');
  });
});
