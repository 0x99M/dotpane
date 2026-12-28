// OAuth for agents (FR-14.6, SEC-25): the edges of registration, the consent checks, the token
// and revocation endpoints and Disconnect that the end-to-end suite (oauth.sec.test.ts) doesn't
// walk: missing or odd parameters, bodies that aren't objects, unknown client addresses, codes
// used late or from elsewhere, and connections that have already ended.
import { randomToken, sha256Base64Url } from '@dotpane/crypto';
import { applySubscriptionUpdate, schema } from '@dotpane/db';
import { OAUTH } from '@dotpane/shared';
import { eq } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakePaddle, PADDLE_TEST_PRICES, paddleTestEnv } from '../testing/fake-paddle.ts';
import { APP_ORIGIN, createTestApi, email, type TestApi } from '../testing/harness.ts';

const RESOURCE = `${APP_ORIGIN}/api/v1/mcp`;
const REDIRECT = 'https://agent.example/oauth/callback';
const SECOND = 'https://agent.example/oauth/other';
/** A peer that isn't an IP address: the client address is unknown. */
const UNKNOWN_PEER = 'not-an-address';

let t: TestApi;
let paddle: FakePaddle;
beforeAll(async () => {
  paddle = new FakePaddle();
  t = await createTestApi({ env: paddleTestEnv(), paddle });
});
afterAll(async () => {
  await t.close();
});

let updates = 0;
async function onMax(label: string) {
  const address = email(label);
  const s = await t.signIn(address);
  expect(
    (
      await t.request('POST', '/v1/billing/checkout', {
        cookie: s.cookie,
        body: { plan: 'max', period: 'month' },
      })
    ).statusCode,
  ).toBe(200);
  updates += 1;
  await applySubscriptionUpdate(t.database.db, {
    paddleCustomerId: paddle.customers.get(address) ?? '',
    subscriptionId: `sub_01${label.replace(/[^a-z0-9]/g, '')}`.padEnd(30, '0').slice(0, 30),
    status: 'active',
    priceId: PADDLE_TEST_PRICES.maxMonth,
    period: 'month',
    currentPeriodEndsAt: new Date(t.clock.now().getTime() + 30 * 86_400_000),
    cancelsAt: null,
    occurredAt: new Date(t.clock.now().getTime() - 60_000 + updates),
  });
  return s;
}

const post = (
  path: string,
  body: unknown,
  over: { type?: string | null; remoteAddress?: string } = {},
) =>
  t.request('POST', path, {
    raw: true,
    headers: over.type === null ? {} : { 'content-type': over.type ?? 'application/json' },
    ...(body === undefined ? {} : { body }),
    ...(over.remoteAddress === undefined ? {} : { remoteAddress: over.remoteAddress }),
  });
const form = (fields: Record<string, string>, remoteAddress?: string) =>
  post('/v1/oauth/token', new URLSearchParams(fields).toString(), {
    type: 'application/x-www-form-urlencoded',
    ...(remoteAddress === undefined ? {} : { remoteAddress }),
  });
const register = async (uris: string[] = [REDIRECT], name = 'Agent') => {
  const res = await post('/v1/oauth/register', { client_name: name, redirect_uris: uris });
  expect(res.statusCode).toBe(201);
  return res.json<{ client_id: string }>().client_id;
};
const errorOf = (res: LightMyRequestResponse) => [
  res.statusCode,
  res.json<{ error: string }>().error,
];
function pkce() {
  const verifier = randomToken(48);
  return { verifier, challenge: sha256Base64Url(verifier) };
}
const params = (
  clientId: string,
  challenge: string,
  over: Record<string, string | undefined> = {},
) => {
  const all: Record<string, string | undefined> = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'st-1',
    scope: 'mcp:read mcp:build',
    resource: RESOURCE,
    ...over,
  };
  return Object.fromEntries(
    Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined),
  );
};
const describeRequest = (cookie: string, p: Record<string, string>) =>
  t.request('GET', `/v1/oauth/authorize/request?${new URLSearchParams(p).toString()}`, { cookie });
const consent = (
  cookie: string,
  p: Record<string, string>,
  decision: 'allow' | 'deny' = 'allow',
  access: 'read' | 'build' = 'read',
) => t.request('POST', '/v1/oauth/authorize', { cookie, body: { params: p, decision, access } });
const grantsOf = async (userId: string) =>
  t.database.db.select().from(schema.oauthGrants).where(eq(schema.oauthGrants.userId, userId));

