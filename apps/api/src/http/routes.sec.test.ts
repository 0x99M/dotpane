// Generated checks over the api route table (TEST-PLAN §3.5 TC-AU-023…025, §3.14 TC-CFG-004).
// The table is read from Fastify at runtime and compared with the committed snapshot below, so a
// new route fails here until it is added (and thereby swept by the CSRF and auth checks).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakePaddle, paddleTestEnv } from '../testing/fake-paddle.ts';
import { APP_ORIGIN, createTestApi, email, type TestApi } from '../testing/harness.ts';

/** Committed snapshot: every route the api serves. Dev or test-only routes must never appear. */
const ROUTES = [
  'DELETE /v1/canvases/:id',
  'DELETE /v1/canvases/:id/people',
  'DELETE /v1/canvases/:id/share',
  'DELETE /v1/groups/:id',
  'DELETE /v1/instances/:id',
  'DELETE /v1/instances/:id/storage/:key',
  'DELETE /v1/me',
  'DELETE /v1/oauth/grants/:id',
  'DELETE /v1/panes/:id',
  'DELETE /v1/secrets/:id',
  'DELETE /v1/studio/listings/:id',
  'DELETE /v1/tokens/:id',
  'DELETE /v1/wall/mine',
  'GET /.well-known/oauth-authorization-server',
  'GET /.well-known/oauth-protected-resource',
  'GET /.well-known/oauth-protected-resource/api/v1/mcp',
  'GET /healthz',
  'GET /readyz',
  'GET /v1/alerts',
  'GET /v1/alerts/seen',
  'GET /v1/auth/github/callback',
  'GET /v1/auth/github/start',
  'GET /v1/auth/magic-link/verify',
  'GET /v1/auth/providers',
  'GET /v1/billing',
  'GET /v1/canvases',
  'GET /v1/canvases/:id',
  'GET /v1/canvases/:id/people',
  'GET /v1/canvases/:id/share',
  'GET /v1/canvases/:id/share/keys',
  'GET /v1/canvases/:id/view',
  'GET /v1/desk',
  'GET /v1/desk/log',
  'GET /v1/desk/market',
  'GET /v1/desk/market/:id/versions/:number',
  'GET /v1/desk/reports',
  'GET /v1/desk/wall',
  'GET /v1/desk/wall/:id',
  'GET /v1/gallery',
  'GET /v1/gallery/:slug',
  'GET /v1/groups',
  'GET /v1/groups/canvases',
  'GET /v1/instances/:id/runtime',
  'GET /v1/instances/:id/storage',
  'GET /v1/instances/:id/storage/:key',
  'GET /v1/instances/:id/update',
  'GET /v1/invites',
  'GET /v1/invites/progress',
  'GET /v1/market/copies/:id/update',
  'GET /v1/market/listings',
  'GET /v1/market/listings/:id',
  'GET /v1/market/listings/:id/pictures/:kind',
  'GET /v1/market/pictures',
  'GET /v1/market/sellers/:handle',
  'GET /v1/mcp',
  'GET /v1/me',
  'GET /v1/oauth/authorize/request',
  'GET /v1/oauth/grants',
  'GET /v1/panes',
  'GET /v1/panes/:id',
  'GET /v1/panes/:id/versions/:number',
  'GET /v1/panes/:id/write-hosts',
  'GET /v1/panes/places',
  'GET /v1/secrets',
  'GET /v1/secrets/services',
  'GET /v1/secrets/usages',
  'GET /v1/shared',
  'GET /v1/shared/:id',
  'GET /v1/shared/:id/instances/:instanceId/runtime',
  'GET /v1/shared/:id/view',
  'GET /v1/shared/needs',
  'GET /v1/shares/:token',
  'GET /v1/shares/:token/instances/:id/runtime',
  'GET /v1/shares/:token/keys',
  'GET /v1/shares/:token/view',
  'GET /v1/studio/keys',
  'GET /v1/studio/listings',
  'GET /v1/studio/listings/:id/pictures',
  'GET /v1/studio/listings/:id/pictures/:kind',
  'GET /v1/studio/profile',
  'GET /v1/studio/sources',
  'GET /v1/studio/stats',
  'GET /v1/tokens',
  'GET /v1/tokens/activity',
  'GET /v1/usage',
  'GET /v1/usage/once',
  'GET /v1/usage/panes',
  'GET /v1/wall',
  'GET /v1/wall/gallery',
  'GET /v1/wall/gallery/:slug/code',
  'GET /v1/wall/mine',
  'GET /v1/wall/panes',
  'GET /v1/wall/panes/:id',
  'GET /v1/wall/panes/:id/code',
  'PATCH /v1/alerts/settings',
  'PATCH /v1/canvases/:id',
  'PATCH /v1/canvases/:id/share',
  'PATCH /v1/groups/:id',
  'PATCH /v1/instances/:id',
  'PATCH /v1/panes/:id',
  'PATCH /v1/secrets/:id',
  'PATCH /v1/studio/listings/:id',
  'POST /v1/alerts',
  'POST /v1/alerts/seen',
  'POST /v1/auth/logout',
  'POST /v1/auth/magic-link',
  'POST /v1/auth/magic-link/code',
  'POST /v1/auth/magic-link/peek',
  'POST /v1/auth/magic-link/verify',
  'POST /v1/billing/checkout',
  'POST /v1/billing/paddle/webhook',
  'POST /v1/billing/plan',
  'POST /v1/billing/portal',
  'POST /v1/canvases',
  'POST /v1/canvases/:id/instances',
  'POST /v1/canvases/:id/share',
  'POST /v1/desk/lock',
  'POST /v1/desk/market/:id/approve',
  'POST /v1/desk/market/:id/block',
  'POST /v1/desk/market/:id/remove',
  'POST /v1/desk/unlock',
  'POST /v1/desk/wall/:id/approve',
  'POST /v1/desk/wall/:id/reject',
  'POST /v1/desk/wall/:id/remove',
  'POST /v1/desk/wall/redraw',
  'POST /v1/gallery/:slug/use',
  'POST /v1/groups',
  'POST /v1/instances/:id/update',
  'POST /v1/market/copies/:id/update',
  'POST /v1/market/listings/:id/add',
  'POST /v1/market/listings/:id/report',
  'POST /v1/market/redeem',
  'POST /v1/market/redeem/check',
  'POST /v1/mcp',
  'POST /v1/oauth/authorize',
  'POST /v1/oauth/register',
  'POST /v1/oauth/revoke',
  'POST /v1/oauth/token',
  'POST /v1/panes',
  'POST /v1/panes/:id/keep',
  'POST /v1/panes/:id/versions',
  'POST /v1/panes/export',
  'POST /v1/panes/import',
  'POST /v1/proxy',
  'POST /v1/secrets',
  'POST /v1/shared/:id/leave',
  'POST /v1/shared/:id/proxy',
  'POST /v1/shares/:token/join',
  'POST /v1/shares/:token/proxy',
  'POST /v1/studio/keys',
  'POST /v1/studio/keys/:id/revoke',
  'POST /v1/studio/listings',
  'POST /v1/studio/listings/:id/publish',
  'POST /v1/tokens',
  'POST /v1/wall/mine/send',
  'POST /v1/wall/mine/withdraw',
  'POST /v1/wall/panes/:id/hit',
  'POST /v1/wall/panes/:id/report',
  'PUT /v1/canvases/:id/layout',
  'PUT /v1/canvases/:id/people',
  'PUT /v1/canvases/:id/share/keys',
  'PUT /v1/canvases/:id/view',
  'PUT /v1/instances/:id/bindings',
  'PUT /v1/instances/:id/storage/:key',
  'PUT /v1/panes/:id/draft',
  'PUT /v1/panes/:id/preview-bindings',
  'PUT /v1/panes/:id/write-hosts',
  'PUT /v1/shared/:id/keys',
  'PUT /v1/studio/listings/:id/pictures/:kind',
  'PUT /v1/studio/profile',
  'PUT /v1/wall/mine',
];
/**
 * Paddle's webhook: no session and no CSRF headers, authenticated by its signature instead
 * (OQ-83). TC-BIL-002 covers it; it is the only route the two sweeps below leave out.
 */
