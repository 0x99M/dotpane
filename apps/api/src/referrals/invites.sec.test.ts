// Invite links are not a way in (FR-01.3, OQ-100) and invites are the inviter's own (SEC-11).
import { authRepository } from '@dotpane/db';
import { InvitesResponseSchema } from '@dotpane/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type GithubMock, mockGithub } from '../testing/github-mock.ts';
import { cookieValue, createTestApi, email, linkToken, type TestApi } from '../testing/harness.ts';

let t: TestApi;
let gh: GithubMock;
beforeAll(async () => {
  t = await createTestApi({ env: { LIMIT_MAGIC_LINKS_PER_HOUR: '1000' } });
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => {
  gh = mockGithub();
});
afterEach(() => {
  gh.restore();
});

async function codeOf(cookie: string): Promise<string> {
  const res = await t.request('GET', '/v1/invites', { cookie });
  return InvitesResponseSchema.parse(res.json()).code;
}

describe('invite links and the invite list', () => {
  it('TC-RF-008 a valid invite cookie lets nobody in who is not on the invite list', async () => {
    const inviter = await t.signIn(email('rf8'));
    const ref = `dp_ref=${await codeOf(inviter.cookie)}`;
    const repo = authRepository(t.database.db);

    // Magic link: no link is sent to an address that isn't invited, cookie or not.
    const stranger = email('rf8-stranger');
    const asked = await t.request('POST', '/v1/auth/magic-link', {
      body: { email: stranger },
      cookie: ref,
    });
    expect(asked.statusCode).toBe(202);
    await t.api.magicLinks.settled();
    expect(t.memoryMailer.to(stranger)).toEqual([]);

    // A link sent while invited, used after the invite was removed, is refused even with the cookie.
    const removed = email('rf8-removed');
    await t.invite(removed);
    await t.request('POST', '/v1/auth/magic-link', { body: { email: removed } });
    await t.api.magicLinks.settled();
    const sent = t.memoryMailer.to(removed).at(-1);
    if (sent === undefined) throw new Error('no link');
    await repo.invites.remove(removed);
    const verify = await t.openLink(linkToken(sent), {
      cookie: ref,
    });
    expect(verify.json()).toMatchObject({ code: 'INVITE_REQUIRED' });
    expect(cookieValue(verify, '__Host-dp_session')).toBeUndefined();

    // GitHub: refused the same way.
    gh.account = { id: 77_001, primaryEmail: stranger };
    const start = await t.request('GET', '/v1/auth/github/start');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const callback = await t.request(
      'GET',
      `/v1/auth/github/callback?code=mockcode&state=${state}`,
      { cookie: `dp_oauth=${cookieValue(start, 'dp_oauth') ?? ''}; ${ref}` },
    );
    expect(callback.headers.location).toBe('/sign-in?error=invite_required');

    // No account and no referral was made for either address.
    expect(await repo.users.byEmail(stranger)).toBeUndefined();
    expect(await repo.users.byEmail(removed)).toBeUndefined();
    const rows = await t.database.pool.query('select 1 from referrals where inviter_id = $1', [
      inviter.userId,
    ]);
    expect(rows.rowCount).toBe(0);
    // The cookie is not a session either.
    expect((await t.request('GET', '/v1/me', { cookie: ref })).statusCode).toBe(401);
  });

  it('TC-RF-009 a user sees only their own invites, never another user’s code or people', async () => {
    const a = await t.signIn(email('rf9-a'));
    const b = await t.signIn(email('rf9-b'));
    const aCode = await codeOf(a.cookie);
    const friend = email('rf9-friend');
    await t.invite(friend);
    await t.request('POST', '/v1/auth/magic-link', { body: { email: friend } });
    await t.api.magicLinks.settled();
    const sent = t.memoryMailer.to(friend).at(-1);
    if (sent === undefined) throw new Error('no link');
    await t.openLink(linkToken(sent), {
      cookie: `dp_ref=${aCode}`,
    });
    const seenByB = InvitesResponseSchema.parse(
      (await t.request('GET', '/v1/invites', { cookie: b.cookie })).json(),
    );
    expect(seenByB.code).not.toBe(aCode);
    expect(seenByB).toMatchObject({ signedUp: 0, qualified: 0, monthsEarned: 0, people: [] });
    const seenByA = InvitesResponseSchema.parse(
      (await t.request('GET', '/v1/invites', { cookie: a.cookie })).json(),
    );
    expect(seenByA.signedUp).toBe(1);
    // Query strings can't ask for anyone else's.
    const probe = await t.request('GET', `/v1/invites?userId=${a.userId}&code=${aCode}`, {
      cookie: b.cookie,
    });
    expect(InvitesResponseSchema.parse(probe.json()).people).toEqual([]);
  });
});
