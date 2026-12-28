// Post-deploy smoke, TC-SMK-001…007 (TESTING §4.11, TEST-PLAN §3.22). Tags pick the cases per
// SMOKE_MODE (playwright.config.ts): @deploy runs after staging and production deploys,
// @staging / @production only there, @weekly in the read-only weekly run.
import { expect, test } from '@playwright/test';

import { graphql, serviceIds } from '../../scripts/lib/railway.ts';
import { SmokeApi, smokeSession } from './support/app.ts';
import { MODE, SMOKE } from './support/env.ts';

test.describe.configure({ mode: 'serial' });

let cookie = '';
const session = async (request: Parameters<typeof smokeSession>[0]) => {
  if (cookie === '') cookie = await smokeSession(request);
  return cookie;
};

test(
  'TC-SMK-001 health: web, api (through web), usercontent and egress',
  { tag: ['@deploy', '@weekly'] },
  async ({ request }) => {
    const urls = [
      `${SMOKE.appUrl}/healthz`,
      `${SMOKE.appUrl}/api/healthz`,
      `${SMOKE.appUrl}/api/readyz`,
      `${SMOKE.usercontentUrl}/healthz`,
      `${SMOKE.egressUrl}/healthz`,
    ];
    for (const url of urls) expect((await request.get(url)).status(), url).toBe(200);
  },
);

test(
  'TC-SMK-002 sign in by magic link through the staging inbox',
  { tag: '@staging' },
  async ({ request }) => {
    const api = new SmokeApi(request, await session(request));
    const me = await api.call<{ user: { email: string } }>('GET', '/me');
    expect(me.user.email).toBe(SMOKE.email);
  },
);

test('TC-SMK-002 the smoke session is signed in', { tag: '@production' }, async ({ request }) => {
  const api = new SmokeApi(request, await session(request));
  const me = await api.call<{ user: { email: string } }>('GET', '/me');
  expect(me.user.email).toBe(SMOKE.email);
});

test(
  'TC-SMK-003 the smoke canvas renders GitHub zen through the proxy',
  { tag: ['@deploy', '@weekly'] },
  async ({ page, request }) => {
    const api = new SmokeApi(request, await session(request));
    const canvasId = await api.smokeCanvas(MODE !== 'weekly');
    await page.context().addCookies([
      {
        name: '__Host-dp_session',
        value: cookie,
        url: SMOKE.appUrl,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ]);
    await page.goto(`/c/${canvasId}`);
    const zen = page
      .frameLocator('article[aria-label="smoke-zen"] [data-testid="pane-frame"] iframe')
      .locator('#zen');
    await expect(zen).toHaveAttribute('data-status', '200', { timeout: 10_000 });
    await expect(zen).not.toHaveText('…');
  },
);

test(
  'TC-SMK-004 the app and the pane runtime send their CSPs',
  { tag: ['@deploy', '@weekly'] },
  async ({ page, request }) => {
    const app = await request.get(`${SMOKE.appUrl}/sign-in`);
    expect(app.headers()['content-security-policy']).toMatch(
      /script-src [^;]*'nonce-[A-Za-z0-9_-]+'/,
    );
    // The runtime URL comes from a real canvas, so it carries the deployed build id.
    const api = new SmokeApi(request, await session(request));
    const canvasId = await api.smokeCanvas(MODE !== 'weekly');
    await page.context().addCookies([
      {
        name: '__Host-dp_session',
        value: cookie,
        url: SMOKE.appUrl,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ]);
    await page.goto(`/c/${canvasId}`);
    const src = await page
      .locator('article[aria-label="smoke-zen"] [data-testid="pane-frame"] iframe')
      .getAttribute('src');
    expect(new URL(src ?? '').origin).toBe(SMOKE.usercontentUrl);
    const frame = await request.get(src ?? '');
    expect(frame.status()).toBe(200);
    // SEC-07 with SEC-27: `connect-src 'none'`, except a frame whose URL names `net` hosts (the
    // pane's manifest network, for direct calls) may reach exactly those hosts over https.
    const net = new URL(src ?? '').searchParams.get('net');
    const connect = (frame.headers()['content-security-policy'] ?? '')
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d.startsWith('connect-src'));
    expect(connect).toEqual([
      net === null || net === ''
        ? "connect-src 'none'"
        : `connect-src ${[...new Set(net.split(','))].map((h) => `https://${h}`).join(' ')}`,
    ]);
  },
);

test(
  'TC-SMK-005 egress rejects an unsigned request',
  { tag: ['@deploy', '@weekly'] },
  async ({ request }) => {
    const res = await request.post(`${SMOKE.egressUrl}/v1/fetch`, {
      headers: { 'content-type': 'application/json' },
      data: { url: 'https://api.github.com/zen', method: 'GET' },
    });
    expect(res.status()).toBe(401);
  },
);

test(
  'TC-SMK-007 the MCP server answers through web, and only with a bearer token from a non-browser',
  { tag: ['@deploy', '@weekly'] },
  async ({ request }) => {
    const url = `${SMOKE.appUrl}/api/v1/mcp`;
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    const none = await request.post(url, {
      headers: { 'content-type': 'application/json' },
      data: ping,
    });
    expect(none.status()).toBe(401);
    expect(none.headers()['www-authenticate']).toBe(
      `Bearer realm="dotpane", resource_metadata="${SMOKE.appUrl}/.well-known/oauth-protected-resource/api/v1/mcp", scope="mcp:read mcp:build"`,
    );
    // The metadata it names is served at the app's origin, and points to the sign-in server.
    const metadata = await request.get(
      `${SMOKE.appUrl}/.well-known/oauth-protected-resource/api/v1/mcp`,
    );
    expect(metadata.status()).toBe(200);
    expect(await metadata.json()).toMatchObject({
      resource: `${SMOKE.appUrl}/api/v1/mcp`,
      authorization_servers: [SMOKE.appUrl],
    });
    const server = await request.get(`${SMOKE.appUrl}/.well-known/oauth-authorization-server`);
    expect(await server.json()).toMatchObject({
      issuer: SMOKE.appUrl,
      code_challenge_methods_supported: ['S256'],
    });
    const fromPage = await request.post(url, {
      headers: { 'content-type': 'application/json', origin: SMOKE.appUrl },
      data: ping,
    });
    expect(fromPage.status()).toBe(403);
  },
);

test('TC-SMK-006 the api has no public domain or TCP proxy', { tag: '@deploy' }, async () => {
  const { fetch: railwayFetch, target } = SMOKE.railway;
  const { api } = await serviceIds(railwayFetch, target, ['api']);
  const data = await graphql<{
    domains: { serviceDomains: unknown[]; customDomains: unknown[] };
    tcpProxies: unknown[];
  }>(
    railwayFetch,
    target.token,
    `
      query ($p: String!, $e: String!, $s: String!) {
        domains(projectId: $p, environmentId: $e, serviceId: $s) {
          serviceDomains {
            domain
          }
          customDomains {
            domain
          }
        }
        tcpProxies(environmentId: $e, serviceId: $s) {
          domain
        }
      }
    `,
    { p: target.projectId, e: target.environmentId, s: api },
  );
  expect(data.domains.serviceDomains).toEqual([]);
  expect(data.domains.customDomains).toEqual([]);
  expect(data.tcpProxies).toEqual([]);
});
