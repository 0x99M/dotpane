// Invite friends through the api (FR-16.7, FR-16.8, OQ-100): GET /invites, and an account made
// through an invite link is recorded as invited, by magic link and by GitHub.
import { authRepository } from '@dotpane/db';
import { InviteProgressResponseSchema, InvitesResponseSchema } from '@dotpane/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type GithubMock, mockGithub } from '../testing/github-mock.ts';
import {
  APP_ORIGIN,
  cookieValue,
  createTestApi,
  email,
  linkToken,
  type TestApi,
} from '../testing/harness.ts';
import { expectStatus } from '../testing/resources.ts';
import { maskEmail } from './invites.service.ts';

let t: TestApi;
let open: TestApi;
let gh: GithubMock;
let nextGithubId = 50_000;
beforeAll(async () => {
  t = await createTestApi({ env: { LIMIT_MAGIC_LINKS_PER_HOUR: '1000' } });
  open = await createTestApi({ env: { SIGNUP_MODE: 'open' } });
});
afterAll(async () => {
  await t.close();
  await open.close();
});
beforeEach(() => {
  gh = mockGithub();
});
afterEach(() => {
  gh.restore();
});

async function invites(api: TestApi, cookie: string) {
  const res = await api.request('GET', '/v1/invites', { cookie });
  expect(res.statusCode).toBe(200);
  return InvitesResponseSchema.parse(res.json());
}

/** Signs `address` in by magic link with `cookie` in the browser; returns the redirect. */
async function magicSignIn(api: TestApi, address: string, cookie?: string) {
  const req = await api.request('POST', '/v1/auth/magic-link', { body: { email: address } });
  expect(req.statusCode).toBe(202);
  await api.api.magicLinks.settled();
  const sent = api.memoryMailer.to(address).at(-1);
  if (sent === undefined) return undefined;
  return api.openLink(linkToken(sent), {
    ...(cookie === undefined ? {} : { cookie }),
  });
}

async function githubSignIn(address: string, cookie: string) {
  gh.account = { id: nextGithubId++, primaryEmail: address };
  const start = await t.request('GET', '/v1/auth/github/start');
  const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
  const sealed = cookieValue(start, 'dp_oauth') ?? '';
  return t.request('GET', `/v1/auth/github/callback?code=mockcode&state=${state}`, {
    cookie: `dp_oauth=${sealed}; ${cookie}`,
  });
}

async function inviterOf(api: TestApi, address: string): Promise<string | null | undefined> {
  const user = await authRepository(api.database.db).users.byEmail(address);
  if (user === undefined) return undefined;
  const r = await api.database.pool.query<{ inviter_id: string }>(
    'select inviter_id from referrals where invitee_id = $1',
    [user.id],
  );
  return r.rows[0]?.inviter_id ?? null;
}