const PADDLE_WEBHOOK = 'POST /v1/billing/paddle/webhook';
/**
 * The MCP route (FR-14): agents send a bearer token and no Origin, so it is the second route the
 * CSRF sweeps leave out. TC-MCP-007 below covers its own check (any Origin is refused) and
 * TC-AU-025 still requires 401 without credentials.
 */
const MCP_POST = 'POST /v1/mcp';
/**
 * OAuth's public POSTs (FR-14.6): MCP clients call them from their servers with no session, so
 * the CSRF sweeps leave them out too; TC-MCP-012 below checks they never read the cookie.
 */
const OAUTH_PUBLIC = new Set([
  'POST /v1/oauth/register',
  'POST /v1/oauth/token',
  'POST /v1/oauth/revoke',
]);
/**
 * Reachable without a session (TC-AU-025): the Marketplace's reads (FR-15.2) and read-only links
 * (FR-17.2), whose token is the credential; joining a link on viewers' own keys needs one
 * (FR-20.4). And the public canvas as anyone sees it (FR-21.8): today's wall, the list, a pane's
 * approved code, a report and the counts of opens and clicks, and the Gallery panes that fill a young wall with
 * their code (OQ-161); a user's own pane on it (`/v1/wall/mine`) needs a session.
 */
const PUBLIC =
  /^(GET \/healthz|GET \/readyz|\w+ \/v1\/auth\/|POST \/v1\/billing\/paddle\/webhook$|GET \/\.well-known\/oauth-|POST \/v1\/oauth\/(register|token|revoke)$|GET \/v1\/market\/(listings|listings\/:id|listings\/:id\/pictures\/:kind|pictures|sellers\/:handle)$|\w+ \/v1\/shares\/:token(?!\/join$)|GET \/v1\/wall$|GET \/v1\/wall\/gallery(\/:slug\/code)?$|GET \/v1\/wall\/panes(\/:id(\/code)?)?$|POST \/v1\/wall\/panes\/:id\/(report|hit)$)/;

