// The MCP server through the real web rewrite (FR-14, SEC-18, SEC-21, SEC-23): an agent reaches it
// at /api/v1/mcp on the app's origin with a bearer token; without one it is 401 with the RFC 6750
// challenge, a session cookie is not a credential, and a request from a web page is refused. The
// full flow with a Max user's token is covered against the api (TC-MCP-003…005).
import { expect, test } from '../support/fixtures.ts';

const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };

test('TC-E2E-033 MCP through web: bearer only, never the session, never from a page', async ({
  signedIn: page,
  baseURL,
}) => {
  const request = page.request;
  const url = '/api/v1/mcp';
  const none = await request.post(url, {
    headers: { 'content-type': 'application/json' },
    data: ping,
  });
  expect(none.status()).toBe(401);
  expect(none.headers()['www-authenticate']).toBe(
    `Bearer realm="dotpane", resource_metadata="${baseURL ?? ''}/.well-known/oauth-protected-resource/api/v1/mcp", scope="mcp:read mcp:build"`,
  );
  // OAuth discovery through the web rewrite (FR-14.6): the documents come from the api.
  const discovery = await request.get('/.well-known/oauth-authorization-server');
  expect(discovery.status()).toBe(200);
  expect(await discovery.json()).toMatchObject({
    issuer: baseURL,
    authorization_endpoint: `${baseURL ?? ''}/oauth/authorize`,
    code_challenge_methods_supported: ['S256'],
  });
  const resource = await request.get('/.well-known/oauth-protected-resource/api/v1/mcp');
  expect(await resource.json()).toMatchObject({ resource: `${baseURL ?? ''}/api/v1/mcp` });

  // The page's own request context carries the session cookie: still 401.
  const cookies = await page.context().cookies();
  expect(cookies.some((c) => c.name === '__Host-dp_session')).toBe(true);
  const withSession = await page.context().request.post(url, {
    headers: { 'content-type': 'application/json' },
    data: ping,
  });
  expect(withSession.status()).toBe(401);

  // A bad token reaches the api through the rewrite (the header is forwarded) and is refused.
  const bad = await request.post(url, {
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer dp_mcp_${'C'.repeat(43)}`,
    },
    data: ping,
  });
  expect(bad.status()).toBe(401);
  expect(bad.headers()['www-authenticate']).toContain('invalid_token');

  // From a web page: refused before any credential is looked at.
  const fromPage = await request.post(url, {
    headers: { 'content-type': 'application/json', origin: baseURL ?? '' },
    data: ping,
  });
  expect(fromPage.status()).toBe(403);
  // A real page on the app's origin: its fetch carries the Origin, so it is refused.
  await page.goto('/account');
  expect(
    await page.evaluate(async () => {
      const res = await fetch('/api/v1/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      });
      return res.status;
    }),
  ).toBe(403);
});

test('TC-E2E-035 OAuth consent in the browser: the app is named, Allow needs Max, Deny goes back', async ({
  signedIn: page,
  baseURL,
}) => {
  const back = `${baseURL ?? ''}/healthz`;
  const registered = await page.request.post('/api/v1/oauth/register', {
    headers: { 'content-type': 'application/json' },
    data: { client_name: 'E2E agent', redirect_uris: [back] },
  });
  expect(registered.status()).toBe(201);
  const clientId = ((await registered.json()) as { client_id: string }).client_id;
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: back,
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    state: 'e2e-state',
    scope: 'mcp:read mcp:build',
    resource: `${baseURL ?? ''}/api/v1/mcp`,
  });
  await page.goto(`/oauth/authorize?${params.toString()}`);
  await expect(
    page.getByRole('heading', { name: 'Let E2E agent use your Dotpane?' }),
  ).toBeVisible();
  await expect(page.getByText(/After you choose, you go back to\s+localhost:3443/)).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Look only/ })).toBeChecked();
  // The e2e stack has no payments, so nobody is on Max: Allow is off.
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Don’t allow' }).click();
  await page.waitForURL(/\/healthz\?/);
  const url = new URL(page.url());
  expect([
    url.searchParams.get('error'),
    url.searchParams.get('state'),
    url.searchParams.get('iss'),
  ]).toEqual(['access_denied', 'e2e-state', baseURL]);
});
