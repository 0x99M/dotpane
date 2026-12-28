// The MCP route end to end (FR-14.3 to FR-14.5, SEC-11, SEC-19, SEC-21, SEC-22): the read tools
// over panes and the Gallery, settings on a placed pane, a Gallery pane without a canvas, the
// protocol header at the route, an unexpected failure inside a tool, and the access-token checks
// for disabled users, unknown client addresses, expired tokens and the activity log. Max is set
// the way Paddle's webhook sets it (applySubscriptionUpdate).
import { applySubscriptionUpdate, schema } from '@dotpane/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CanvasesService } from '../canvases/canvases.service.ts';
import { FakePaddle, PADDLE_TEST_PRICES, paddleTestEnv } from '../testing/fake-paddle.ts';
import { APP_ORIGIN, createTestApi, email, type TestApi } from '../testing/harness.ts';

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

const newToken = async (cookie: string, scope: 'read' | 'build' = 'build', name = 'Agent') => {
  const res = await t.request('POST', '/v1/tokens', {
    cookie,
    body: { name, scope, expiresInDays: 30 },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ token: string; accessToken: { id: string } }>();
};
const mcp = (
  token: string | null,
  body: unknown,
  over: { headers?: Record<string, string>; remoteAddress?: string } = {},
) =>
  t.request('POST', '/v1/mcp', {
    raw: true,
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
  };
};
const activity = async (cookie: string) =>
  (await t.request('GET', '/v1/tokens/activity', { cookie })).json<
    { action: string; tool: string | null; ok: boolean | null; tokenName: string | null }[]
  >();

const LABEL_PANE = {
  html: '<div class="pane"><p id="out"></p></div>',
  css: '.pane{height:100%}',
  js: "document.getElementById('out').textContent = String(dash.props.label ?? '');",
  manifest: JSON.stringify({
    name: 'Label',
    size: { default: [3, 2] },
    props: { label: { type: 'string', label: 'Label', default: 'hi' } },
  }),
};

describe('MCP tools over the route (FR-14.3, FR-14.4)', () => {
  it('list_panes and get_pane read the user’s panes, including one never saved as a version', async () => {
    const max = await onMax('mcp-int-panes');
    const { token: build } = await newToken(max.cookie, 'build');
    const { token: read } = await newToken(max.cookie, 'read');
    // Made in the web app: a draft only, no version yet.
    const draft = (
      await t.request('POST', '/v1/panes', {
        cookie: max.cookie,
        body: { name: 'Draft only', template: 'blank' },
      })
    ).json<{ id: string }>();
    const saved = await callTool(build, 'create_pane', { name: 'Saved', ...LABEL_PANE });
    const savedId = saved.data['id'] as string;

    const listed = await callTool(read, 'list_panes');
    expect(listed.isError).toBe(false);
    expect(listed.data['panes']).toEqual(
      expect.arrayContaining([
        {
          id: draft.id,
          name: 'Draft only',
          latestVersion: null,
          usedOnCanvases: 0,
          fromGallery: null,
          url: `${APP_ORIGIN}/panes/${draft.id}`,
        },
        expect.objectContaining({ id: savedId, name: 'Saved', latestVersion: 1 }),
      ]),
    );

    const unsaved = await callTool(read, 'get_pane', { paneId: draft.id });
    expect(unsaved).toMatchObject({
      isError: false,
      data: { id: draft.id, name: 'Draft only', latestVersion: null, usedOn: [] },
    });
    expect(Object.keys(unsaved.data['files'] as object).sort()).toEqual(
      expect.arrayContaining(['css', 'html', 'js']),
    );

    // Placed on a canvas: get_pane names it, with the latest version.
    const canvasId = (await callTool(build, 'create_canvas', { name: 'Uses Saved' })).data[
      'id'
    ] as string;
    expect(
      (await callTool(build, 'add_pane_to_canvas', { canvasId, paneId: savedId })).isError,
    ).toBe(false);
    expect((await callTool(read, 'get_pane', { paneId: savedId })).data).toMatchObject({
      latestVersion: 1,
      files: { html: LABEL_PANE.html, manifest: LABEL_PANE.manifest },
      usedOn: [{ canvasId, canvasName: 'Uses Saved' }],
      url: `${APP_ORIGIN}/panes/${savedId}`,
    });

    // Another user's pane is not found (SEC-11).
    const other = await onMax('mcp-int-panes-other');
    const { token: theirs } = await newToken(other.cookie, 'read');
    expect(await callTool(theirs, 'get_pane', { paneId: savedId })).toMatchObject({
      isError: true,
      data: { code: 'NOT_FOUND' },
    });
    expect((await callTool(theirs, 'list_panes')).data).toEqual({ panes: [] });
  });

  it('list_gallery returns 20 by default, and filters by tag and words', async () => {
    const max = await onMax('mcp-int-gallery');
    const { token } = await newToken(max.cookie, 'read');
    const all = (await callTool(token, 'list_gallery')).data as {
      total: number;
      panes: { slug: string; tags: string[]; name: string; summary: string }[];
    };
    expect(all.total).toBeGreaterThan(20);
    expect(all.panes).toHaveLength(20);

    const tag = all.panes[0]?.tags[0] ?? '';
    const tagged = (await callTool(token, 'list_gallery', { tag, limit: 50 })).data as typeof all;
    expect(tagged.total).toBeGreaterThan(0);
    expect(tagged.total).toBeLessThan(all.total);
    for (const p of tagged.panes) expect(p.tags).toContain(tag);
    expect((await callTool(token, 'list_gallery', { tag: 'no-such-tag' })).data).toEqual({
      total: 0,
      panes: [],
    });
    // Words and a tag together: both must match, and blank words are ignored.
    const both = (await callTool(token, 'list_gallery', { query: '  clock  ', tag, limit: 50 }))
      .data as typeof all;
    for (const p of both.panes) {
      expect(p.tags).toContain(tag);
      expect(`${p.name} ${p.summary} ${p.tags.join(' ')}`.toLowerCase()).toContain('clock');
    }
  });

  it('set_pane_settings replaces a placed pane’s settings, checked against its manifest', async () => {
    const max = await onMax('mcp-int-settings');
    const { token } = await newToken(max.cookie, 'build');
    const canvasId = (await callTool(token, 'create_canvas', { name: 'Settings' })).data[
      'id'
    ] as string;
    const paneId = (await callTool(token, 'create_pane', { name: 'Label', ...LABEL_PANE })).data[
      'id'
    ] as string;
    // Empty settings change nothing: the placement keeps the manifest's defaults.
    const placed = await callTool(token, 'add_pane_to_canvas', { canvasId, paneId, settings: {} });
    expect(placed).toMatchObject({ isError: false, data: { w: 3, h: 2 } });
    const instanceId = placed.data['instanceId'] as string;

    const set = await callTool(token, 'set_pane_settings', {
      instanceId,
      settings: { label: 'changed by the agent' },
    });
    expect(set).toEqual({
      isError: false,
      data: { instanceId, settings: { label: 'changed by the agent' } },
    });
    // A prop the manifest doesn't declare: refused, and the settings stay as they were.
    expect(
      await callTool(token, 'set_pane_settings', { instanceId, settings: { nope: 1 } }),
    ).toMatchObject({ isError: true, data: { code: 'VALIDATION_FAILED' } });
    const seen = await callTool(token, 'get_canvas', { canvasId });
    expect(seen.data['placed']).toEqual([
      expect.objectContaining({ instanceId, settings: { label: 'changed by the agent' } }),
    ]);
    // A read token can't change settings.
    const { token: read } = await newToken(max.cookie, 'read');
    expect(
      await callTool(read, 'set_pane_settings', { instanceId, settings: { label: 'x' } }),
    ).toMatchObject({ isError: true, data: { code: 'FORBIDDEN' } });
  });

  it('use_gallery_pane without a canvas copies the pane only and links to the pane', async () => {
    const max = await onMax('mcp-int-gallery-use');
    const { token } = await newToken(max.cookie, 'build');
    const used = await callTool(token, 'use_gallery_pane', {
      slug: 'clock',
      name: 'My clock',
      canvasId: null,
    });
    expect(used.isError).toBe(false);
    const paneId = used.data['paneId'] as string;
    expect(used.data).toEqual({
      paneId,
      instanceId: null,
      url: `${APP_ORIGIN}/panes/${paneId}`,
    });
    expect((await callTool(token, 'list_panes')).data['panes']).toEqual([
      expect.objectContaining({ id: paneId, name: 'My clock', fromGallery: 'clock' }),
    ]);
    expect((await callTool(token, 'list_canvases')).data['canvases']).toEqual([]);
  });
});

describe('the MCP route (FR-14.3, SEC-21)', () => {
  it('checks the MCP-Protocol-Version header the client sends', async () => {
    const max = await onMax('mcp-int-header');
    const { token } = await newToken(max.cookie, 'read');
    const unsupported = await mcp(token, rpc('ping'), {
      headers: { 'mcp-protocol-version': '2020-01-01' },
    });
    expect(unsupported.statusCode).toBe(400);
    expect(unsupported.json()).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Unsupported MCP-Protocol-Version.' },
    });
    const supported = await mcp(token, rpc('ping'), {
      headers: { 'mcp-protocol-version': '2025-06-18' },
    });
    expect([supported.statusCode, supported.json()]).toEqual([
      200,
      expect.objectContaining({ result: {} }),
    ]);
  });

  it('an unexpected failure inside a tool is a JSON-RPC internal error with the call’s id, logged and recorded', async () => {
    const max = await onMax('mcp-int-internal');
    const { token } = await newToken(max.cookie, 'read', 'Failing agent');
    const canvases = t.api.app.get(CanvasesService);
    const spy = vi
      .spyOn(canvases, 'list')
      .mockRejectedValue(new Error('mcp-int database went away'));
    try {
      for (const id of ['call-a', 77]) {
        const res = await mcp(token, {
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name: 'list_canvases' },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        // The cause stays in the log, not in the answer.
        expect(res.json()).toEqual({
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: 'Internal error.' },
        });
      }
    } finally {
      spy.mockRestore();
    }
    expect(t.logs.text()).toContain('mcp call failed');
    expect(await activity(max.cookie)).toContainEqual(
      expect.objectContaining({
        action: 'mcp.call',
        tool: 'list_canvases',
        ok: false,
        tokenName: 'Failing agent',
      }),
    );
    // The tool works again once the failure is gone.
    expect((await callTool(token, 'list_canvases')).isError).toBe(false);
  });
});