let t: TestApi;
let table: string[];
beforeAll(async () => {
  // Payments configured (with a stand-in Paddle), so the billing routes answer as in production.
  t = await createTestApi({ env: paddleTestEnv(), paddle: new FakePaddle() });
  table = [
    ...new Set(t.api.routes.filter((r) => r.method !== 'HEAD').map((r) => `${r.method} ${r.url}`)),
  ].sort();
});
afterAll(async () => {
  await t.close();
});

const stateChanging = () =>
  table.filter(
    (r) => !r.startsWith('GET ') && r !== PADDLE_WEBHOOK && r !== MCP_POST && !OAUTH_PUBLIC.has(r),
  );
const split = (route: string) => {
  const [method = '', url = ''] = route.split(' ');
  return { method, url };
};

describe('route table', () => {
  it('matches the committed snapshot', () => {
    expect(table.length).toBeGreaterThan(0);
    expect(table).toEqual(ROUTES);
  });

  it('TC-CFG-004 production mode serves exactly the same routes (no dev mailbox or test routes)', async () => {
    const prod = await createTestApi({
      env: {
        NODE_ENV: 'production',
        DEPLOY_ENV: 'production',
        APP_ORIGIN: 'https://app.dotpane.com',
        // Never called here; production requires https to egress (LR-49).
        EGRESS_URL: 'https://egress.invalid',
        KMS_PROVIDER: 'infisical',
        LOCAL_KEK: undefined,
        INFISICAL_URL: 'http://infisical.invalid:8080',
        INFISICAL_CLIENT_ID: 'id',
        INFISICAL_CLIENT_SECRET: 'unused-in-this-test',
        INFISICAL_KMS_KEY_ID: 'key',
        SMTP_URL: undefined,
        RESEND_API_KEY: 're_unused',
      },
    });
    try {
      const prodTable = [
        ...new Set(
          prod.api.routes.filter((r) => r.method !== 'HEAD').map((r) => `${r.method} ${r.url}`),
        ),
      ].sort();
      expect(prodTable).toEqual(ROUTES);
      expect(prodTable.join('\n')).not.toMatch(/mail|test|dev|debug/i);
    } finally {
      await prod.close();
    }
  });
});

