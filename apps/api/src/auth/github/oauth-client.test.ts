// The GitHub OAuth client (FR-01.2, TDD §12). The callback flow through GithubService is covered by
// github.int.test.ts and github.sec.test.ts; these cases pin the two requests themselves.
import { sha256Hex } from '@dotpane/crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  authorizationUrl,
  exchangeCode,
  OAuthExchangeError,
  s256Challenge,
} from './oauth-client.ts';

const client = {
  clientId: 'gh-client',
  clientSecret: 'gh-secret-value',
  redirectUri: 'https://app.example.test/api/v1/auth/github/callback',
};
const TOKEN_URL = 'https://github.com/login/oauth/access_token';

function stubFetch(respond: (req: Request) => Response | Promise<Response>) {
  const seen: Request[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    seen.push(req.clone());
    return respond(req);
  });
  return seen;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('authorizationUrl', () => {
  it('TC-AU-010 carries code flow, client, redirect, state, scopes and an S256 challenge', () => {
    const verifier = 'v'.repeat(43);
    const url = authorizationUrl('https://github.com/login/oauth/authorize', client, {
      state: 'st',
      verifier,
      scopes: ['read:user', 'user:email'],
    });
    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'gh-client',
      redirect_uri: client.redirectUri,
      state: 'st',
      scope: 'read:user user:email',
      code_challenge_method: 'S256',
      code_challenge: Buffer.from(sha256Hex(verifier), 'hex').toString('base64url'),
    });
    expect(url.search).not.toContain('gh-secret-value');
  });

  it('matches the RFC 7636 appendix B example challenge', () => {
    expect(s256Challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('exchangeCode', () => {
  it('posts the code, verifier and client credentials as a form and returns the token', async () => {
    const seen = stubFetch(() => Response.json({ access_token: 'gho_x', token_type: 'bearer' }));
    await expect(exchangeCode(TOKEN_URL, client, { code: 'c0de', verifier: 'ver' })).resolves.toBe(
      'gho_x',
    );
    const req = seen[0];
    expect(req?.method).toBe('POST');
    expect(req?.url).toBe(TOKEN_URL);
    expect(req?.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(req?.headers.get('accept')).toBe('application/json');
    expect(Object.fromEntries(new URLSearchParams(await req?.text()))).toEqual({
      grant_type: 'authorization_code',
      code: 'c0de',
      redirect_uri: client.redirectUri,
      code_verifier: 'ver',
      client_id: 'gh-client',
      client_secret: 'gh-secret-value',
    });
  });

  const failures: [string, () => Response | Promise<Response>, OAuthExchangeError['reason']][] = [
    // GitHub's own answer to a bad or reused code: HTTP 200 with an error body.
    [
      '200 with an OAuth error body',
      () => Response.json({ error: 'bad_verification_code', error_description: 'gho_echo' }),
      'provider_error',
    ],
    ['a 400', () => Response.json({ error: 'invalid_request' }, { status: 400 }), 'status'],
    ['a 500', () => new Response('oops', { status: 500 }), 'status'],
    ['a non-JSON body', () => new Response('<html>', { status: 200 }), 'body'],
    ['a missing token', () => Response.json({ token_type: 'bearer' }), 'body'],
    ['a non-bearer token', () => Response.json({ access_token: 'x', token_type: 'mac' }), 'body'],
    [
      'an oversized body',
      () => Response.json({ access_token: 'x'.repeat(20_000), token_type: 'bearer' }),
      'body',
    ],
    [
      'a network error',
      () => Promise.reject(new TypeError('fetch failed: gh-secret-value')),
      'network',
    ],
  ];
  it.each(failures)('refuses %s without echoing provider text', async (_name, respond, reason) => {
    stubFetch(respond);
    const err = await exchangeCode(TOKEN_URL, client, { code: 'c', verifier: 'v' }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(OAuthExchangeError);
    expect((err as OAuthExchangeError).reason).toBe(reason);
    expect((err as Error).message).not.toMatch(/gho_echo|gh-secret-value|bad_verification/);
  });

  it('does not follow redirects and sets an abort signal', async () => {
    const seen = stubFetch(() => Response.json({ access_token: 'x', token_type: 'bearer' }));
    await exchangeCode(TOKEN_URL, client, { code: 'c', verifier: 'v' });
    expect(seen[0]?.redirect).toBe('error');
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });
});