describe('GET /invites', () => {
  it('TC-RF-005 the link, the counts and the people, with only the first letter of each address', async () => {
    expect((await t.request('GET', '/v1/invites')).statusCode).toBe(401);
    const inviter = await t.signIn(email('rf5'));
    const first = await invites(t, inviter.cookie);
    expect(first).toEqual({
      link: `${APP_ORIGIN}/i/${first.code}`,
      code: first.code,
      signupOpen: false,
      signedUp: 0,
      qualified: 0,
      monthsEarned: 0,
      nextIn: 3,
      capReached: false,
      people: [],
    });
    expect(first.code).toMatch(/^[a-z0-9]{8}$/);
    expect((await invites(t, inviter.cookie)).code).toBe(first.code);

    // Four friends join through the link; one stays a month, one pays now.
    const friends = [email('rf5-a'), email('rf5-b'), email('rf5-c'), email('rf5-d')];
    for (const [i, address] of friends.entries()) {
      await t.invite(address);
      t.clock.advance(1000);
      const res = await magicSignIn(t, address, `dp_ref=${first.code}`);
      expect(res?.statusCode, String(i)).toBe(200);
    }
    const ids = await Promise.all(
      friends.map(async (f) => (await authRepository(t.database.db).users.byEmail(f))?.id),
    );
    await t.database.pool.query('update referrals set qualified_at = now() where invitee_id = $1', [
      ids[0],
    ]);
    await t.database.pool.query(
      "insert into billing (user_id, paddle_customer_id, subscription_id, status) values ($1, 'ctm_rf5', 'sub_rf5', 'active')",
      [ids[1]],
    );
    await t.database.pool.query(
      'insert into referral_rewards (inviter_id) select $1 from generate_series(1, 12)',
      [inviter.userId],
    );
    const after = await invites(t, inviter.cookie);
    expect(after).toMatchObject({
      signedUp: 4,
      qualified: 1,
      monthsEarned: 12,
      nextIn: 2,
      capReached: true,
    });
    expect(after.people.map((p) => [p.who, p.status])).toEqual([
      [maskEmail(friends[3] ?? ''), 'free'],
      [maskEmail(friends[2] ?? ''), 'free'],
      [maskEmail(friends[1] ?? ''), 'paid'],
      [maskEmail(friends[0] ?? ''), 'counted'],
    ]);
    expect(maskEmail('ada@example.com')).toBe('a•••@example.com');

    // OQ-116: how far each is. The one who pays is on day 12 of 30 once the daily check has
    // noted when their paid run began; until then they are paying, with no day yet.
    const progress = async () =>
      InviteProgressResponseSchema.parse(
        expectStatus(
          await t.request('GET', '/v1/invites/progress', { headers: { cookie: inviter.cookie } }),
          200,
        ),
      );
    expect((await progress()).people.map((p) => [p.who, p.status, p.paidDay])).toEqual([
      [maskEmail(friends[3] ?? ''), 'free', null],
      [maskEmail(friends[2] ?? ''), 'free', null],
      [maskEmail(friends[1] ?? ''), 'paid', null],
      [maskEmail(friends[0] ?? ''), 'counted', null],
    ]);
    const elevenDaysAgo = new Date(t.clock.now().getTime() - (11 * 24 + 1) * 3_600_000);
    await t.database.pool.query(
      'update referrals set paid_since = $2 where invitee_id = any($1::uuid[])',
      // Also for one who stopped paying: a day shows only while they pay.
      [[ids[1], ids[2]], elevenDaysAgo],
    );
    const withDay = await progress();
    expect(withDay.daysNeeded).toBe(30);
    expect(withDay.people.map((p) => p.paidDay)).toEqual([null, null, 12, null]);
    expect((await t.request('GET', '/v1/invites/progress')).statusCode).toBe(401);
    // Someone else's people are theirs alone (SEC-11).
    const stranger = await t.signIn(email('rf5-stranger'));
    expect(
      expectStatus<{ people: unknown[] }>(
        await t.request('GET', '/v1/invites/progress', { headers: { cookie: stranger.cookie } }),
        200,
      ).people,
    ).toEqual([]);
    // No address appears in full.
    for (const f of friends) expect(JSON.stringify(after)).not.toContain(f.split('@')[0]);

    // In open sign-up the page says so.
    const someone = await open.signIn(email('rf5-open'));
    expect((await invites(open, someone.cookie)).signupOpen).toBe(true);
  });
});