/** A code for a new client, allowed by the user, and what is needed to exchange it. */
async function codeFor(cookie: string) {
  const clientId = await register();
  const { verifier, challenge } = pkce();
  const res = await consent(cookie, params(clientId, challenge));
  expect(res.statusCode).toBe(200);
  const code = new URL(res.json<{ redirect: string }>().redirect).searchParams.get('code') ?? '';
  expect(code).toMatch(/^dp_oac_/);
  return { clientId, verifier, code };
}
const exchange = (
  c: { clientId: string; verifier: string; code: string },
  over: Record<string, string | undefined> = {},
) =>
  form(
    Object.fromEntries(
      Object.entries<string | undefined>({
        grant_type: 'authorization_code',
        code: c.code,
        redirect_uri: REDIRECT,
        client_id: c.clientId,
        code_verifier: c.verifier,
        ...over,
      }).filter((e): e is [string, string] => e[1] !== undefined),
    ),
  );
const mcpStatus = async (token: string) =>
  (
    await t.request('POST', '/v1/mcp', {
      raw: true,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', id: 1, method: 'ping' },
    })
  ).statusCode;

describe('OAuth registration edges (FR-14.6)', () => {
  it('refuses a body that is not an object, a return address that is too long or not a URL', async () => {
    expect(errorOf(await post('/v1/oauth/register', '"just a string"'))).toEqual([
      400,
      'invalid_redirect_uri',
    ]);
    const long = `https://agent.example/${'a'.repeat(OAUTH.maxUrlLength)}`;
    expect(errorOf(await post('/v1/oauth/register', { redirect_uris: [long] }))).toEqual([
      400,
      'invalid_redirect_uri',
    ]);
    expect(
      errorOf(await post('/v1/oauth/register', { redirect_uris: ['agent.example/callback'] })),
    ).toEqual([400, 'invalid_redirect_uri']);
    expect(errorOf(await post('/v1/oauth/register', { redirect_uris: [REDIRECT, 42] }))).toEqual([
      400,
      'invalid_redirect_uri',
    ]);
    expect(
      errorOf(await post('/v1/oauth/register', { redirect_uris: [REDIRECT], grant_types: 'x' })),
    ).toEqual([400, 'invalid_client_metadata']);
  });

  it('names a client without a usable client_name after its return address host', async () => {
    for (const client_name of [undefined, 42, '   ']) {
      const res = await post('/v1/oauth/register', {
        ...(client_name === undefined ? {} : { client_name }),
        redirect_uris: ['https://cb.agent.example/return', 'https://second.example/x'],
        grant_types: ['authorization_code'],
        token_endpoint_auth_method: 'none',
      });
      expect(res.statusCode, String(client_name)).toBe(201);
      expect(res.json()).toMatchObject({ client_name: 'cb.agent.example' });
    }
  });

  it('registers a client from an unknown address, storing no address', async () => {
    const res = await post(
      '/v1/oauth/register',
      { client_name: 'Unknown peer', redirect_uris: [REDIRECT, REDIRECT] },
      { remoteAddress: UNKNOWN_PEER },
    );
    expect(res.statusCode).toBe(201);
    const { client_id: id, redirect_uris: uris } = res.json<{
      client_id: string;
      redirect_uris: string[];
    }>();
    // A repeated return address is kept once.
    expect(uris).toEqual([REDIRECT]);
    const [row] = await t.database.db
      .select()
      .from(schema.oauthClients)
      .where(eq(schema.oauthClients.id, id));
    expect(row).toMatchObject({ name: 'Unknown peer', redirectUris: [REDIRECT], createdIp: null });
  });
});

