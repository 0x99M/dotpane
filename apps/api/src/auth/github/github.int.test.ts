// TEST-PLAN §3.5: GitHub OAuth with a mocked GitHub (FR-01.2, FR-01.3, OQ-34, OQ-50).
import { sha256Hex } from '@dotpane/crypto';
import { authRepository, isUniqueViolation } from '@dotpane/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  cookieValue,
  createTestApi,
  email,
  setCookies,
  type TestApi,
} from '../../testing/harness.ts';
import { type GithubMock, mockGithub } from '../../testing/github-mock.ts';

let t: TestApi;
let gh: GithubMock;
let nextId = 1000;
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
  const sealed = cookieValue(res, 'dp_oauth') ?? '';
  return {
    res,
    location,
    state: location.searchParams.get('state') ?? '',
    cookie: `dp_oauth=${sealed}`,
    sealed,
  };
}

async function signInWithGithub(
  account: { id: number; primaryEmail: string; verified?: boolean },
  extraCookie = '',
) {
  gh.account = account;
  const s = await start();
  return t.request('GET', `/v1/auth/github/callback?code=mockcode&state=${s.state}`, {
    cookie: extraCookie === '' ? s.cookie : `${s.cookie}; ${extraCookie}`,
  });
}

describe('GitHub sign-in', () => {
  it('TC-AU-033 the sign-in methods say GitHub is on, without a session', async () => {
    const res = await t.request('GET', '/v1/auth/providers');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ github: true });
  });

  it('TC-AU-010 start redirects to GitHub with state, S256 PKCE and the scopes', async () => {
    const { res, location, state, sealed } = await start();
    expect(res.statusCode).toBe(302);
    expect(`${location.origin}${location.pathname}`).toBe(
      'https://github.com/login/oauth/authorize',
    );
    const p = location.searchParams;
    expect(p.get('response_type')).toBe('code');
    expect(p.get('client_id')).toBe('gh-test-client');
    expect(p.get('redirect_uri')).toBe('http://localhost:3000/api/v1/auth/github/callback');
    expect(p.get('scope')).toBe('read:user user:email');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The challenge is S256 of the verifier sealed in the cookie.
    const payload = JSON.parse(Buffer.from(sealed.split('.')[0] ?? '', 'base64url').toString()) as {
      s: string;
      v: string;
    };
    expect(payload.s).toBe(state);
    expect(p.get('code_challenge')).toBe(
      Buffer.from(sha256Hex(payload.v), 'hex').toString('base64url'),
    );
    const cookie = setCookies(res).find((c) => c.startsWith('dp_oauth=')) ?? '';
    expect(cookie).toMatch(/^dp_oauth=[A-Za-z0-9_-]+\.[0-9a-f]{64}; /);
    expect(cookie.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=600',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
  });

  it('the callback exchanges the code with the sealed verifier and clears the state cookie', async () => {
    const address = email('pkce');
    await t.invite(address);
    gh.account = { id: nextId++, primaryEmail: address };
    const s = await start();
    const res = await t.request('GET', `/v1/auth/github/callback?code=mockcode&state=${s.state}`, {
      cookie: s.cookie,
    });
    expect(res.headers.location).toBe('/');
    const verifier = (
      JSON.parse(Buffer.from(s.sealed.split('.')[0] ?? '', 'base64url').toString()) as { v: string }
    ).v;
    const exchange = new URLSearchParams(gh.calls[0]?.body);
    expect(gh.calls[0]?.url).toBe('https://github.com/login/oauth/access_token');
    expect(exchange.get('code')).toBe('mockcode');
    expect(exchange.get('code_verifier')).toBe(verifier);
    expect(exchange.get('grant_type')).toBe('authorization_code');
    expect(setCookies(res)).toContain(
      'dp_oauth=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax',
    );
    expect(cookieValue(res, '__Host-dp_session')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('TC-AU-013 an unverified primary email is refused', async () => {
    const address = email('unverified');
    await t.invite(address);
    const res = await signInWithGithub({ id: nextId++, primaryEmail: address, verified: false });
    expect(res.headers.location).toBe('/sign-in?error=github_email_unverified');
    expect(await authRepository(t.database.db).users.byEmail(address)).toBeUndefined();
  });

  it('TC-AU-014 a GitHub account without an invite cannot create an account', async () => {
    const mallory = email('mallory');
    const res = await signInWithGithub({ id: nextId++, primaryEmail: mallory });
    expect(res.headers.location).toBe('/sign-in?error=invite_required');
    expect(cookieValue(res, '__Host-dp_session')).toBeUndefined();
    expect(await authRepository(t.database.db).users.byEmail(mallory)).toBeUndefined();
  });

  it('creates an invited account with the GitHub profile and marks the invite used', async () => {
    const address = email('newgh');
    await t.invite(address);
    const id = nextId++;
    const res = await signInWithGithub({ id, primaryEmail: address.toUpperCase() });
    expect(res.headers.location).toBe('/');
    const user = await authRepository(t.database.db).users.byEmail(address);
    expect(user).toMatchObject({
      githubId: String(id),
      avatarUrl: `https://avatars.githubusercontent.com/u/${String(id)}`,
    });
    const invite = (await authRepository(t.database.db).invites.list()).find(
      (i) => i.email === address,
    );
    expect(invite?.usedAt).toBeInstanceOf(Date);
  });

  it('TC-AU-015 links to the existing account by primary email, then matches by github_id', async () => {
    const alice = email('alice');
    const { userId } = await t.signIn(alice);
    const id = nextId++;
    const first = await signInWithGithub({ id, primaryEmail: alice });
    expect(first.headers.location).toBe('/');
    const linked = await authRepository(t.database.db).users.byId(userId);
    expect(linked?.githubId).toBe(String(id));
    // GitHub primary email changes: still the same Dotpane user.
    const second = await signInWithGithub({ id, primaryEmail: email('alice-new') });
    expect(second.headers.location).toBe('/');
    const me = await t.request('GET', '/v1/me', {
      cookie: `__Host-dp_session=${cookieValue(second, '__Host-dp_session') ?? ''}`,
    });
    expect(me.json()).toMatchObject({ user: { id: userId, email: alice, githubLinked: true } });
  });

  it('TC-AU-016 a GitHub id links to one user only', async () => {
    const a = await t.signIn(email('owner'));
    const b = await t.signIn(email('other'));
    const id = String(nextId++);
    const repo = authRepository(t.database.db);
    expect(await repo.users.linkGithub(a.userId, id, new Date())).toBe(true);
    let error: unknown;
    try {
      await repo.users.linkGithub(b.userId, id, new Date());
    } catch (e) {
      error = e;
    }
    expect(isUniqueViolation(error)).toBe(true);
    expect((await repo.users.byGithubId(id))?.id).toBe(a.userId);
    expect((await repo.users.byId(b.userId))?.githubId).toBeNull();
  });

  it('an account already linked to another GitHub id is not re-linked by email', async () => {
    const address = email('relink');
    const { userId } = await t.signIn(address);
    await authRepository(t.database.db).users.linkGithub(userId, String(nextId++), new Date());
    const res = await signInWithGithub({ id: nextId++, primaryEmail: address });
    expect(res.headers.location).toBe('/sign-in?error=oauth_failed');
  });

  it('GitHub errors end in oauth_failed without logging provider responses', async () => {
    const address = email('ghdown');
    await t.invite(address);
    gh.tokenStatus = 400;
    expect((await signInWithGithub({ id: nextId++, primaryEmail: address })).headers.location).toBe(
      '/sign-in?error=oauth_failed',
    );
    gh.tokenStatus = 200;
    gh.tokenError = 'bad_verification_code'; // GitHub's usual answer: 200 with an error body
    expect((await signInWithGithub({ id: nextId++, primaryEmail: address })).headers.location).toBe(
      '/sign-in?error=oauth_failed',
    );
    gh.tokenError = undefined;
    gh.userStatus = 500;
    expect((await signInWithGithub({ id: nextId++, primaryEmail: address })).headers.location).toBe(
      '/sign-in?error=oauth_failed',
    );
    gh.userStatus = 200;
    expect(
      (await signInWithGithub({ id: nextId++, primaryEmail: 'not an email' })).headers.location,
    ).toBe('/sign-in?error=oauth_failed');
    expect(t.logs.text()).not.toContain('bad_verification_code');
  });

  it('rotates a session presented at callback time', async () => {
    const address = email('ghrotate');
    const old = await t.signIn(address);
    const res = await signInWithGithub({ id: nextId++, primaryEmail: address }, old.cookie);
    expect(res.headers.location).toBe('/');
    expect((await t.request('GET', '/v1/me', { cookie: old.cookie })).statusCode).toBe(401);
  });
});

describe('GitHub not configured', () => {
  it('TC-AU-033 start and callback fail closed, and the sign-in methods say GitHub is off', async () => {
    const off = await createTestApi({
      env: { GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined },
    });
    try {
      expect((await off.request('GET', '/v1/auth/providers')).json()).toEqual({ github: false });
      expect((await off.request('GET', '/v1/auth/github/start')).headers.location).toBe(
        '/sign-in?error=oauth_failed',
      );
      expect(
        (await off.request('GET', '/v1/auth/github/callback?code=x&state=y')).headers.location,
      ).toBe('/sign-in?error=oauth_failed');
    } finally {
      await off.close();
    }
  });
});