describe('who invited a new account', () => {
  it('TC-RF-007 a new account through a link is recorded, by magic link and GitHub; nothing else is', async () => {
    const inviter = await t.signIn(email('rf7'));
    const { code } = await invites(t, inviter.cookie);

    // Magic link, new account.
    const viaLink = email('rf7-link');
    await t.invite(viaLink);
    expect((await magicSignIn(t, viaLink, `dp_ref=${code}`))?.statusCode).toBe(200);
    expect(await inviterOf(t, viaLink)).toBe(inviter.userId);

    // GitHub, new account.
    const viaGithub = email('rf7-github');
    await t.invite(viaGithub);
    expect((await githubSignIn(viaGithub, `dp_ref=${code}`)).headers.location).toBe('/');
    expect(await inviterOf(t, viaGithub)).toBe(inviter.userId);

    // An existing account signing in through a link is never recorded, by either method.
    const existing = email('rf7-existing');
    await t.signIn(existing);
    expect((await magicSignIn(t, existing, `dp_ref=${code}`))?.statusCode).toBe(200);
    expect((await githubSignIn(existing, `dp_ref=${code}`)).headers.location).toBe('/');
    expect(await inviterOf(t, existing)).toBeNull();

    // An unknown or malformed code never stops a sign-up, and records nothing.
    for (const bad of ['zzzzzzzz', 'NOTACODE', 'x'.repeat(300), '']) {
      const address = email('rf7-bad');
      await t.invite(address);
      expect((await magicSignIn(t, address, `dp_ref=${bad}`))?.statusCode, bad).toBe(200);
      expect(await inviterOf(t, address)).toBeNull();
    }
    // The inviter's own link, used to sign in again, records nothing.
    expect(
      (
        await magicSignIn(
          t,
          (await authRepository(t.database.db).users.byId(inviter.userId))?.email ?? '',
          `dp_ref=${code}`,
        )
      )?.statusCode,
    ).toBe(200);
    const own = await t.database.pool.query('select 1 from referrals where invitee_id = $1', [
      inviter.userId,
    ]);
    expect(own.rowCount).toBe(0);
    expect((await invites(t, inviter.cookie)).signedUp).toBe(2);
  });
});

describe('the sign-in page says whose invite it is (LR-36)', () => {
  /** Asks for a link for `address` and returns its token, unused. */
  async function tokenFor(address: string) {
    await t.request('POST', '/v1/auth/magic-link', { body: { email: address } });
    await t.api.magicLinks.settled();
    const sent = t.memoryMailer.to(address).at(-1);
    if (sent === undefined) throw new Error(`no link for ${address}`);
    return linkToken(sent);
  }
  const peek = (token: string, cookie?: string) =>
    t.request('POST', '/v1/auth/magic-link/peek', {
      body: { token },
      ...(cookie === undefined ? {} : { cookie }),
    });

  it('TC-RF-020 a new account is shown the inviter’s masked address, and “Not invited by them” records no one', async () => {
    const inviterEmail = email('rf20-inviter');
    const inviter = await t.signIn(inviterEmail);
    const { code } = await invites(t, inviter.cookie);
    const ref = `dp_ref=${code}`;

    // A new address through the link: the page names the inviter, masked.
    const yes = email('rf20-yes');
    await t.invite(yes);
    const yesToken = await tokenFor(yes);
    expect((await peek(yesToken, ref)).json()).toEqual({
      email: yes,
      invitedBy: maskEmail(inviterEmail),
    });
    // No link followed, or an unknown code: nothing is said.
    expect((await peek(yesToken)).json()).toEqual({ email: yes });
    expect((await peek(yesToken, 'dp_ref=zzzzzzzz')).json()).toEqual({ email: yes });
    expect((await t.openLink(yesToken, { cookie: ref })).statusCode).toBe(200);
    expect(await inviterOf(t, yes)).toBe(inviter.userId);

    // "Not invited by them": the account is made and no inviter is recorded.
    const no = email('rf20-no');
    await t.invite(no);
    const noToken = await tokenFor(no);
    const declined = await t.request('POST', '/v1/auth/magic-link/verify', {
      cookie: ref,
      body: { token: noToken, invite: false },
    });
    expect(declined.statusCode).toBe(200);
    expect(await authRepository(t.database.db).users.byEmail(no)).toBeDefined();
    expect(await inviterOf(t, no)).toBeNull();

    // An existing account, and the inviter's own link, are never told of an invite.
    expect((await peek(await tokenFor(yes), ref)).json()).toEqual({ email: yes });
    expect((await peek(await tokenFor(inviterEmail), ref)).json()).toEqual({
      email: inviterEmail,
    });
  });
});
