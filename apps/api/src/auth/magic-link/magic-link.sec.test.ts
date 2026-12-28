// TEST-PLAN §3.5: magic links (SEC-12, SEC-19, FR-01.1, FR-01.3).
import { sha256Hex } from '@dotpane/crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTestApi,
  email,
  linkToken,
  mailpitMessages,
  mailpitText,
  setCookies,
  sleep,
  type MailpitEndpoints,
  disconnectRedis,
  reconnectRedis,
  type TestApi,
} from '../../testing/harness.ts';

const HOUR = 60 * 60 * 1000;
let t: TestApi;
let limits: TestApi;

beforeAll(async () => {
  // A high limit for the general cases; `limits` keeps the default 5 per hour.
  t = await createTestApi({ env: { LIMIT_MAGIC_LINKS_PER_HOUR: '1000' } });
  limits = await createTestApi();
});
afterAll(async () => {
  await t.close();
  await limits.close();
});

async function requestLink(
  api: TestApi,
  address: string,
  opts: { ip?: string; xff?: string } = {},
) {
  return api.request('POST', '/v1/auth/magic-link', {
    body: { email: address },
    ...(opts.ip === undefined ? {} : { remoteAddress: opts.ip }),
    ...(opts.xff === undefined ? {} : { headers: { 'x-forwarded-for': opts.xff } }),
  });
}

async function issuedToken(api: TestApi, address: string): Promise<string> {
  const res = await requestLink(api, address);
  expect(res.statusCode).toBe(202);
  await api.api.magicLinks.settled();
  const sent = api.memoryMailer.to(address).at(-1);
  if (sent === undefined) throw new Error(`no email to ${address}`);
  return linkToken(sent);
}

const verify = (api: TestApi, token: string, cookie?: string) =>
  api.openLink(token, cookie === undefined ? {} : { cookie });

async function sessionCount(api: TestApi, address: string): Promise<number> {
  const r = await api.database.db.execute<{ n: number }>(
    sql`select count(*)::int as n from sessions s join users u on u.id = s.user_id where u.email = ${address}`,
  );
  return r.rows[0]?.n ?? -1;
}