describe('CSRF (SEC-13)', () => {
  const variants: Record<string, Record<string, string>> = {
    'no X-Dotpane-Client': { 'content-type': 'application/json', origin: APP_ORIGIN },
    'wrong Origin': {
      'content-type': 'application/json',
      'x-dotpane-client': 'web',
      origin: 'https://evil.example',
    },
    'no Origin': { 'content-type': 'application/json', 'x-dotpane-client': 'web' },
    'text/plain': { 'content-type': 'text/plain', 'x-dotpane-client': 'web', origin: APP_ORIGIN },
    'form-urlencoded': {
      'content-type': 'application/x-www-form-urlencoded',
      'x-dotpane-client': 'web',
      origin: APP_ORIGIN,
    },
    multipart: {
      'content-type': 'multipart/form-data; boundary=x',
      'x-dotpane-client': 'web',
      origin: APP_ORIGIN,
    },
  };

  it('TC-AU-023 every state-changing route rejects each missing condition with 403', async () => {
    const routes = stateChanging();
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      const { method, url } = split(route);
      for (const [name, headers] of Object.entries(variants)) {
        const s = await t.signIn(email('csrf'));
        const res = await t.request(method, url, {
          raw: true,
          cookie: s.cookie,
          headers,
          body: '{}',
        });
        expect(res.statusCode, `${route} ${name}`).toBe(403);
        expect(res.headers['content-type']).toMatch(/^application\/problem\+json(;|$)/);
        expect(res.json()).toMatchObject({ code: 'CSRF_REJECTED', status: 403 });
        // The session survived: nothing ran.
        expect(
          (await t.request('GET', '/v1/me', { cookie: s.cookie })).statusCode,
          `${route} ${name}`,
        ).toBe(200);
      }
    }
  });

  it('TC-AU-024 the same routes with the correct headers are not rejected', async () => {
    for (const route of stateChanging()) {
      const { method, url } = split(route);
      const s = await t.signIn(email('csrf-ok'));
      const res = await t.request(method, url, { cookie: s.cookie, body: {} });
      expect(res.statusCode, route).not.toBe(403);
      expect(res.statusCode, route).toBeLessThan(500);
    }
  });
});

