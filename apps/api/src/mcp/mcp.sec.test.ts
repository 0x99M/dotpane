// TC-MCP-004, TC-MCP-005 (FR-14, SEC-11, SEC-19, SEC-21, SEC-22, SEC-23): the MCP route takes a
// bearer access token only, on Max, never from a web page; and an agent with a token can do
// exactly what its owner can in the web app, never more: no secret values, no other user's data,
// the same limits. Max is set the way Paddle's webhook sets it (applySubscriptionUpdate).
import { applySubscriptionUpdate, schema } from '@dotpane/db';
import { limitsForPlan } from '@dotpane/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakePaddle, PADDLE_TEST_PRICES, paddleTestEnv } from '../testing/fake-paddle.ts';
import { APP_ORIGIN, createTestApi, email, type TestApi } from '../testing/harness.ts';

const MAX_MONTHLY = PADDLE_TEST_PRICES.maxMonth;

let t: TestApi;
let paddle: FakePaddle;
beforeAll(async () => {
  paddle = new FakePaddle();
  // Eight canvases on Pro is 20 on Max (FR-12.7): TC-MCP-005 reaches the limit within the
  // agents' 60 calls a minute.
  t = await createTestApi({ env: { ...paddleTestEnv(), LIMIT_CANVASES: '8' }, paddle });
});
afterAll(async () => {
  await t.close();
});

interface Subscriber {
  cookie: string;
  customerId: string;
  subscriptionId: string;
}
let updates = 0;
async function setPlan(u: Subscriber, priceId: string) {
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
async function onPlan(label: string, priceId: string): Promise<Subscriber> {
  const address = email(label);
  const s = await t.signIn(address);
  const checkout = await t.request('POST', '/v1/billing/checkout', {
    cookie: s.cookie,
    body: { plan: 'max', period: 'month' },
  });
  expect(checkout.statusCode).toBe(200);
  const customerId = paddle.customers.get(address) ?? '';
  const u = {
    cookie: s.cookie,
    customerId,
    subscriptionId: `sub_01${label.replace(/[^a-z0-9]/g, '')}`.padEnd(30, '0').slice(0, 30),
  };
  await setPlan(u, priceId);
  return u;
}

const newToken = async (cookie: string, scope: 'read' | 'build' = 'build', name = 'Agent') =>
  t.request('POST', '/v1/tokens', { cookie, body: { name, scope, expiresInDays: 30 } });
const mcp = (
  token: string | null,
  body: unknown,
  over: { headers?: Record<string, string>; cookie?: string; remoteAddress?: string } = {},
) =>
  t.request('POST', '/v1/mcp', {
    raw: true,
    ...(over.cookie === undefined ? {} : { cookie: over.cookie }),
    ...(over.remoteAddress === undefined ? {} : { remoteAddress: over.remoteAddress }),
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...over.headers,
    },
    body,
  });
let rpcId = 0;
const rpc = (method: string, params?: unknown) => ({
  jsonrpc: '2.0',
  id: ++rpcId,
  method,
  ...(params === undefined ? {} : { params }),
});
const callTool = async (token: string, name: string, args: unknown = {}) => {
  const res = await mcp(token, rpc('tools/call', { name, arguments: args }));
  expect(res.statusCode).toBe(200);
  const result = res.json<{ result: { isError: boolean; content: { text: string }[] } }>().result;
  return {
    isError: result.isError,
    data: JSON.parse(result.content[0]?.text ?? 'null') as Record<string, unknown>,
    raw: res.body,
  };
};

