// TC-MCP-009…011 (FR-14.6, SEC-11, SEC-25): OAuth 2.1 for MCP clients, end to end against the
// real api, Postgres and Redis. Max is set the way Paddle's webhook sets it.
import { randomToken, sha256Base64Url } from '@dotpane/crypto';
import { applySubscriptionUpdate, schema } from '@dotpane/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakePaddle, PADDLE_TEST_PRICES, paddleTestEnv } from '../testing/fake-paddle.ts';
import { APP_ORIGIN, createTestApi, email, type TestApi } from '../testing/harness.ts';

const RESOURCE = `${APP_ORIGIN}/api/v1/mcp`;
const REDIRECT = 'https://claude.example/api/mcp/auth_callback';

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
async function onPlan(label: string, priceId: string) {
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
  const u = {
    cookie: s.cookie,
    customerId: paddle.customers.get(address) ?? '',
    subscriptionId: `sub_01${label.replace(/[^a-z0-9]/g, '')}`.padEnd(30, '0').slice(0, 30),
  };
  await setPlan(u, priceId);
  return u;
}
async function setPlan(
  u: { customerId: string; subscriptionId: string },
  priceId: string,
): Promise<void> {
  updates += 1;
  await applySubscriptionUpdate(t.database.db, {
    paddleCustomerId: u.customerId,
    subscriptionId: u.subscriptionId,
    status: 'active',
    priceId,
    period: 'month',
    currentPeriodEndsAt: new Date(t.clock.now().getTime() + 30 * 86_400_000),
    cancelsAt: null,
    occurredAt: new Date(t.clock.now().getTime() - 60_000 + updates),
  });
}

