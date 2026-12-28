// TEST-PLAN §3.5 TC-AU-030: no auth secret reaches the logs (SEC-03). Runs the auth flows with
// trace-level logging and searches the capture for every token, code and cookie it saw.
import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { cookieValue, createTestApi, email, linkToken, type TestApi } from '../testing/harness.ts';
import { type GithubMock, mockGithub } from '../testing/github-mock.ts';

let t: TestApi;
let gh: GithubMock | undefined;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});
afterEach(() => {
  gh?.restore();
});

describe('auth logging (SEC-03)', () => {
  it('TC-AU-030 magic tokens, session tokens, cookies, OAuth codes and verifiers are never logged', async () => {
    const seen: string[] = [];
    const alice = email('alice');
    await t.invite(alice);

    await t.request('POST', '/v1/auth/magic-link', {
      body: { email: alice, password: TEST_SECRET },
    });
    await t.request('POST', '/v1/auth/magic-link', { body: { email: alice } });
    await t.api.magicLinks.settled();
    const token = linkToken(
      t.memoryMailer.to(alice)[0] ?? { to: '', subject: '', text: '', html: '' },
    );
    seen.push(token);
    const login = await t.openLink(token);
    const session = cookieValue(login, '__Host-dp_session') ?? '';
    seen.push(session);
    await t.openLink(token); // reuse
    await t.openLink(TEST_SECRET);
    await t.request('GET', '/v1/me', {
      cookie: `__Host-dp_session=${session}`,
      headers: { authorization: `Bearer ${TEST_SECRET}` },
    });
    await t.request('GET', '/v1/me', { cookie: `__Host-dp_session=${TEST_SECRET}` });

    gh = mockGithub();
    gh.account = { id: 4242, primaryEmail: alice };
    const start = await t.request('GET', '/v1/auth/github/start');
    const sealed = cookieValue(start, 'dp_oauth') ?? '';
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const verifier = (
      JSON.parse(Buffer.from(sealed.split('.')[0] ?? '', 'base64url').toString()) as { v: string }
    ).v;
    seen.push(sealed, state, verifier, 'oauthcode-7d1f9a');
    const cb = await t.request(
      'GET',
      `/v1/auth/github/callback?code=oauthcode-7d1f9a&state=${state}`,
      { cookie: `dp_oauth=${sealed}` },
    );
    const ghSession = cookieValue(cb, '__Host-dp_session') ?? '';
    seen.push(ghSession, 'gho_mock_access');
    gh.tokenStatus = 401;
    const again = await t.request('GET', '/v1/auth/github/start');
    const sealed2 = cookieValue(again, 'dp_oauth') ?? '';
    const state2 = new URL(String(again.headers.location)).searchParams.get('state') ?? '';
    seen.push(sealed2, state2, 'oauthcode-failing');
    await t.request('GET', `/v1/auth/github/callback?code=oauthcode-failing&state=${state2}`, {
      cookie: `dp_oauth=${sealed2}`,
    });

    await t.request('POST', '/v1/auth/logout', { cookie: `__Host-dp_session=${session}` });
    await t.request('DELETE', '/v1/me', {
      cookie: `__Host-dp_session=${ghSession}`,
      body: { confirm: TEST_SECRET },
    });

    const logs = t.logs.text();
    expect(t.logs.lines.length).toBeGreaterThan(20);
    expect(logs).toContain('/v1/auth/magic-link/verify');
    for (const secret of [...seen, TEST_SECRET]) {
      expect(secret.length).toBeGreaterThan(8);
      expect(logs, 'a secret reached the logs').not.toContain(secret);
    }
  });
});