describe('MCP (FR-14)', () => {
  it('TC-MCP-004 the MCP route authenticates with a bearer token only, on Max, and refuses web pages', async () => {
    const max = await onPlan('mcp-004-max', MAX_MONTHLY);
    const token = (await newToken(max.cookie)).json<{ token: string }>().token;
    const status = async (res: Promise<{ statusCode: number }>) => (await res).statusCode;

    // No token, a malformed one, an unknown one, or the session cookie alone: 401, with the
    // RFC 6750 challenge.
    const none = await mcp(null, rpc('ping'));
    // RFC 6750 plus the MCP spec: the challenge names the protected-resource metadata (RFC 9728)
    // and the scopes, so a client can find how to sign in (FR-14.6).
    expect([none.statusCode, none.headers['www-authenticate']]).toEqual([
      401,
      `Bearer realm="dotpane", resource_metadata="${APP_ORIGIN}/.well-known/oauth-protected-resource/api/v1/mcp", scope="mcp:read mcp:build"`,
    ]);
    const bad = await mcp('dp_mcp_short', rpc('ping'));
    expect(bad.headers['www-authenticate']).toContain('error="invalid_token"');
    expect(await status(mcp(`dp_mcp_${'A'.repeat(43)}`, rpc('ping')))).toBe(401);
    expect(await status(mcp(null, rpc('ping'), { cookie: max.cookie }))).toBe(401);
    expect(
      await status(mcp(null, rpc('ping'), { headers: { authorization: `Basic ${token}` } })),
    ).toBe(401);
    // A web page (any Origin), or a body that isn't JSON: 403 before the token is looked at.
    for (const origin of ['https://evil.example', APP_ORIGIN, 'null'])
      expect(await status(mcp(token, rpc('ping'), { headers: { origin } }))).toBe(403);
    expect(await status(mcp(token, 'x', { headers: { 'content-type': 'text/plain' } }))).toBe(403);
    // GET has no event stream.
    const get = await t.request('GET', '/v1/mcp', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect([get.statusCode, get.headers.allow]).toEqual([405, 'POST']);
    expect((await t.request('GET', '/v1/mcp')).statusCode).toBe(401);

    // The token works; an expired one doesn't.
    expect((await mcp(token, rpc('ping'))).json()).toMatchObject({ result: {} });
    const short = (await newToken(max.cookie)).json<{
      token: string;
      accessToken: { id: string };
    }>();
    await t.database.db
      .update(schema.accessTokens)
      .set({ expiresAt: new Date(t.clock.now().getTime() - 1000) })
      .where(eq(schema.accessTokens.id, short.accessToken.id));
    expect(await status(mcp(short.token, rpc('ping')))).toBe(401);

    // Repeated failures from one address: 429.
    const from = { remoteAddress: '203.0.113.77' };
    for (let i = 0; i < 30; i += 1)
      expect(await status(mcp(`dp_mcp_${'B'.repeat(43)}`, rpc('ping'), from))).toBe(401);
    expect(await status(mcp(`dp_mcp_${'B'.repeat(43)}`, rpc('ping'), from))).toBe(429);

    // 60 calls a minute per token.
    const busy = (await newToken(max.cookie)).json<{ token: string }>().token;
    for (let i = 0; i < 60; i += 1) expect(await status(mcp(busy, rpc('ping')))).toBe(200);
    const limited = await mcp(busy, rpc('ping'));
    expect([limited.statusCode, limited.headers['retry-after']]).toEqual([429, expect.any(String)]);

    // Leaving Max: the token stops working (403) and comes back with Max.
    await setPlan(max, PADDLE_TEST_PRICES.month);
    expect(await status(mcp(token, rpc('ping')))).toBe(403);
    expect(await status(newToken(max.cookie))).toBe(403);
    // ... but its tokens can still be listed and revoked.
    expect((await t.request('GET', '/v1/tokens', { cookie: max.cookie })).statusCode).toBe(200);

    // Neither the token nor the Authorization header reaches the logs.
    expect(t.logs.text()).not.toContain(token.slice(7));
  });

  it('TC-MCP-015 an agent reads every template with a read token, and each saves as it is (FR-14.7)', async () => {
    const max = await onPlan('mcp-014-max', MAX_MONTHLY);
    const build = (await newToken(max.cookie, 'build')).json<{ token: string }>().token;
    const read = (await newToken(max.cookie, 'read')).json<{ token: string }>().token;
    const listed = await callTool(read, 'list_pane_templates', {});
    expect(listed.isError).toBe(false);
    const ids = (listed.data['templates'] as { id: string }[]).map((x) => x.id);
    expect(ids.length).toBeGreaterThanOrEqual(7);
    for (const id of ids) {
      const template = await callTool(read, 'get_pane_template', { id });
      expect(template.isError, id).toBe(false);
      const files = template.data['files'] as Record<string, string>;
      // check_pane finds nothing, and create_pane saves version 1 from the files as they are.
      const checked = await callTool(read, 'check_pane', files);
      expect(checked.data, id).toMatchObject({ ok: true });
      const pane = await callTool(build, 'create_pane', { name: `From ${id}`, ...files });
      expect(pane.data, id).toMatchObject({ version: 1 });
    }
  });

  it('TC-MCP-017 a NUL byte in a tool argument is a tool error, never a 500 (LR-63)', async () => {
    const max = await onPlan('mcp-017-max', MAX_MONTHLY);
    const build = (await newToken(max.cookie, 'build')).json<{ token: string }>().token;
    const result = await callTool(build, 'create_canvas', { name: 'A\u0000B' });
    expect(result.isError).toBe(true);
    expect(result.data).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(result.raw).not.toContain('A\\u0000B');
  });

  it('TC-MCP-005 an agent builds a canvas, within the same limits and scope as the user (SEC-11, SEC-22)', async () => {
    const max = await onPlan('mcp-005-max', MAX_MONTHLY);
    const build = (await newToken(max.cookie, 'build')).json<{ token: string }>().token;
    const read = (await newToken(max.cookie, 'read')).json<{ token: string }>().token;

    const init = await mcp(
      build,
      rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {} }),
    );
    expect(init.json()).toMatchObject({ result: { protocolVersion: '2025-11-25' } });
    expect(
      (await mcp(build, { jsonrpc: '2.0', method: 'notifications/initialized' })).statusCode,
    ).toBe(202);
    const names = async (tok: string) =>
      (await mcp(tok, rpc('tools/list')))
        .json<{ result: { tools: { name: string }[] } }>()
        .result.tools.map((x) => x.name);
    expect(await names(build)).toContain('create_pane');
    expect(await names(read)).not.toContain('create_pane');

    const canvas = await callTool(build, 'create_canvas', { name: 'Built by an agent' });
    expect(canvas.isError).toBe(false);
    const canvasId = canvas.data['id'] as string;
    expect(canvas.data['url']).toMatch(new RegExp(`/c/${canvasId}$`));

    const files = {
      html: '<div class="pane"><p id="out"></p></div>',
      css: '.pane{height:100%}',
      js: "document.getElementById('out').textContent = String(dash.props.label ?? '');",
      manifest: JSON.stringify({
        name: 'Label',
        size: { default: [3, 2] },
        props: { label: { type: 'string', label: 'Label', default: 'hi' } },
      }),
    };
    const before = (await t.request('GET', '/v1/panes', { cookie: max.cookie })).json<unknown[]>();
    const invalid = await callTool(build, 'create_pane', {
      name: 'Broken',
      ...files,
      manifest: '{"size":1}',
    });
    expect(invalid).toMatchObject({ isError: true, data: { code: 'VALIDATION_FAILED' } });
    expect((await t.request('GET', '/v1/panes', { cookie: max.cookie })).json()).toHaveLength(
      before.length,
    );
    const pane = await callTool(build, 'create_pane', { name: 'Label', ...files });
    expect(pane.data).toMatchObject({ version: 1 });
    const paneId = pane.data['id'] as string;

    const placed = await callTool(build, 'add_pane_to_canvas', {
      canvasId,
      paneId,
      x: 0,
      y: 0,
      settings: { label: 'from the agent' },
    });
    expect(placed.data).toMatchObject({ x: 0, y: 0, w: 3, h: 2 });
    const badSettings = await callTool(build, 'add_pane_to_canvas', {
      canvasId,
      paneId,
      settings: { nope: 1 },
    });
    expect(badSettings.isError).toBe(true);
    const seen = await callTool(read, 'get_canvas', { canvasId });
    expect(seen.data['placed']).toEqual([
      expect.objectContaining({ paneId, settings: { label: 'from the agent' } }),
    ]);
    const updated = await callTool(build, 'update_pane', {
      paneId,
      ...files,
      html: '<div class="pane"><b id="out"></b></div>',
    });
    expect(updated.data).toMatchObject({ version: 2, changed: true });
    const gallery = await callTool(build, 'use_gallery_pane', {
      slug: 'clock',
      name: 'Clock',
      canvasId,
      settings: { timeZone: 'UTC' },
    });
    expect(gallery.isError).toBe(false);
    expect(
      (await callTool(read, 'list_gallery', { query: 'clock', limit: 3 })).data['total'],
    ).toBeGreaterThan(0);

    // A read token can't build, and nothing is made.
    const refused = await callTool(read, 'create_canvas', { name: 'Nope' });
    expect(refused).toMatchObject({ isError: true, data: { code: 'FORBIDDEN' } });

    // Secrets: names and allowed hosts only, never the value or its hint.
    const secret = await t.request('POST', '/v1/secrets', {
      cookie: max.cookie,
      body: {
        name: 'AGENT_TOKEN',
        value: 'mcp-005-secret-value-7781',
        allowedHosts: ['api.github.com'],
      },
    });
    const hint = secret.json<{ hint: string }>().hint;
    const secrets = await callTool(read, 'list_secrets');
    expect(secrets.data).toEqual({
      secrets: [{ name: 'AGENT_TOKEN', allowedHosts: ['api.github.com'] }],
    });
    expect(secrets.raw).not.toContain('7781');
    expect(secrets.raw).not.toContain(hint);

    // Another user's canvas or pane is simply not found (SEC-11).
    const other = await onPlan('mcp-005-other', MAX_MONTHLY);
    const theirs = (
      await t.request('POST', '/v1/canvases', { cookie: other.cookie, body: { name: 'Theirs' } })
    ).json<{ id: string }>().id;
    for (const [tool, args] of [
      ['get_canvas', { canvasId: theirs }],
      ['add_pane_to_canvas', { canvasId: theirs, paneId }],
      ['create_canvas', { name: 'x', columns: 99 }],
    ] as const)
      expect((await callTool(build, tool, args)).isError).toBe(true);
    expect((await callTool(build, 'get_canvas', { canvasId: theirs })).data).toMatchObject({
      code: 'NOT_FOUND',
    });

    // The user's plan's canvas limit (Max's, FR-12.7) holds for agents too.
    const limit = limitsForPlan('max', t.config.limits).canvasesPerUser;
    const existing = ((await callTool(read, 'list_canvases')).data['canvases'] as unknown[]).length;
    for (let n = existing; n < limit; n += 1)
      expect((await callTool(build, 'create_canvas', { name: `C${String(n)}` })).isError).toBe(
        false,
      );
    expect(await callTool(build, 'create_canvas', { name: 'One too many' })).toMatchObject({
      isError: true,
      data: { code: 'LIMIT_REACHED' },
    });

    // Every call is in the activity log, with whether it worked.
    const activity = (await t.request('GET', '/v1/tokens/activity', { cookie: max.cookie })).json<
      { action: string; tool: string | null; ok: boolean | null }[]
    >();
    expect(activity).toContainEqual(
      expect.objectContaining({ action: 'mcp.call', tool: 'create_pane', ok: true }),
    );
    expect(activity).toContainEqual(
      expect.objectContaining({ action: 'mcp.call', tool: 'create_pane', ok: false }),
    );
    expect(activity.length).toBeGreaterThan(30);
    expect(activity.length).toBeLessThanOrEqual(50);
  });
});
