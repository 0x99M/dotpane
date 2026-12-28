// TEST-PLAN §3.5: account creation through magic links (FR-01.1, FR-01.3, OQ-33).
import { authRepository } from '@dotpane/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  cookieValue,
  createTestApi,
  email,
  linkToken,
  sleep,
  type TestApi,
} from '../../testing/harness.ts';

let t: TestApi;
let open: TestApi;
beforeAll(async () => {
  // Every request here comes from one IP; the limits themselves are covered in the .sec file.
  t = await createTestApi({ env: { LIMIT_MAGIC_LINKS_PER_HOUR: '1000' } });
  open = await createTestApi({ env: { SIGNUP_MODE: 'open' } });
});
afterAll(async () => {
  await t.close();
  await open.close();
});

async function issuedToken(api: TestApi, address: string): Promise<string | undefined> {
  const res = await api.request('POST', '/v1/auth/magic-link', { body: { email: address } });
  expect(res.statusCode).toBe(202);
  expect(res.json()).toEqual({});
  await api.api.magicLinks.settled();
  const sent = api.memoryMailer.to(address).at(-1);
  return sent === undefined ? undefined : linkToken(sent);
}

describe('sign-in by magic link', () => {
  it('TC-AU-002 verifying creates the account, marks the invite used, logs in and audits', async () => {
    const alice = email('alice');
    await t.invite(alice);
    const token = await issuedToken(t, alice);
    if (token === undefined) throw new Error('no link');
    const res = await t.openLink(token);
    expect(res.statusCode).toBe(200);
    const session = cookieValue(res, '__Host-dp_session');
    expect(session).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const repo = authRepository(t.database.db);
    const user = await repo.users.byEmail(alice);
    expect(user).toBeDefined();
    const [invite] = (await repo.invites.list()).filter((i) => i.email === alice);
    expect(invite?.usedAt).toBeInstanceOf(Date);
    const audit = await t.database.db.execute<{ action: string; meta: unknown }>(
      sql`select action, meta from audit_log where user_id = ${user?.id ?? ''}`,
    );
    expect(audit.rows).toEqual([{ action: 'login', meta: { method: 'magic_link' } }]);

    const me = await t.request('GET', '/v1/me', { cookie: `__Host-dp_session=${session ?? ''}` });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { email: alice } });
  });

  it('normalises the address: case does not matter', async () => {
    const lower = email('mixed');
    await t.invite(lower);
    const res = await t.request('POST', '/v1/auth/magic-link', {
      body: { email: lower.toUpperCase() },
    });
    expect(res.statusCode).toBe(202);
    await t.api.magicLinks.settled();
    expect(t.memoryMailer.to(lower)).toHaveLength(1);
  });

  it('TC-AU-007 SIGNUP_MODE=open lets anyone create an account', async () => {
    const mallory = email('mallory');
    const token = await issuedToken(open, mallory);
    if (token === undefined) throw new Error('no link in open mode');
    const res = await open.openLink(token);
    expect(res.statusCode).toBe(200);
    expect(await authRepository(open.database.db).users.byEmail(mallory)).toBeDefined();
  });

  it('an existing account signs in after its invite was removed (OQ-33)', async () => {
    const bob = email('bob');
    await t.invite(bob);
    await t.signIn(bob);
    await authRepository(t.database.db).invites.remove(bob);
    const token = await issuedToken(t, bob);
    expect(token).toBeDefined();
    const res = await t.openLink(token ?? '');
    expect(res.statusCode).toBe(200);
  });

  it('an invite removed between request and verify blocks account creation', async () => {
    const carol = email('carol');
    await t.invite(carol);
    const token = await issuedToken(t, carol);
    await authRepository(t.database.db).invites.remove(carol);
    const res = await t.openLink(token ?? '');
    expect(res.json()).toMatchObject({ code: 'INVITE_REQUIRED' });
    expect(await authRepository(t.database.db).users.byEmail(carol)).toBeUndefined();
  });

  it('TC-AU-047 the code follows the same invite rules as the link (OQ-115, FR-01.3, FR-16.7)', async () => {
    const codeFor = async (address: string) => {
      await issuedToken(t, address);
      const text = t.memoryMailer.to(address).at(-1)?.text ?? '';
      return /Or enter this code on the sign-in page:\n\n(\d{6})\n/u.exec(text)?.[1] ?? '';
    };
    const withCode = (address: string, code: string, extra: object = {}, cookie?: string) =>
      t.request('POST', '/v1/auth/magic-link/code', {
        body: { email: address, code, ...extra },
        ...(cookie === undefined ? {} : { cookie }),
      });
    // The invite removed after the email: no account, as for the link.
    const gone = email('code-gone');
    await t.invite(gone);
    const goneCode = await codeFor(gone);
    await authRepository(t.database.db).invites.remove(gone);
    const refused = await withCode(gone, goneCode);
    expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([
      403,
      'INVITE_REQUIRED',
    ]);
    // An invite link's cookie records the inviter, unless "Not invited by them".
    const inviter = await t.signIn(email('code-inviter'));
    const code = (await t.request('GET', '/v1/invites', { cookie: inviter.cookie })).json<{
      code: string;
    }>().code;
    const inviterOf = async (address: string) =>
      (
        await t.database.pool.query<{ inviter_id: string }>(
          'select r.inviter_id from referrals r join users u on u.id = r.invitee_id where u.email = $1',
          [address],
        )
      ).rows[0]?.inviter_id ?? null;
    const yes = email('code-yes');
    await t.invite(yes);
    expect((await withCode(yes, await codeFor(yes), {}, `dp_ref=${code}`)).statusCode).toBe(200);
    expect(await inviterOf(yes)).toBe(inviter.userId);
    const no = email('code-no');
    await t.invite(no);
    expect(
      (await withCode(no, await codeFor(no), { invite: false }, `dp_ref=${code}`)).statusCode,
    ).toBe(200);
    expect(await inviterOf(no)).toBeNull();
  });

  it('a refused email is sent again; one refused three times is logged, and the response is still 202 (LR-74)', async () => {
    const erin = email('erin');
    await t.invite(erin);
    t.memoryMailer.failNext = true;
    expect(
      (await t.request('POST', '/v1/auth/magic-link', { body: { email: erin } })).statusCode,
    ).toBe(202);
    await t.api.magicLinks.settled();
    expect(t.memoryMailer.to(erin)).toHaveLength(1);
    expect(t.logs.text()).toContain('magic link email refused, trying again');

    const dave = email('dave');
    await t.invite(dave);
    const before = t.memoryMailer.attempts;
    t.memoryMailer.failCount = 3;
    const res = await t.request('POST', '/v1/auth/magic-link', { body: { email: dave } });
    expect(res.statusCode).toBe(202);
    await t.api.magicLinks.settled();
    expect(t.memoryMailer.attempts - before).toBe(3);
    expect(t.memoryMailer.to(dave)).toHaveLength(0);
    expect(t.logs.text()).toContain('magic link issue failed');
  }, 20_000);

  it('the service itself refuses a token of the wrong shape, without a database read', async () => {
    // The controller's schema stops these first; the service does not rely on it.
    const meta = { ip: null, userAgent: null };
    expect(await t.api.magicLinks.peek('short')).toBeUndefined();
    expect(await t.api.magicLinks.verify(42, meta, undefined)).toEqual({
      ok: false,
      error: 'link_invalid',
    });
  });

  it('invalid bodies are 400 VALIDATION_FAILED', async () => {
    for (const body of [{}, { email: 'not-an-email' }, { email: 'a@b.co', extra: 1 }, '[]']) {
      const res = await t.request('POST', '/v1/auth/magic-link', { body });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    const broken = await t.request('POST', '/v1/auth/magic-link', { body: '{"email":' });
    expect(broken.statusCode).toBe(400);
    expect(broken.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('two links racing to create the same new account: the loser gets link_invalid', async () => {
    const erin = email('erin');
    await t.invite(erin);
    const token = await issuedToken(t, erin);
    // Hold an uncommitted insert of the same email so the verify's insert must wait on it.
    const client = await t.database.pool.connect();
    try {
      await client.query('begin');
      await client.query('insert into users (email) values ($1)', [erin]);
      const pending = t.openLink(token ?? '');
      for (let i = 0; i < 100; i++) {
        const waiting = await t.database.pool.query<{ n: number }>(
          "select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
        );
        if ((waiting.rows[0]?.n ?? 0) > 0) break;
        await sleep(50);
      }
      await client.query('commit');
      const res = await pending;
      expect(res.json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
    } finally {
      client.release();
    }
  });
});

describe('magic link edge cases', () => {
  it('an unknown client IP shares one rate-limit bucket instead of skipping the limit', async () => {
    const a = email('noip');
    await t.invite(a);
    await t.api.magicLinks.request(a, null);
    await t.api.magicLinks.settled();
    expect(t.memoryMailer.to(a)).toHaveLength(1);
    const keys = await t.redis.keys('rl:magic-ip:unknown:*');
    expect(keys).toHaveLength(1);
  });

  it('database errors during verify propagate (a 500, not a silent redirect)', async () => {
    const a = email('dberr');
    await t.invite(a);
    const token = await issuedToken(t, a);
    const spy = vi
      .spyOn(t.database.db, 'transaction')
      .mockRejectedValueOnce(new Error('connection lost'));
    try {
      const res = await t.openLink(token ?? '');
      expect(res.statusCode).toBe(500);
      expect(res.json()).toMatchObject({ code: 'INTERNAL' });
      expect(res.body).not.toContain('connection lost');
    } finally {
      spy.mockRestore();
    }
  });
});