describe('MCP access tokens (FR-14, SEC-19, SEC-21)', () => {
  it('a disabled user’s token is refused as invalid', async () => {
    const max = await onMax('mcp-int-disabled');
    const { token } = await newToken(max.cookie, 'read');
    expect((await mcp(token, rpc('ping'))).statusCode).toBe(200);
    await t.database.db
      .update(schema.users)
      .set({ disabledAt: t.clock.now() })
      .where(eq(schema.users.id, max.userId));
    const refused = await mcp(token, rpc('ping'));
    expect(refused.statusCode).toBe(401);
    expect(refused.headers['www-authenticate']).toContain('error="invalid_token"');
  });

  it('a failed check from a client whose address is unknown is a 401 counted under "unknown"', async () => {
    // A peer that isn't an IP address: the client address is unknown. (The count itself, up to
    // the 429, is TC-MCP-004's; the unit test checks the key.)
    const res = await mcp(`dp_mcp_${'C'.repeat(43)}`, rpc('ping'), {
      remoteAddress: 'not-an-address',
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toContain('error="invalid_token"');
    expect(await t.redis.keys('mcp:auth-fail:unknown:*')).toHaveLength(1);
  });

  it('an expired token can still be revoked; the activity log names it as unknown', async () => {
    const max = await onMax('mcp-int-revoke-expired');
    const old = await newToken(max.cookie, 'read', 'Old agent');
    await t.database.db
      .update(schema.accessTokens)
      .set({ expiresAt: new Date(t.clock.now().getTime() - 1000) })
      .where(eq(schema.accessTokens.id, old.accessToken.id));
    // Not listed any more, but its row is still there to delete.
    expect((await t.request('GET', '/v1/tokens', { cookie: max.cookie })).json()).toEqual([]);
    expect(
      (await t.request('DELETE', `/v1/tokens/${old.accessToken.id}`, { cookie: max.cookie }))
        .statusCode,
    ).toBe(204);
    const rows = await t.database.db
      .select()
      .from(schema.accessTokens)
      .where(eq(schema.accessTokens.id, old.accessToken.id));
    expect(rows).toEqual([]);
    expect((await activity(max.cookie))[0]).toEqual({
      action: 'token.revoke',
      tool: null,
      ok: null,
      tokenName: null,
      createdAt: expect.any(String) as string,
    });
    // Revoking it again: not found.
    expect(
      (await t.request('DELETE', `/v1/tokens/${old.accessToken.id}`, { cookie: max.cookie }))
        .statusCode,
    ).toBe(404);
  });

  it('an activity row with no details reads as nulls, never as a failure', async () => {
    const max = await onMax('mcp-int-activity-null');
    await t.database.db.insert(schema.auditLog).values({
      userId: max.userId,
      action: 'token.create',
      targetType: 'access_token',
      targetId: null,
      meta: null,
      ip: null,
    });
    const res = await t.request('GET', '/v1/tokens/activity', { cookie: max.cookie });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        action: 'token.create',
        tool: null,
        ok: null,
        tokenName: null,
        createdAt: expect.any(String) as string,
      },
    ]);
  });
});