describe('OAuth consent edges (FR-14.6, SEC-25)', () => {
  it('without client_id, or with no redirect_uri when the app has several, nothing is shown', async () => {
    const max = await onMax('oauth-int-consent-client');
    const { challenge } = pkce();
    const two = await register([REDIRECT, SECOND]);
    for (const p of [
      params('', challenge, { client_id: undefined }),
      params(two, challenge, { redirect_uri: undefined }),
    ]) {
      const res = await describeRequest(max.cookie, p);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });

  it('with no redirect_uri, an app with one return address uses it; no scope asks for both', async () => {
    const max = await onMax('oauth-int-consent-defaults');
    const one = await register();
    const { challenge } = pkce();
    const p = params(one, challenge, { redirect_uri: undefined, scope: undefined });
    expect((await describeRequest(max.cookie, p)).json()).toEqual({
      redirect: null,
      client: { name: 'Agent', redirectHost: 'agent.example' },
      maxAccess: 'build',
      onMax: true,
    });
    expect(
      (await describeRequest(max.cookie, params(one, challenge, { scope: 'mcp:read' }))).json(),
    ).toMatchObject({ maxAccess: 'read' });
    // Allowed without state: the code comes back without one.
    const allowed = await consent(
      max.cookie,
      params(one, challenge, { state: undefined }),
      'allow',
      'build',
    );
    const back = new URL(allowed.json<{ redirect: string }>().redirect);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get('code')).toMatch(/^dp_oac_/);
    expect(back.searchParams.has('state')).toBe(false);
    expect(back.searchParams.get('iss')).toBe(APP_ORIGIN);
  });

  it('an empty scope, a resource that is not a URL, a long state or a bad request without state go back to the app as errors', async () => {
    const max = await onMax('oauth-int-consent-errors');
    const clientId = await register();
    const { challenge } = pkce();
    const long = 's'.repeat(501);
    const cases: [Record<string, string | undefined>, string, string | null][] = [
      [{ scope: ' ' }, 'invalid_scope', 'st-1'],
      [{ resource: 'not a url' }, 'invalid_target', 'st-1'],
      [{ state: long }, 'invalid_request', long],
      [{ response_type: 'token', state: undefined }, 'unsupported_response_type', null],
    ];
    for (const [over, error, state] of cases) {
      const res = await describeRequest(max.cookie, params(clientId, challenge, over));
      const back = new URL(res.json<{ redirect: string }>().redirect);
      expect([back.searchParams.get('error'), back.searchParams.get('state')], error).toEqual([
        error,
        state,
      ]);
    }
  });

  it('allowing a request that fails its checks sends the error back and grants nothing', async () => {
    const max = await onMax('oauth-int-decide-error');
    const clientId = await register();
    const { challenge } = pkce();
    for (const decision of ['allow', 'deny'] as const) {
      const res = await consent(
        max.cookie,
        params(clientId, challenge, { code_challenge_method: 'plain' }),
        decision,
      );
      expect(res.statusCode).toBe(200);
      const back = new URL(res.json<{ redirect: string }>().redirect);
      expect([
        back.searchParams.get('error'),
        back.searchParams.get('state'),
        back.searchParams.has('code'),
      ]).toEqual(['invalid_request', 'st-1', false]);
    }
    // Denied without state: access_denied, no state.
    const denied = new URL(
      (await consent(max.cookie, params(clientId, challenge, { state: undefined }), 'deny')).json<{
        redirect: string;
      }>().redirect,
    );
    expect([denied.searchParams.get('error'), denied.searchParams.has('state')]).toEqual([
      'access_denied',
      false,
    ]);
    expect(await grantsOf(max.userId)).toEqual([]);
  });
});

