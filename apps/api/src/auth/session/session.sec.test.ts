// TEST-PLAN §3.5: session cookies and lifetime (SEC-12, FR-01.4).
import { sha256Hex } from '@dotpane/crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  cookieValue,
  createTestApi,
  email,
  linkToken,
  setCookies,
  type TestApi,
} from '../../testing/harness.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

/** Full magic-link login; returns the verify response. */
async function login(address: string, cookie?: string) {
  await t.invite(address);
  await t.request('POST', '/v1/auth/magic-link', { body: { email: address } });
  await t.api.magicLinks.settled();
  const sent = t.memoryMailer.to(address).at(-1);
  if (sent === undefined) throw new Error('no link');
  return t.openLink(linkToken(sent), cookie === undefined ? {} : { cookie });
}

const me = (cookie: string) => t.request('GET', '/v1/me', { cookie });

describe('sessions (SEC-12)', () => {
  it('TC-AU-017 the session cookie has exactly the required attributes', async () => {
    const res = await login(email('cookie'));
    const cookies = setCookies(res).filter((c) => c.startsWith('__Host-dp_session='));
    expect(cookies).toHaveLength(1);
    const [nameValue, ...attrs] = (cookies[0] ?? '').split('; ');
    expect(nameValue).toMatch(/^__Host-dp_session=[A-Za-z0-9_-]{43}$/);
    expect(attrs.sort()).toEqual(
      ['HttpOnly', 'Max-Age=2592000', 'Path=/', 'SameSite=Lax', 'Secure'].sort(),
    );
    expect(cookies[0]).not.toMatch(/Domain=/i);
  });

  it('TC-AU-018 token is 32 random bytes and only its SHA-256 is stored', async () => {
    const address = email('strength');
    const res = await login(address);
    const token = cookieValue(res, '__Host-dp_session') ?? '';
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const rows = await t.database.db.execute<{ id: string }>(
      sql`select s.* from sessions s join users u on u.id = s.user_id where u.email = ${address}`,
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.id).toBe(sha256Hex(token));
    for (const table of ['sessions', 'users', 'magic_links', 'audit_log', 'invites']) {
      const all = await t.database.db.execute(sql.raw(`select * from ${table}`));
      expect(JSON.stringify(all.rows), table).not.toContain(token);
    }
    // Two logins never share a token.
    const again = cookieValue(await login(address), '__Host-dp_session');
    expect(again).not.toBe(token);
  });

  it('TC-AU-019 logging in with an existing session cookie rotates it (fixation)', async () => {
    const address = email('fixation');
    const old = await t.signIn(address);
    expect((await me(old.cookie)).statusCode).toBe(200);
    const res = await login(address, old.cookie);
    const fresh = cookieValue(res, '__Host-dp_session');
    expect(fresh).toBeDefined();
    expect(fresh).not.toBe(old.token);
    expect((await me(old.cookie)).statusCode).toBe(401);
    expect((await me(`__Host-dp_session=${fresh ?? ''}`)).statusCode).toBe(200);
  });

  it('TC-AU-020 logout deletes the session server-side and clears the cookie', async () => {
    const s = await t.signIn(email('logout'));
    const res = await t.request('POST', '/v1/auth/logout', { cookie: s.cookie });
    expect(res.statusCode).toBe(204);
    expect(setCookies(res)).toEqual([
      '__Host-dp_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax',
    ]);
    const rows = await t.database.db.execute(
      sql`select 1 from sessions where id = ${sha256Hex(s.token)}`,
    );
    expect(rows.rows).toHaveLength(0);
    const replay = await me(s.cookie);
    expect(replay.statusCode).toBe(401);
    expect(replay.json()).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
    // Logging out without (or with a dead) session is harmless.
    expect((await t.request('POST', '/v1/auth/logout')).statusCode).toBe(204);
    expect((await t.request('POST', '/v1/auth/logout', { cookie: s.cookie })).statusCode).toBe(204);
  });

  it('TC-AU-022 an expired session is 401 UNAUTHENTICATED', async () => {
    const s = await t.signIn(email('expired'));
    await t.database.db.execute(
      sql`update sessions set expires_at = ${new Date(t.clock.now().getTime() - 1000)} where id = ${sha256Hex(s.token)}`,
    );
    const res = await me(s.cookie);
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json(;|$)/);
    expect(res.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('malformed or unknown cookies are 401', async () => {
    for (const cookie of [
      '__Host-dp_session=',
      '__Host-dp_session=short',
      `__Host-dp_session=${'A'.repeat(43)}`,
      `other=${'A'.repeat(43)}`,
    ])
      expect((await me(cookie)).statusCode, cookie).toBe(401);
  });
});
