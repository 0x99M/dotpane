// TEST-PLAN §3.5: OAuth state and PKCE tampering (FR-01.2). No token exchange may happen.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { cookieValue, createTestApi, email, type TestApi } from '../../testing/harness.ts';
import { type GithubMock, mockGithub } from '../../testing/github-mock.ts';

let t: TestApi;
let gh: GithubMock;
beforeAll(async () => {
  t = await createTestApi();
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

async function start() {
  const res = await t.request('GET', '/v1/auth/github/start');
  const location = new URL(String(res.headers.location));
  return {
    state: location.searchParams.get('state') ?? '',
    sealed: cookieValue(res, 'dp_oauth') ?? '',
  };
}

const callback = (query: string, cookie?: string) =>
  t.request('GET', `/v1/auth/github/callback?${query}`, cookie === undefined ? {} : { cookie });

describe('OAuth state and PKCE', () => {
  it('TC-AU-011 a mismatched or missing state is refused before any exchange', async () => {
    const address = email('state');
    await t.invite(address);
    gh.account = { id: 1, primaryEmail: address };
    const s = await start();
    const other = await start();
    for (const res of [
      await callback(`code=c&state=${other.state}`, `dp_oauth=${s.sealed}`),
      await callback(`code=c&state=${s.state}`),
      await callback('code=c', `dp_oauth=${s.sealed}`),
      await callback(`code=c&state=${s.state}&state=${s.state}`, `dp_oauth=${s.sealed}`),
    ]) {
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe('/sign-in?error=oauth_failed');
      expect(cookieValue(res, '__Host-dp_session')).toBeUndefined();
    }
    expect(gh.calls).toEqual([]);
  });

  it('TC-AU-012 a tampered, foreign or expired verifier cookie is refused before any exchange', async () => {
    gh.account = { id: 2, primaryEmail: email('pkce') };
    const s = await start();
    const [payload = '', sig = ''] = s.sealed.split('.');
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      s: string;
      v: string;
      e: number;
    };
    const forged = Buffer.from(
      JSON.stringify({ ...decoded, v: 'attacker-chosen-verifier-0000000000000000000' }),
    ).toString('base64url');
    for (const cookie of [
      `dp_oauth=${forged}.${sig}`,
      `dp_oauth=${payload}`,
      `dp_oauth=${payload}.${'0'.repeat(64)}`,
      '',
    ]) {
      const res = await callback(`code=c&state=${s.state}`, cookie === '' ? undefined : cookie);
      expect(res.headers.location, cookie).toBe('/sign-in?error=oauth_failed');
    }
    // A valid cookie past its 10 minutes.
    t.clock.advance(10 * 60 * 1000 + 1);
    expect(
      (await callback(`code=c&state=${s.state}`, `dp_oauth=${s.sealed}`)).headers.location,
    ).toBe('/sign-in?error=oauth_failed');
    // Empty or oversized codes.
    const fresh = await start();
    expect(
      (await callback(`code=&state=${fresh.state}`, `dp_oauth=${fresh.sealed}`)).headers.location,
    ).toBe('/sign-in?error=oauth_failed');
    expect(
      (await callback(`code=${'x'.repeat(600)}&state=${fresh.state}`, `dp_oauth=${fresh.sealed}`))
        .headers.location,
    ).toBe('/sign-in?error=oauth_failed');
    expect(gh.calls).toEqual([]);
  });
});