describe('magic link (TDD §12)', () => {
  it('TC-AU-001 link is emailed (Mailpit) and only its hash is stored', async () => {
    const mp = await createTestApi({ mail: 'mailpit' });
    try {
      const alice = email('alice');
      await mp.invite(alice);
      const res = await requestLink(mp, alice);
      expect(res.statusCode).toBe(202);
      await mp.api.magicLinks.settled();
      const endpoints = (mp as TestApi & { mailpit: MailpitEndpoints }).mailpit;
      let messages = await mailpitMessages(endpoints.apiUrl, alice);
      for (let i = 0; i < 50 && messages.length === 0; i++) {
        await sleep(100);
        messages = await mailpitMessages(endpoints.apiUrl, alice);
      }
      expect(messages).toHaveLength(1);
      expect(messages[0]?.Subject).toBe('Sign in to Dotpane');
      const text = await mailpitText(endpoints.apiUrl, messages[0]?.ID ?? '');
      const match = /http:\/\/localhost:3000\/sign-in\/link#([A-Za-z0-9_-]+)/.exec(text);
      expect(match?.[1]).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const token = match?.[1] ?? '';
      const rows = await mp.database.db.execute(sql`select * from magic_links`);
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({
        token_hash: sha256Hex(token),
        email: alice,
        used_at: null,
      });
      expect(JSON.stringify(rows.rows)).not.toContain(token);
    } finally {
      await mp.close();
    }
  });

  it('TC-AU-038 opening a link signs nothing in: a GET, a peek and a request without the app’s headers change nothing (LR-74)', async () => {
    const victim = await t.signIn(email('swap-victim'));
    const a = email('swap-attacker');
    await t.invite(a);
    const token = await issuedToken(t, a);
    expect(t.memoryMailer.to(a).at(-1)?.text).toContain(`/sign-in/link#${token}`);
    expect(t.memoryMailer.to(a).at(-1)?.text).not.toContain('token=');

    // A plain GET (a scanner, a redirect, a link on another site), with and without a session.
    for (const cookie of [undefined, victim.cookie]) {
      const opened = await t.request('GET', `/v1/auth/magic-link/verify?token=${token}`, {
        ...(cookie === undefined ? {} : { cookie }),
      });
      expect(opened.statusCode).toBe(302);
      expect(opened.headers.location).toBe(`/sign-in/link#${token}`);
      expect(setCookies(opened)).toEqual([]);
    }
    const head = await t.request('HEAD', `/v1/auth/magic-link/verify?token=${token}`);
    expect(setCookies(head)).toEqual([]);

    // The page's peek names the account and leaves the link usable.
    for (let i = 0; i < 2; i++) {
      const peek = await t.request('POST', '/v1/auth/magic-link/peek', { body: { token } });
      expect(peek.statusCode).toBe(200);
      expect(peek.json()).toEqual({ email: a });
      expect(setCookies(peek)).toEqual([]);
    }
    const unknown = await t.request('POST', '/v1/auth/magic-link/peek', {
      body: { token: 'B'.repeat(43) },
    });
    expect(unknown.json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });

    // A cross-site form POST lacks the app's headers: refused before the token is read.
    const forged = await t.request('POST', '/v1/auth/magic-link/verify', {
      raw: true,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://evil.example',
      },
      body: `token=${token}`,
      cookie: victim.cookie,
    });
    expect(forged.statusCode).toBe(403);
    expect(forged.json()).toMatchObject({ code: 'CSRF_REJECTED' });
    expect((await t.request('GET', '/v1/me', { cookie: victim.cookie })).statusCode).toBe(200);
    expect(await sessionCount(t, a)).toBe(0);

    // Only the click (the POST with the app's headers) signs in, once.
    const click = await verify(t, token);
    expect(click.statusCode).toBe(200);
    expect(setCookies(click)).toHaveLength(1);
    expect(await sessionCount(t, a)).toBe(1);
    const after = await t.request('POST', '/v1/auth/magic-link/peek', { body: { token } });
    expect(after.json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
  });

  it('TC-AU-003 a link works once', async () => {
    const a = email('single');
    await t.invite(a);
    const token = await issuedToken(t, a);
    const first = await verify(t, token);
    expect(first.statusCode).toBe(200);
    const second = await verify(t, token);
    expect(second.statusCode).toBe(400);
    expect(second.json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
    expect(setCookies(second)).toEqual([]);
    expect(await sessionCount(t, a)).toBe(1);
  });

  it('TC-AU-004 a link expires after 15 minutes', async () => {
    const a = email('expiry');
    await t.invite(a);
    const fresh = await issuedToken(t, a);
    t.clock.advance(14 * 60 * 1000 + 59 * 1000);
    expect((await verify(t, fresh)).statusCode).toBe(200);
    const stale = await issuedToken(t, a);
    t.clock.advance(15 * 60 * 1000 + 1000);
    expect((await verify(t, stale)).json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
  });

  it('TC-AU-005 two concurrent verifies of one token create exactly one session', async () => {
    const a = email('race');
    await t.invite(a);
    const token = await issuedToken(t, a);
    const results = await Promise.all([verify(t, token), verify(t, token), verify(t, token)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400, 400]);
    expect(await sessionCount(t, a)).toBe(1);
  });

  it('TC-AU-006 an address that may not sign in gets the identical response and no email', async () => {
    const alice = email('alice');
    const mallory = email('mallory');
    await t.invite(alice);
    const strip = (r: Awaited<ReturnType<typeof requestLink>>) => {
      const headers: Record<string, unknown> = { ...r.headers };
      delete headers['x-request-id'];
      delete headers['date'];
      return { status: r.statusCode, headers, body: r.body };
    };
    const a = strip(await requestLink(t, alice));
    const m = strip(await requestLink(t, mallory));
    expect(m).toEqual(a);
    expect(a.status).toBe(202);
    await t.api.magicLinks.settled();
    expect(t.memoryMailer.to(alice)).toHaveLength(1);
    expect(t.memoryMailer.to(mallory)).toHaveLength(0);
    const users = await t.database.db.execute(sql`select 1 from users where email = ${mallory}`);
    const links = await t.database.db.execute(
      sql`select 1 from magic_links where email = ${mallory}`,
    );
    expect(users.rows).toHaveLength(0);
    expect(links.rows).toHaveLength(0);
  });

  it('TC-AU-008 at most 5 links per email and per IP per hour (SEC-19)', async () => {
    const one = email('limited');
    for (let i = 0; i < 5; i++)
      expect((await requestLink(limits, one, { xff: `203.0.113.${String(i)}` })).statusCode).toBe(
        202,
      );
    const sixth = await requestLink(limits, one, { xff: '203.0.113.99' });
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json()).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(sixth.headers['retry-after'])).toBeLessThanOrEqual(3600);

    for (let i = 0; i < 5; i++)
      expect(
        (await requestLink(limits, email(`ip${String(i)}`), { xff: '198.51.100.20' })).statusCode,
      ).toBe(202);
    const fromIp = await requestLink(limits, email('ip5'), { xff: '198.51.100.20' });
    expect(fromIp.statusCode).toBe(429);
    expect(fromIp.headers['content-type']).toMatch(/^application\/problem\+json(;|$)/);

    // A new hour opens a new window.
    limits.clock.advance(HOUR);
    expect((await requestLink(limits, email('ip6'), { xff: '198.51.100.20' })).statusCode).toBe(
      202,
    );
  });

  it('TC-AU-039 refused requests never count against the address they name; a +tag is the same inbox (LR-75, LR-77)', async () => {
    const victim = email('victim');
    await limits.invite(victim);
    // An asker over their own limit names the victim again and again: all refused, none counted.
    for (let i = 0; i < 5; i++)
      await requestLink(limits, email(`burn${String(i)}`), { xff: '198.51.100.66' });
    for (let i = 0; i < 6; i++)
      expect((await requestLink(limits, victim, { xff: '198.51.100.66' })).statusCode).toBe(429);
    const own = await requestLink(limits, victim, { xff: '203.0.113.200' });
    expect(own.statusCode).toBe(202);

    // you+1@… to you+5@… are one address to the limiter.
    const [local, domain] = email('tagged').split('@');
    for (let i = 1; i <= 5; i++)
      expect(
        (
          await requestLink(limits, `${local ?? ''}+${String(i)}@${domain ?? ''}`, {
            xff: `192.0.2.${String(i)}`,
          })
        ).statusCode,
      ).toBe(202);
    const sixth = await requestLink(limits, `${local ?? ''}+6@${domain ?? ''}`, {
      xff: '192.0.2.99',
    });
    expect(sixth.statusCode).toBe(429);
  });

  it('TC-AU-040 a daily ceiling on emails to addresses without an account; accounts still sign in (LR-77)', async () => {
    const open = await createTestApi({
      env: {
        SIGNUP_MODE: 'open',
        LIMIT_SIGNUP_EMAILS_PER_DAY: '3',
        LIMIT_MAGIC_LINKS_PER_HOUR: '1000',
      },
    });
    try {
      const member = email('ceiling-member');
      await open.signIn(member);
      const strangers = [1, 2, 3, 4].map((i) => email(`ceiling-${String(i)}`));
      // Each email goes out in the background; settle each one so the fourth is the one refused.
      for (const s of strangers) {
        expect((await requestLink(open, s)).statusCode).toBe(202);
        await open.api.magicLinks.settled();
      }
      expect((await requestLink(open, member)).statusCode).toBe(202);
      await open.api.magicLinks.settled();
      expect(strangers.map((s) => open.memoryMailer.to(s).length)).toEqual([1, 1, 1, 0]);
      expect(open.memoryMailer.to(member)).toHaveLength(1);
      expect(open.logs.text()).toContain('sign-up email ceiling reached');
      open.clock.advance(24 * HOUR);
      const nextDay = email('ceiling-5');
      expect((await requestLink(open, nextDay)).statusCode).toBe(202);
      await open.api.magicLinks.settled();
      expect(open.memoryMailer.to(nextDay)).toHaveLength(1);
    } finally {
      await open.close();
    }
  });

  it('TC-AU-032 a spoofed left-most X-Forwarded-For does not reset the per-IP limit (OQ-08)', async () => {
    const send = (i: number) =>
      requestLink(limits, email(`spoof${String(i)}`), {
        ip: '10.0.0.2',
        xff: `6.6.6.${String(i)}, 198.51.100.77`,
      });
    for (let i = 0; i < 5; i++) expect((await send(i)).statusCode).toBe(202);
    expect((await send(5)).statusCode).toBe(429);
  });

  it('fails closed when Redis is unavailable (OQ-39)', async () => {
    await disconnectRedis(limits.redis);
    try {
      const res = await requestLink(limits, email('down'));
      expect(res.statusCode).toBe(429);
      expect(res.headers['retry-after']).toBe('5');
    } finally {
      await reconnectRedis(limits.redis);
    }
  });

  it('TC-AU-009 garbage tokens are rejected without errors', async () => {
    for (const token of [
      '',
      'a'.repeat(10),
      'a'.repeat(200),
      '!'.repeat(43),
      `${'a'.repeat(42)}=`,
    ]) {
      const res = await verify(t, token);
      expect(res.statusCode, token).toBe(400);
      expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    const noParam = await t.request('GET', '/v1/auth/magic-link/verify');
    expect(noParam.headers.location).toBe('/sign-in?error=link_invalid');
    const twice = await t.request(
      'GET',
      `/v1/auth/magic-link/verify?token=${'a'.repeat(43)}&token=${'b'.repeat(43)}`,
    );
    expect(twice.headers.location).toBe('/sign-in?error=link_invalid');
    // Well-formed but unknown.
    expect((await verify(t, 'A'.repeat(43))).json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
    const errors = t.logs
      .entries()
      .filter((e) => typeof e['level'] === 'number' && e['level'] >= 50);
    expect(errors).toEqual([]);
  });
});

describe('the sign-in code in the email (OQ-115, SEC-12, SEC-19)', () => {
  /** The code in the newest email to `address`. */
  const codeOf = (api: TestApi, address: string) => {
    const text = api.memoryMailer.to(address).at(-1)?.text ?? '';
    const code = /Or enter this code on the sign-in page:\n\n(\d{6})\n/u.exec(text)?.[1];
    if (code === undefined) throw new Error(`no code for ${address}`);
    return code;
  };
  const withCode = (api: TestApi, address: string, code: string, ip?: string) =>
    api.request('POST', '/v1/auth/magic-link/code', {
      body: { email: address, code },
      ...(ip === undefined ? {} : { remoteAddress: ip }),
    });
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  it('TC-AU-044 the code signs in once, uses up its link, and is stored only keyed', async () => {
    const a = email('code-once');
    await t.invite(a);
    const token = await issuedToken(t, a);
    const code = codeOf(t, a);
    expect(code).toMatch(/^\d{6}$/u);
    // Neither the code nor a plain hash of it is stored; the column holds a keyed hash.
    const stored = await t.database.db.execute<{ code_hash: string | null }>(
      sql`select code_hash from magic_links where token_hash = ${sha256Hex(token)}`,
    );
    const hash = stored.rows[0]?.code_hash ?? '';
    expect(hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(hash).not.toBe(sha256Hex(code));
    expect(hash).not.toContain(code);
    // The subject and the preview line, which lock screens show, don't carry it.
    const mail = t.memoryMailer.to(a).at(-1);
    expect(mail?.subject).not.toContain(code);
    // Another address can't use it; this one signs in; then the code and the link are gone.
    const other = email('code-other');
    await t.invite(other);
    expect((await withCode(t, other, code)).json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
    const res = await withCode(t, a.toUpperCase(), code);
    expect(res.statusCode).toBe(200);
    expect(setCookies(res).some((c) => c.startsWith('__Host-dp_session='))).toBe(true);
    expect(await sessionCount(t, a)).toBe(1);
    expect((await withCode(t, a, code)).json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
    expect((await verify(t, token)).json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
    // And the other way: the link used first kills its code.
    const second = await issuedToken(t, a);
    const secondCode = codeOf(t, a);
    expect((await verify(t, second)).statusCode).toBe(200);
    expect((await withCode(t, a, secondCode)).json()).toMatchObject({
      code: 'MAGIC_LINK_INVALID',
    });
    const audit = await t.database.db.execute<{ meta: unknown }>(
      sql`select a.meta from audit_log a join users u on u.id = a.user_id where u.email = ${a} and a.action = 'login' order by a.created_at`,
    );
    expect(audit.rows.map((r) => r.meta)).toEqual([
      { method: 'magic_code' },
      { method: 'magic_link' },
    ]);
  });

  it('TC-AU-045 a code expires with its link; a wrong, expired or unknown one answers the same', async () => {
    const a = email('code-expiry');
    await t.invite(a);
    await issuedToken(t, a);
    const code = codeOf(t, a);
    t.clock.advance(15 * 60 * 1000 + 1000);
    const expired = await withCode(t, a, code, '198.51.100.7');
    const unknown = await withCode(t, email('code-nobody'), code, '198.51.100.7');
    for (const res of [expired, unknown]) {
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'MAGIC_LINK_INVALID' });
      expect(setCookies(res)).toEqual([]);
    }
    expect(expired.json<{ detail: string }>().detail).toBe(
      unknown.json<{ detail: string }>().detail,
    );
    for (const bad of ['12345', '1234567', 'abcdef', ''])
      expect((await withCode(t, a, bad)).statusCode, bad).toBe(400);
  });

  it('TC-AU-046 five tries per address in 15 minutes, right or wrong, and 30 per network (SEC-19)', async () => {
    const a = email('code-guess');
    await t.invite(a);
    await issuedToken(t, a);
    const code = codeOf(t, a);
    for (let i = 0; i < 5; i++)
      expect((await withCode(t, a, wrong(code), `203.0.113.${String(i)}`)).statusCode).toBe(400);
    // The sixth try is refused before the code is looked at, even the right code from elsewhere.
    expect((await withCode(t, a, code, '203.0.113.99')).statusCode).toBe(429);
    expect(await sessionCount(t, a)).toBe(0);
    // A new window: the right code works (the link is still alive).
    t.clock.advance(15 * 60 * 1000 + 1000);
    await issuedToken(t, a);
    expect((await withCode(t, a, codeOf(t, a), '203.0.113.99')).statusCode).toBe(200);
    // One network trying many addresses stops at 30.
    let last = 0;
    for (let i = 0; i < 31; i++)
      last = (await withCode(t, email(`code-spray-${String(i)}`), '000000', '192.0.2.50'))
        .statusCode;
    expect(last).toBe(429);
  });
});
