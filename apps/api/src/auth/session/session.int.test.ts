// TEST-PLAN §3.5: sliding expiry and the audit trail (FR-01.4, OQ-35).
import { sha256Hex } from '@dotpane/crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTestApi,
  email,
  linkToken,
  setCookies,
  type TestApi,
} from '../../testing/harness.ts';
import { SessionService } from './session.service.ts';

const DAY = 24 * 60 * 60 * 1000;
let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

async function sessionRow(token: string) {
  const r = await t.database.db.execute<{ expires_at: string; last_seen_at: string }>(
    sql`select expires_at, last_seen_at from sessions where id = ${sha256Hex(token)}`,
  );
  const row = r.rows[0];
  if (row === undefined) throw new Error('no session');
  return { expiresAt: new Date(row.expires_at), lastSeenAt: new Date(row.last_seen_at) };
}

describe('sliding expiry (OQ-35)', () => {
  it('TC-AU-021 extends after a day of inactivity, and writes nothing within a day', async () => {
    const s = await t.signIn(email('slide'));
    const now = t.clock.now().getTime();
    await t.database.db.execute(
      sql`update sessions set last_seen_at = ${new Date(now - 2 * DAY)}, expires_at = ${new Date(now + 5 * DAY)} where id = ${sha256Hex(s.token)}`,
    );
    const slid = await t.request('GET', '/v1/me', { cookie: s.cookie });
    expect(slid.statusCode).toBe(200);
    const after = await sessionRow(s.token);
    expect(after.expiresAt.getTime()).toBe(now + 30 * DAY);
    expect(after.lastSeenAt.getTime()).toBe(now);
    expect(setCookies(slid)).toEqual([
      `${s.cookie}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
    ]);

    const recent = new Date(now - 60 * 60 * 1000);
    const expires = new Date(now + 10 * DAY);
    await t.database.db.execute(
      sql`update sessions set last_seen_at = ${recent}, expires_at = ${expires} where id = ${sha256Hex(s.token)}`,
    );
    const quiet = await t.request('GET', '/v1/me', { cookie: s.cookie });
    expect(quiet.statusCode).toBe(200);
    expect(setCookies(quiet)).toEqual([]);
    expect(await sessionRow(s.token)).toEqual({ expiresAt: expires, lastSeenAt: recent });
  });
});

describe('audit', () => {
  it('TC-AU-031 login and logout are audited with the client IP and no token', async () => {
    const address = email('audit');
    await t.invite(address);
    await t.request('POST', '/v1/auth/magic-link', { body: { email: address } });
    await t.api.magicLinks.settled();
    const token = linkToken(
      t.memoryMailer.to(address)[0] ?? { to: '', subject: '', text: '', html: '' },
    );
    const login = await t.openLink(token, {
      remoteAddress: '10.0.0.9',
      headers: { 'x-forwarded-for': '203.0.113.50' },
    });
    const session = setCookies(login)[0]?.split(';', 1)[0] ?? '';
    await t.request('POST', '/v1/auth/logout', {
      cookie: session,
      remoteAddress: '10.0.0.9',
      headers: { 'x-forwarded-for': '203.0.113.51' },
    });
    const rows = await t.database.db.execute<{ action: string; ip: string; meta: unknown }>(
      sql`select a.action, host(a.ip) as ip, a.meta from audit_log a join users u on u.id = a.user_id where u.email = ${address} order by a.id`,
    );
    expect(rows.rows).toEqual([
      { action: 'login', ip: '203.0.113.50', meta: { method: 'magic_link' } },
      { action: 'logout', ip: '203.0.113.51', meta: null },
    ]);
    expect(JSON.stringify(rows.rows)).not.toContain(token);
    expect(JSON.stringify(rows.rows)).not.toContain(session.slice('__Host-dp_session='.length));
  });
});

describe('session edge cases', () => {
  it('a malformed presented cookie at login is ignored; a missing user agent is stored as null', async () => {
    const address = email('edge');
    const { userId } = await t.signIn(address);
    const sessions = t.api.app.get(SessionService);
    const token = await sessions.issue(
      t.database.db,
      userId,
      { ip: null, userAgent: null },
      'not-a-token',
    );
    const r = await t.database.db.execute<{ user_agent: string | null; ip: string | null }>(
      sql`select user_agent, ip from sessions where id = ${sha256Hex(token)}`,
    );
    expect(r.rows).toEqual([{ user_agent: null, ip: null }]);
    expect(await sessions.revoke('not-a-token')).toBeUndefined();
    expect(await sessions.revoke(undefined)).toBeUndefined();
    expect(await sessions.revoke(token)).toBe(userId);
  });

  it('a very long user agent is truncated to 512 characters', async () => {
    const { userId } = await t.signIn(email('ua'));
    const token = await t.api.app
      .get(SessionService)
      .issue(t.database.db, userId, { ip: '127.0.0.1', userAgent: 'x'.repeat(2000) }, undefined);
    const r = await t.database.db.execute<{ n: number }>(
      sql`select length(user_agent)::int as n from sessions where id = ${sha256Hex(token)}`,
    );
    expect(r.rows[0]?.n).toBe(512);
  });
});