describe('OAuth token, revocation and Disconnect edges (FR-14.6, SEC-25)', () => {
  it('a token request without a body, or with a body that is not an object, has no client', async () => {
    expect(errorOf(await post('/v1/oauth/token', undefined, { type: null }))).toEqual([
      401,
      'invalid_client',
    ]);
    const array = await post('/v1/oauth/token', '[]');
    expect(errorOf(array)).toEqual([401, 'invalid_client']);
    expect(array.headers['cache-control']).toBe('no-store');
    const revoked = await post('/v1/oauth/revoke', '[]');
    expect([revoked.statusCode, revoked.json()]).toEqual([200, {}]);
  });

  it('a code without its code or verifier is refused, and the attempt ends the code’s grant', async () => {
    const max = await onMax('oauth-int-token-missing');
    const noCode = await codeFor(max.cookie);
    expect(errorOf(await exchange(noCode, { code: undefined }))).toEqual([400, 'invalid_grant']);
    // The code was never presented, so it still works once.
    expect((await exchange(noCode)).statusCode).toBe(200);

    const noVerifier = await codeFor(max.cookie);
    expect(errorOf(await exchange(noVerifier, { code_verifier: undefined }))).toEqual([
      400,
      'invalid_grant',
    ]);
    expect(errorOf(await exchange(noVerifier))).toEqual([400, 'invalid_grant']);
    expect((await grantsOf(max.userId)).length).toBe(1);
  });

  it('a code from another client, for another return address, or past its two minutes is refused', async () => {
    const max = await onMax('oauth-int-token-mismatch');
    const otherClient = await register();
    const wrongClient = await codeFor(max.cookie);
    expect(errorOf(await exchange(wrongClient, { client_id: otherClient }))).toEqual([
      400,
      'invalid_grant',
    ]);
    const wrongRedirect = await codeFor(max.cookie);
    expect(errorOf(await exchange(wrongRedirect, { redirect_uri: SECOND }))).toEqual([
      400,
      'invalid_grant',
    ]);
    const late = await codeFor(max.cookie);
    t.clock.advance((OAUTH.codeTtlSeconds + 1) * 1000);
    expect(errorOf(await exchange(late))).toEqual([400, 'invalid_grant']);
    // Each failed exchange ended its grant: nothing is connected.
    expect(await grantsOf(max.userId)).toEqual([]);
    expect((await t.request('GET', '/v1/oauth/grants', { cookie: max.cookie })).json()).toEqual([]);
  });

  it('a refresh without its token is refused; requests from an unknown address still work', async () => {
    const max = await onMax('oauth-int-token-unknown-ip');
    const c = await codeFor(max.cookie);
    const tokens = (
      await form(
        {
          grant_type: 'authorization_code',
          code: c.code,
          redirect_uri: REDIRECT,
          client_id: c.clientId,
          code_verifier: c.verifier,
        },
        UNKNOWN_PEER,
      )
    ).json<{ access_token: string; refresh_token: string; scope: string }>();
    expect(tokens.scope).toBe('mcp:read');
    expect(await mcpStatus(tokens.access_token)).toBe(200);
    expect(
      errorOf(await form({ grant_type: 'refresh_token', client_id: c.clientId }, UNKNOWN_PEER)),
    ).toEqual([400, 'invalid_grant']);
    // A missing refresh token is not a reuse: the connection goes on.
    expect(await mcpStatus(tokens.access_token)).toBe(200);
    // Revocation from an unknown address ends the grant.
    const revoked = await post(
      '/v1/oauth/revoke',
      new URLSearchParams({ token: tokens.access_token }).toString(),
      { type: 'application/x-www-form-urlencoded', remoteAddress: UNKNOWN_PEER },
    );
    expect([revoked.statusCode, revoked.json()]).toEqual([200, {}]);
    expect(await mcpStatus(tokens.access_token)).toBe(401);
    // A revocation without a token is still 200, and changes nothing.
    expect(
      (
        await post('/v1/oauth/revoke', '', {
          type: 'application/x-www-form-urlencoded',
          remoteAddress: UNKNOWN_PEER,
        })
      ).statusCode,
    ).toBe(200);
  });

  it('Disconnect works on a connection past its end; the activity log names it as unknown', async () => {
    const max = await onMax('oauth-int-disconnect-expired');
    const c = await codeFor(max.cookie);
    expect((await exchange(c)).statusCode).toBe(200);
    const [grant] = await grantsOf(max.userId);
    const grantId = grant?.id ?? '';
    await t.database.db
      .update(schema.oauthGrants)
      .set({ expiresAt: new Date(t.clock.now().getTime() - 1000) })
      .where(eq(schema.oauthGrants.id, grantId));
    expect((await t.request('GET', '/v1/oauth/grants', { cookie: max.cookie })).json()).toEqual([]);
    expect(
      (await t.request('DELETE', `/v1/oauth/grants/${grantId}`, { cookie: max.cookie })).statusCode,
    ).toBe(204);
    expect(await grantsOf(max.userId)).toEqual([]);
    const activity = (await t.request('GET', '/v1/tokens/activity', { cookie: max.cookie })).json<
      { action: string; tokenName: string | null }[]
    >();
    expect(activity[0]).toMatchObject({ action: 'oauth.revoke', tokenName: null });
    expect(
      (await t.request('DELETE', `/v1/oauth/grants/${grantId}`, { cookie: max.cookie })).statusCode,
    ).toBe(404);
  });
});