describe('the MCP exception (FR-14, SEC-13, SEC-23)', () => {
  it('TC-MCP-007 MCP refuses any Origin and non-JSON, even with a session; lookalike paths are still CSRF-checked', async () => {
    const s = await t.signIn(email('mcp-007'));
    for (const headers of [
      { 'content-type': 'application/json', origin: APP_ORIGIN, 'x-dotpane-client': 'web' },
      { 'content-type': 'application/json', origin: 'https://evil.example' },
      { 'content-type': 'text/plain' },
    ]) {
      const res = await t.request('POST', '/v1/mcp', {
        raw: true,
        cookie: s.cookie,
        headers,
        body: '{"jsonrpc":"2.0","id":1,"method":"ping"}',
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'CSRF_REJECTED' });
    }
    // The session cookie is not a credential here.
    const cookieOnly = await t.request('POST', '/v1/mcp', {
      raw: true,
      cookie: s.cookie,
      headers: { 'content-type': 'application/json' },
      body: { jsonrpc: '2.0', id: 1, method: 'ping' },
    });
    expect(cookieOnly.statusCode).toBe(401);
    for (const url of ['/v1/mcp/', '/v1/mcp/x', '/v1/mcpx', '/v1/MCP']) {
      const res = await t.request('POST', url, {
        raw: true,
        cookie: s.cookie,
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(res.statusCode, url).toBe(403);
      expect(res.json(), url).toMatchObject({ code: 'CSRF_REJECTED' });
    }
  });
});

describe('the OAuth exception (FR-14.6, SEC-13, SEC-25)', () => {
  it('TC-MCP-012 OAuth’s public POSTs never use the session; lookalike paths are still CSRF-checked', async () => {
    const s = await t.signIn(email('mcp-012'));
    // With a session cookie and no client: the token endpoint knows no one, the cookie is ignored.
    const token = await t.request('POST', '/v1/oauth/token', {
      raw: true,
      cookie: s.cookie,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://evil.example',
      },
      body: 'grant_type=authorization_code&code=x&client_id=nobody',
    });
    expect([token.statusCode, token.json<{ error: string }>().error]).toEqual([
      401,
      'invalid_client',
    ]);
    expect(token.headers['cache-control']).toBe('no-store');
    expect(token.headers['set-cookie']).toBeUndefined();
    const revoke = await t.request('POST', '/v1/oauth/revoke', {
      raw: true,
      cookie: s.cookie,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'token=whatever',
    });
    expect(revoke.statusCode).toBe(200);
    // The session is untouched by any of it.
    expect((await t.request('GET', '/v1/me', { cookie: s.cookie })).statusCode).toBe(200);
    for (const url of [
      '/v1/oauth/tokens',
      '/v1/oauth/token/',
      '/v1/oauth/token/x',
      '/v1/OAUTH/token',
    ]) {
      const res = await t.request('POST', url, {
        raw: true,
        cookie: s.cookie,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token',
      });
      expect(res.statusCode, url).toBe(403);
      expect(res.json(), url).toMatchObject({ code: 'CSRF_REJECTED' });
    }
    // The consent routes are ordinary session routes: CSRF-checked.
    const consent = await t.request('POST', '/v1/oauth/authorize', {
      raw: true,
      cookie: s.cookie,
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: '{}',
    });
    expect([consent.statusCode, consent.json<{ code: string }>().code]).toEqual([
      403,
      'CSRF_REJECTED',
    ]);
  });
});

describe('authentication (SEC-11)', () => {
  it('TC-AU-025 every route except auth and health is 401 without a session', async () => {
    const protectedRoutes = table.filter((r) => !PUBLIC.test(r));
    expect(protectedRoutes.length).toBeGreaterThan(0);
    for (const route of protectedRoutes) {
      const { method, url } = split(route);
      // The MCP route is sent the way an agent sends it (with an Origin it is 403 before auth).
      const res =
        route === MCP_POST
          ? await t.request(method, url, {
              raw: true,
              headers: { 'content-type': 'application/json' },
              body: { jsonrpc: '2.0', id: 1, method: 'ping' },
            })
          : await t.request(method, url, { body: { confirm: 'x' } });
      expect(res.statusCode, route).toBe(401);
      expect(res.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    }
  });

  it('unknown paths are problem+json 404 (and still CSRF-checked)', async () => {
    const res = await t.request('GET', '/v1/nope');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(res.headers['x-request-id']).toBe(res.json<{ requestId: string }>().requestId);
    expect((await t.request('POST', '/v1/nope', { raw: true })).statusCode).toBe(403);
  });

  it('TC-HDR-011 every answer of every route says how it may be kept; by default never (LR-03)', async () => {
    for (const route of table) {
      const { method, url } = split(route);
      const res = await t.request(method, url, { body: {} });
      const header = res.headers['cache-control'];
      expect(typeof header === 'string' && header.length > 0, route).toBe(true);
    }
    for (const url of ['/healthz', '/v1/nope', '/v1/auth/providers'])
      expect((await t.request('GET', url)).headers['cache-control'], url).toBe('no-store');
    const me = await t.signIn(email('cache-control'));
    expect((await t.request('GET', '/v1/me', { cookie: me.cookie })).headers['cache-control']).toBe(
      'no-store',
    );
  });

  it('echoes a well-formed x-request-id', async () => {
    const res = await t.request('GET', '/healthz', { headers: { 'x-request-id': 'trace-123' } });
    expect(res.headers['x-request-id']).toBe('trace-123');
  });
});