const form = (fields: Record<string, string>) =>
  t.request('POST', '/v1/oauth/token', {
    raw: true,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
async function register(
  body: unknown = { client_name: 'Claude', redirect_uris: [REDIRECT] },
  ip?: string,
) {
  return t.request('POST', '/v1/oauth/register', {
    raw: true,
    headers: { 'content-type': 'application/json' },
    body,
    ...(ip === undefined ? {} : { remoteAddress: ip }),
  });
}
function pkce() {
  const verifier = randomToken(48);
  return { verifier, challenge: sha256Base64Url(verifier) };
}
const authorizeParams = (
  clientId: string,
  challenge: string,
  over: Record<string, string> = {},
) => ({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: REDIRECT,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  state: 'st-123',
  scope: 'mcp:read mcp:build',
  resource: RESOURCE,
  ...over,
});
async function consent(
  cookie: string,
  params: Record<string, string>,
  decision: 'allow' | 'deny' = 'allow',
  access: 'read' | 'build' = 'build',
) {
  return t.request('POST', '/v1/oauth/authorize', { cookie, body: { params, decision, access } });
}
const query = (params: Record<string, string>) => new URLSearchParams(params).toString();
const mcp = (token: string, method = 'ping', params?: unknown) =>
  t.request('POST', '/v1/mcp', {
    raw: true,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: { jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) },
  });
/** Register, consent and exchange: a connected client with its tokens. */
async function connect(cookie: string, access: 'read' | 'build' = 'build') {
  const clientId = (await register()).json<{ client_id: string }>().client_id;
  const { verifier, challenge } = pkce();
  const params = authorizeParams(clientId, challenge);
  const redirect = new URL(
    (await consent(cookie, params, 'allow', access)).json<{ redirect: string }>().redirect,
  );
  const code = redirect.searchParams.get('code') ?? '';
  const tokens = (
    await form({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: RESOURCE,
    })
  ).json<{ access_token: string; refresh_token: string; scope: string; expires_in: number }>();
  return { clientId, code, verifier, tokens };
}

describe('OAuth for agents (FR-14.6, SEC-25)', () => {
  it('TC-MCP-017 a NUL byte or deep nesting in an OAuth body is a 400, never a 500 (LR-63)', async () => {
    const nul = await form({ grant_type: 'authorization_code', client_id: '\u0000', code: 'x' });
    expect(nul.statusCode).toBe(400);
    expect(nul.json()).toMatchObject({ error: 'invalid_request' });
    expect(nul.body).not.toContain('\u0000');
    const reg = await register(
      { client_name: 'A\u0000', redirect_uris: [REDIRECT] },
      '198.51.100.17',
    );
    expect(reg.statusCode).toBe(400);
    expect(reg.json()).toMatchObject({ error: 'invalid_request' });
    let deep: unknown = REDIRECT;
    for (let i = 0; i < 100; i++) deep = [deep];
    const nested = await register({ client_name: 'A', redirect_uris: deep }, '198.51.100.18');
    expect(nested.statusCode).toBe(400);
    const revoke = await t.request('POST', '/v1/oauth/revoke', {
      raw: true,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: '\u0000' }).toString(),
    });
    expect(revoke.statusCode).toBe(400);
  });

  it('TC-MCP-009 discovery and registration', async () => {
    const prm = await t.request('GET', '/.well-known/oauth-protected-resource/api/v1/mcp');
    expect(prm.json()).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [APP_ORIGIN],
      scopes_supported: ['mcp:read', 'mcp:build'],
    });
    expect((await t.request('GET', '/.well-known/oauth-protected-resource')).json()).toEqual(
      prm.json(),
    );
    expect(
      (await t.request('GET', '/.well-known/oauth-authorization-server')).json(),
    ).toMatchObject({
      issuer: APP_ORIGIN,
      authorization_endpoint: `${APP_ORIGIN}/oauth/authorize`,
      token_endpoint: `${APP_ORIGIN}/api/v1/oauth/token`,
      registration_endpoint: `${APP_ORIGIN}/api/v1/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    });

    const ok = await register({
      client_name: 'Claude',
      redirect_uris: [REDIRECT, 'http://127.0.0.1:33418/cb'],
      extra: 1,
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({
      client_name: 'Claude',
      token_endpoint_auth_method: 'none',
      redirect_uris: [REDIRECT, 'http://127.0.0.1:33418/cb'],
    });
    expect(ok.json<{ client_id: string }>().client_id).toMatch(/^dpc_/);
    expect(ok.json()).not.toHaveProperty('client_secret');
    for (const [body, error] of [
      [{ redirect_uris: ['http://evil.example/cb'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: ['https://x.example/cb#frag'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: ['javascript:alert(1)'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: [] }, 'invalid_redirect_uri'],
      [
        { redirect_uris: Array.from({ length: 6 }, (_, i) => `https://x.example/${String(i)}`) },
        'invalid_redirect_uri',
      ],
      [
        { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' },
        'invalid_client_metadata',
      ],
      [
        { redirect_uris: [REDIRECT], grant_types: ['client_credentials'] },
        'invalid_client_metadata',
      ],
    ] as const) {
      const res = await register(body);
      expect([res.statusCode, res.json<{ error: string }>().error], JSON.stringify(body)).toEqual([
        400,
        error,
      ]);
    }
    // LR-61: no app may pass for Dotpane's own (from another address: each try counts).
    for (const name of ['Dotpane', 'Official D0TPANE app']) {
      const res = await register({ client_name: name, redirect_uris: [REDIRECT] }, '203.0.113.91');
      expect([res.statusCode, res.json<{ error: string }>().error], name).toEqual([
        400,
        'invalid_client_metadata',
      ]);
    }
    // An MCP client adds the name its user gave the server, and our own docs say to add it as
    // `dotpane`: that label is dropped, not refused, and the name kept never says Dotpane.
    for (const [sent, kept] of [
      ['Claude Code (dotpane)', 'Claude Code'],
      ['Claude Code (my D0TPANE canvases)', 'Claude Code'],
      ['Claude Code (dp)', 'Claude Code (dp)'],
      ['(dotpane)', new URL(REDIRECT).host],
    ] as const) {
      const res = await register({ client_name: sent, redirect_uris: [REDIRECT] }, '203.0.113.92');
      expect([res.statusCode, res.json<{ client_name: string }>().client_name], sent).toEqual([
        201,
        kept,
      ]);
    }
    // The label doesn't excuse the name before it, nor a Dotpane that isn't the label.
    for (const name of ['Dotpane (dotpane)', 'Dotpane (my canvases)', 'Official (Dotpane) app']) {
      const res = await register({ client_name: name, redirect_uris: [REDIRECT] }, '203.0.113.92');
      expect([res.statusCode, res.json<{ error: string }>().error], name).toEqual([
        400,
        'invalid_client_metadata',
      ]);
    }
    // At most 20 registrations an hour from one address.
    for (let i = 0; i < 20; i += 1)
      expect((await register(undefined, '203.0.113.90')).statusCode).toBe(201);
    expect((await register(undefined, '203.0.113.90')).statusCode).toBe(429);
  });

  it('TC-MCP-010 the consent: checks before anything is shown, Max to allow, never an open redirect', async () => {
    const pro = await onPlan('oauth-010-pro', PADDLE_TEST_PRICES.month);
    const max = await onPlan('oauth-010-max', PADDLE_TEST_PRICES.maxMonth);
    const clientId = (await register()).json<{ client_id: string }>().client_id;
    const { challenge } = pkce();
    const describe = (cookie: string, params: Record<string, string>) =>
      t.request('GET', `/v1/oauth/authorize/request?${query(params)}`, { cookie });

    // Unknown client or an unregistered return address: an error page, never a redirect.
    for (const params of [
      authorizeParams('dpc_nobody', challenge),
      authorizeParams(clientId, challenge, { redirect_uri: 'https://evil.example/cb' }),
    ]) {
      const res = await describe(max.cookie, params);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('evil.example');
    }
    // Every other problem goes back to the client, with state and iss (RFC 9207).
    for (const [over, error] of [
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: 'short' }, 'invalid_request'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
      [{ scope: 'admin' }, 'invalid_scope'],
    ] as const) {
      const body = (await describe(max.cookie, authorizeParams(clientId, challenge, over))).json<{
        redirect: string;
      }>();
      const back = new URL(body.redirect);
      expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
      expect([
        back.searchParams.get('error'),
        back.searchParams.get('state'),
        back.searchParams.get('iss'),
      ]).toEqual([error, 'st-123', APP_ORIGIN]);
    }
    // What the page shows.
    expect((await describe(max.cookie, authorizeParams(clientId, challenge))).json()).toEqual({
      redirect: null,
      client: { name: 'Claude', redirectHost: 'claude.example' },
      maxAccess: 'build',
      onMax: true,
    });
    expect((await describe(pro.cookie, authorizeParams(clientId, challenge))).json()).toMatchObject(
      { onMax: false },
    );
    // Pro can deny but not allow.
    const allowPro = await consent(pro.cookie, authorizeParams(clientId, challenge));
    expect([allowPro.statusCode, allowPro.json<{ code: string }>().code]).toEqual([
      403,
      'FORBIDDEN',
    ]);
    const denied = new URL(
      (await consent(pro.cookie, authorizeParams(clientId, challenge), 'deny')).json<{
        redirect: string;
      }>().redirect,
    );
    expect(denied.searchParams.get('error')).toBe('access_denied');
    // A read-only request can't be allowed with build access.
    expect(
      (
        await consent(
          max.cookie,
          authorizeParams(clientId, challenge, { scope: 'mcp:read' }),
          'allow',
          'build',
        )
      ).statusCode,
    ).toBe(422);
    // Without a session: 401 (the page then goes to sign-in and comes back).
    expect(
      (
        await t.request(
          'GET',
          `/v1/oauth/authorize/request?${query(authorizeParams(clientId, challenge))}`,
        )
      ).statusCode,
    ).toBe(401);
  });

  it('TC-MCP-011 codes, tokens, rotation and revocation', async () => {
    const max = await onPlan('oauth-011-max', PADDLE_TEST_PRICES.maxMonth);
    const other = await onPlan('oauth-011-other', PADDLE_TEST_PRICES.maxMonth);

    // A code works once, with its own verifier, client and return address.
    const clientId = (await register()).json<{ client_id: string }>().client_id;
    const first = pkce();
    const params = authorizeParams(clientId, first.challenge);
    const redirect = new URL(
      (await consent(max.cookie, params)).json<{ redirect: string }>().redirect,
    );
    expect([redirect.searchParams.get('state'), redirect.searchParams.get('iss')]).toEqual([
      'st-123',
      APP_ORIGIN,
    ]);
    const code = redirect.searchParams.get('code') ?? '';
    expect(code).toMatch(/^dp_oac_/);
    const wrongVerifier = await form({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: pkce().verifier,
    });
    expect([wrongVerifier.statusCode, wrongVerifier.json<{ error: string }>().error]).toEqual([
      400,
      'invalid_grant',
    ]);
    // The failed try used the code up and ended its grant: the right verifier now fails too.
    expect(
      (
        await form({
          grant_type: 'authorization_code',
          code,
          redirect_uri: REDIRECT,
          client_id: clientId,
          code_verifier: first.verifier,
        })
      ).statusCode,
    ).toBe(400);

    // The whole flow.
    const c = await connect(max.cookie);
    expect(c.tokens.access_token).toMatch(/^dp_oat_/);
    expect(c.tokens.refresh_token).toMatch(/^dp_ort_/);
    expect(c.tokens).toMatchObject({ scope: 'mcp:read mcp:build', expires_in: 3600 });
    expect((await mcp(c.tokens.access_token)).statusCode).toBe(200);
    const tools = (await mcp(c.tokens.access_token, 'tools/list')).json<{
      result: { tools: { name: string }[] };
    }>();
    expect(tools.result.tools.map((x) => x.name)).toContain('create_pane');
    // A code used twice: everything issued from it ends.
    const replay = await form({
      grant_type: 'authorization_code',
      code: c.code,
      redirect_uri: REDIRECT,
      client_id: c.clientId,
      code_verifier: c.verifier,
    });
    expect(replay.statusCode).toBe(400);
    expect((await mcp(c.tokens.access_token)).statusCode).toBe(401);

    // Refresh: rotates; the old refresh token used again ends the grant.
    const d = await connect(max.cookie);
    const refreshed = (
      await form({
        grant_type: 'refresh_token',
        refresh_token: d.tokens.refresh_token,
        client_id: d.clientId,
      })
    ).json<{ access_token: string; refresh_token: string }>();
    expect(refreshed.refresh_token).not.toBe(d.tokens.refresh_token);
    expect((await mcp(refreshed.access_token)).statusCode).toBe(200);
    const reused = await form({
      grant_type: 'refresh_token',
      refresh_token: d.tokens.refresh_token,
      client_id: d.clientId,
    });
    expect([reused.statusCode, reused.json<{ error: string }>().error]).toEqual([
      400,
      'invalid_grant',
    ]);
    expect((await mcp(refreshed.access_token)).statusCode).toBe(401);
    // Another client can't use a client's refresh token (and trying ends it).
    const e = await connect(max.cookie);
    const otherClient = (await register()).json<{ client_id: string }>().client_id;
    expect(
      (
        await form({
          grant_type: 'refresh_token',
          refresh_token: e.tokens.refresh_token,
          client_id: otherClient,
        })
      ).statusCode,
    ).toBe(400);
    expect((await mcp(e.tokens.access_token)).statusCode).toBe(401);
    // Bad requests.
    expect(
      (await form({ grant_type: 'password', client_id: e.clientId })).json<{ error: string }>()
        .error,
    ).toBe('unsupported_grant_type');
    expect((await form({ grant_type: 'refresh_token', client_id: 'dpc_nobody' })).statusCode).toBe(
      401,
    );
    expect(
      (
        await form({
          grant_type: 'refresh_token',
          client_id: e.clientId,
          resource: 'https://other.example/mcp',
        })
      ).json<{ error: string }>().error,
    ).toBe('invalid_target');

    // Read only: the build tools stay closed.
    const r = await connect(max.cookie, 'read');
    expect(r.tokens.scope).toBe('mcp:read');
    const refused = (
      await mcp(r.tokens.access_token, 'tools/call', {
        name: 'create_canvas',
        arguments: { name: 'x' },
      })
    ).json<{ result: { isError: boolean; content: { text: string }[] } }>();
    expect(refused.result.isError).toBe(true);

    // Tokens are bound to this MCP server (RFC 8707): a grant for another resource is useless here.
    const f = await connect(max.cookie);
    await t.database.pool.query(
      "update oauth_grants set resource = 'https://other.example/mcp' where id = (select grant_id from oauth_tokens where token_hash = encode(sha256($1::bytea), 'hex'))",
      [f.tokens.access_token],
    );
    expect((await mcp(f.tokens.access_token)).statusCode).toBe(401);

    // An expired access token, and a grant past its 30 days.
    const g = await connect(max.cookie);
    await t.database.db
      .update(schema.oauthTokens)
      .set({ expiresAt: new Date(t.clock.now().getTime() - 1000) })
      .where(eq(schema.oauthTokens.kind, 'access'));
    expect((await mcp(g.tokens.access_token)).statusCode).toBe(401);
    // The api judges expiry by the test clock, so the end is set from it (not the database's now()).
    await t.database.db
      .update(schema.oauthGrants)
      .set({ expiresAt: new Date(t.clock.now().getTime() - 1000) })
      .where(eq(schema.oauthGrants.clientId, g.clientId));
    expect(
      (
        await form({
          grant_type: 'refresh_token',
          refresh_token: g.tokens.refresh_token,
          client_id: g.clientId,
        })
      ).statusCode,
    ).toBe(400);

    // Revocation (RFC 7009) ends the grant; so does Disconnect in Account (another user's: 404).
    const h = await connect(max.cookie);
    expect(
      (
        await t.request('POST', '/v1/oauth/revoke', {
          raw: true,
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: `token=${h.tokens.refresh_token}`,
        })
      ).statusCode,
    ).toBe(200);
    expect((await mcp(h.tokens.access_token)).statusCode).toBe(401);
    const k = await connect(max.cookie);
    const grants = (await t.request('GET', '/v1/oauth/grants', { cookie: max.cookie })).json<
      { id: string; clientName: string; scope: string }[]
    >();
    expect(grants[0]).toMatchObject({ clientName: 'Claude', scope: 'build' });
    const newest = grants[0]?.id ?? '';
    expect(
      (await t.request('DELETE', `/v1/oauth/grants/${newest}`, { cookie: other.cookie }))
        .statusCode,
    ).toBe(404);
    expect((await mcp(k.tokens.access_token)).statusCode).toBe(200);
    expect(
      (await t.request('DELETE', `/v1/oauth/grants/${newest}`, { cookie: max.cookie })).statusCode,
    ).toBe(204);
    expect((await mcp(k.tokens.access_token)).statusCode).toBe(401);
    const activity = (await t.request('GET', '/v1/tokens/activity', { cookie: max.cookie })).json<
      { action: string }[]
    >();
    expect(activity.map((a) => a.action)).toEqual(
      expect.arrayContaining(['oauth.grant', 'oauth.revoke']),
    );

    // Leaving Max: OAuth tokens stop too.
    const m = await connect(max.cookie);
    await setPlan(max, PADDLE_TEST_PRICES.month);
    expect((await mcp(m.tokens.access_token)).statusCode).toBe(403);

    // Only hashes are stored.
    const stored =
      JSON.stringify((await t.database.pool.query('select * from oauth_tokens')).rows) +
      JSON.stringify((await t.database.pool.query('select * from oauth_codes')).rows);
    for (const secret of [m.tokens.access_token, m.tokens.refresh_token, m.code])
      expect(stored).not.toContain(secret.slice(7));
    expect(t.logs.text()).not.toContain(m.tokens.access_token.slice(7));
  });
});
