// TC-SH-010…TC-SH-014 (FR-17, SEC-29, SEC-26): read-only links, through the real proxy stack.
// A link is reachable by anyone who has it, so every test here looks at it as an attacker would:
// what it reveals, what its viewers' calls may do with the owner's secrets, and when it stops.
import { shareForCanvas } from '@dotpane/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import {
  createProxyStack,
  MU,
  problemCode,
  proxied,
  type ProxyFixture,
  type ProxyStack,
  proxyFixture,
} from '../testing/proxy-stack.ts';
import { approved, actor, expectStatus } from '../testing/resources.ts';
import { replayKey } from '../proxy/proxy.service.ts';
import { shareToken } from './share-token.ts';

let s: ProxyStack;
beforeAll(async () => {
  s = await createProxyStack();
});
afterAll(async () => {
  await s.close();
});
beforeEach(async () => {
  await s.reset();
});

interface ShareState {
  share: { url: string; blur: boolean; createdAt: string } | null;
  available: boolean;
}
const bearer: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
const tokenOf = (state: ShareState) => (state.share?.url ?? '').split('/v/')[1] ?? '';
const open = (token: string) => s.t.request('GET', `/v1/shares/${token}`);
const viewerCall = (token: string, instanceId: string, request: Record<string, unknown>) =>
  s.t.request('POST', `/v1/shares/${token}/proxy`, {
    body: { instanceId, request: { method: 'GET', headers: [], body: null, ...request } },
  });
const makeLink = async (f: ProxyFixture, blur = true) =>
  expectStatus<ShareState>(
    await f.a.call('POST', `/v1/canvases/${f.canvasId}/share`, { blur }),
    201,
  );
async function setFree(f: ProxyFixture, free: boolean) {
  const { rows } = await s.t.database.pool.query<{ email: string }>(
    'select email from users where id = $1',
    [f.a.userId],
  );
  await s.t.signIn(rows[0]?.email ?? '', { plan: free ? 'free' : 'pro' });
}

describe('the owner’s link (FR-17.1)', () => {
  it('TC-SH-010 Pro makes, changes, replaces and ends a link; Free and other users cannot', async () => {
    const f = await proxyFixture(s, 'sh10');
    const other = await actor(s.t, 'sh10-other');
    expect(
      expectStatus<ShareState>(await f.a.call('GET', `/v1/canvases/${f.canvasId}/share`), 200),
    ).toEqual({ share: null, available: true });

    const first = await makeLink(f);
    expect(first.share?.url).toMatch(/^https?:\/\/[^/]+\/v\/[0-9a-f]{32}[A-Za-z0-9_-]{22}$/u);
    expect(first.share?.blur).toBe(true);
    // The token is computed, not stored: the row holds no part of its MAC.
    const row = await shareForCanvas(s.t.database.db, f.a.userId, f.canvasId);
    expect(JSON.stringify(row)).not.toContain(tokenOf(first).slice(32));
    expect(
      expectStatus<ShareState>(await f.a.call('GET', `/v1/canvases/${f.canvasId}/share`), 200),
    ).toEqual(first);
    const unblurred = expectStatus<ShareState>(
      await f.a.call('PATCH', `/v1/canvases/${f.canvasId}/share`, { blur: false }),
      200,
    );
    expect(unblurred.share).toEqual({ ...first.share, blur: false });
    expect(expectStatus<{ blur: boolean }>(await open(tokenOf(first)), 200).blur).toBe(false);

    // Another user can't see, make, change or end it.
    for (const [method, body] of [
      ['GET', undefined],
      ['POST', { blur: true }],
      ['PATCH', { blur: true }],
      ['DELETE', undefined],
    ] as const)
      expect((await other.call(method, `/v1/canvases/${f.canvasId}/share`, body)).statusCode).toBe(
        404,
      );

    // A new link ends the old one.
    const second = await makeLink(f);
    expect(tokenOf(second)).not.toBe(tokenOf(first));
    expect((await open(tokenOf(first))).statusCode).toBe(404);
    expect((await open(tokenOf(second))).statusCode).toBe(200);

    // Ending it: the link is gone at once; ending it again is 404.
    expect((await f.a.call('DELETE', `/v1/canvases/${f.canvasId}/share`)).statusCode).toBe(204);
    expect((await open(tokenOf(second))).statusCode).toBe(404);
    expect((await f.a.call('DELETE', `/v1/canvases/${f.canvasId}/share`)).statusCode).toBe(404);

    // Free: no new link, and an existing one stops answering until Pro again.
    const third = await makeLink(f);
    await setFree(f, true);
    expect(
      problemCode(await f.a.call('POST', `/v1/canvases/${f.canvasId}/share`, { blur: true })),
    ).toEqual([403, 'FORBIDDEN']);
    expect(
      expectStatus<ShareState>(await f.a.call('GET', `/v1/canvases/${f.canvasId}/share`), 200)
        .available,
    ).toBe(false);
    expect((await open(tokenOf(third))).statusCode).toBe(404);
    await setFree(f, false);
    expect((await open(tokenOf(third))).statusCode).toBe(200);
  });
});

describe('what a link reveals (FR-17.2, FR-17.4, SEC-29)', () => {
  it('TC-SH-011 a forged, malformed or other-key token is refused before any lookup; the answer names no one', async () => {
    const f = await proxyFixture(s, 'sh11');
    const token = tokenOf(await makeLink(f));
    const canvas = expectStatus(await open(token), 200);
    expect(Object.keys(canvas).sort()).toEqual([
      'blur',
      'cellHeight',
      'columns',
      'instances',
      'kind',
      'name',
      'sections',
    ]);
    const text = JSON.stringify(canvas);
    expect(text).not.toContain(f.a.userId);
    expect(text).not.toContain(f.secretId);
    expect(text).not.toContain('@');
    expect(text).not.toContain(TEST_SECRET);

    // Same id, another MAC; another secret's MAC; a cut token; a token for an id that has none.
    const id = token.slice(0, 32);
    const forged = `${id}${'A'.repeat(22)}`;
    const otherKey = shareToken(
      `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`,
      Buffer.alloc(32, 7),
    );
    const unknown = shareToken('0190a000-0000-7000-8000-000000000000', s.t.config.authCookieSecret);
    for (const bad of [forged, otherKey, unknown]) {
      expect((await open(bad)).statusCode, bad).toBe(404);
      expect(
        (await s.t.request('GET', `/v1/shares/${bad}/instances/${f.instanceId}/runtime`))
          .statusCode,
      ).toBe(404);
      expect((await viewerCall(bad, f.instanceId, { url: `https://${MU}/echo` })).statusCode).toBe(
        404,
      );
    }
    // OQ-116 (screen 20): a token that isn't the right shape answers exactly like a missing
    // link, on every route that takes one, so the page says one thing for every bad link.
    const missing = await open(unknown);
    for (const shape of [token.slice(0, 40), `${token}x`, 'not-a-link', `${id}${'!'.repeat(22)}`]) {
      const res = await open(shape);
      expect(res.statusCode, shape).toBe(404);
      expect({ ...res.json<object>(), requestId: '' }, shape).toEqual({
        ...missing.json<object>(),
        requestId: '',
      });
      expect(
        (await s.t.request('GET', `/v1/shares/${shape}/instances/${f.instanceId}/runtime`))
          .statusCode,
      ).toBe(404);
      expect((await s.t.request('GET', `/v1/shares/${shape}/keys`)).statusCode).toBe(404);
      expect(
        (await viewerCall(shape, f.instanceId, { url: `https://${MU}/echo` })).statusCode,
      ).toBe(404);
      expect((await f.a.call('POST', `/v1/shares/${shape}/join`)).statusCode).toBe(404);
    }
  });

  it('TC-SH-012 a pane from the Marketplace is listed but not shown, and its code is never sent (SEC-26)', async () => {
    const f = await proxyFixture(s, 'sh12');
    const seller = await actor(s.t, 'sh12-seller', { plan: 'ultra' });
    expectStatus(
      await seller.call('PUT', '/v1/studio/profile', {
        handle: 'sh12-seller',
        displayName: 'Seller',
        bio: '',
        storeUrl: 'https://store.example.com',
      }),
      200,
    );
    const marker = 'sh12-market-code';
    const sold = await seller.pane({ html: `<p>${marker}</p>` });
    const listing = expectStatus<{ id: string }>(
      await seller.call('POST', '/v1/studio/listings', {
        paneId: sold.id,
        name: 'Bought pane',
        summary: '',
        description: '',
        tags: [],
        access: 'free',
        license: 'personal',
        licenseText: '',
        buyUrl: null,
        gumroadProductId: null,
        lemonSqueezyProductId: null,
      }),
      201,
    );
    await approved(
      s.t.database.db,
      await seller.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
    );
    const added = expectStatus<{ panes: { paneId: string }[] }>(
      await f.a.call('POST', `/v1/market/listings/${listing.id}/add`, { acceptLicense: true }),
      201,
    );
    const bought = expectStatus<{ id: string }>(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/instances`, {
        paneId: added.panes[0]?.paneId,
      }),
      201,
    );
    // A placement on another of the owner's canvases.
    const elsewhere = expectStatus<{ id: string }>(
      await f.a.call('POST', '/v1/canvases', { name: 'Private' }),
      201,
    );
    const hidden = expectStatus<{ id: string }>(
      await f.a.call('POST', `/v1/canvases/${elsewhere.id}/instances`, { paneId: f.paneId }),
      201,
    );

    const token = tokenOf(await makeLink(f));
    const canvas = expectStatus<{ instances: { id: string; shown: boolean }[] }>(
      await open(token),
      200,
    );
    expect(canvas.instances.map((i) => [i.id, i.shown]).sort()).toEqual(
      [
        [f.instanceId, true],
        [bought.id, false],
      ].sort(),
    );
    expect(
      (await s.t.request('GET', `/v1/shares/${token}/instances/${f.instanceId}/runtime`))
        .statusCode,
    ).toBe(200);
    for (const id of [bought.id, hidden.id]) {
      const res = await s.t.request('GET', `/v1/shares/${token}/instances/${id}/runtime`);
      expect(res.statusCode, id).toBe(404);
      expect(res.body).not.toContain(marker);
      expect((await viewerCall(token, id, { url: `https://${MU}/echo` })).statusCode).toBe(404);
    }
  });
});

describe('viewers’ calls (FR-17.3, SEC-29)', () => {
  it('TC-SH-013 a viewer repeats only the owner’s own GETs, answered for a minute, with secrets injected and scrubbed', async () => {
    const f = await proxyFixture(s, 'sh13');
    const token = tokenOf(await makeLink(f));
    const url = `https://${MU}/echo?n=1`;

    // Before the owner's pane made the call, a viewer can't.
    expect(problemCode(await viewerCall(token, f.instanceId, { url, headers: bearer }))).toEqual([
      403,
      'FORBIDDEN',
    ]);
    expect(s.egressCalls()).toBe(0);

    // The owner's pane makes it; now a viewer may repeat exactly it.
    proxied(await f.proxy({ url, headers: bearer }));
    expect(await s.t.redis.zcard(replayKey(f.instanceId))).toBe(1);
    await s.reset();
    const first = proxied(await viewerCall(token, f.instanceId, { url, headers: bearer }));
    expect(first.fromCache).toBe(false);
    expect((await s.muRequests())[0]?.headers['authorization']).toBe(`Bearer ${TEST_SECRET}`);
    expect(JSON.stringify(first)).not.toContain(TEST_SECRET);
    // Within the minute, every viewer gets that answer without another call.
    const again = proxied(await viewerCall(token, f.instanceId, { url, headers: bearer }));
    expect(again.fromCache).toBe(true);
    expect(s.egressCalls()).toBe(1);

    // Anything else is refused before egress: another URL, another header, a POST, a body.
    for (const request of [
      { url: `https://${MU}/echo?n=2`, headers: bearer },
      { url, headers: [...bearer, ['x-extra', '1']] },
      { url: `https://${MU}/leak?enc=raw`, headers: bearer },
      { url, headers: bearer, method: 'POST', body: '{}' },
      { url, headers: bearer, method: 'DELETE' },
    ])
      expect(
        problemCode(await viewerCall(token, f.instanceId, request)),
        JSON.stringify(request),
      ).toEqual([403, 'FORBIDDEN']);
    expect(s.egressCalls()).toBe(1);
    // Viewers' calls are the owner's: they count in the owner's usage.
    const usage = expectStatus<{ proxyCalls: number }>(await f.a.call('GET', '/v1/usage'), 200);
    expect(usage.proxyCalls).toBe(2);
  });

  it('TC-SH-020 only calls that passed the limits are remembered, at most 200 per placed pane (LR-37)', async () => {
    const f = await proxyFixture(s, 'sh20');
    const token = tokenOf(await makeLink(f));
    const at = (n: number) => ({ url: `https://${MU}/echo?n=${String(n)}`, headers: bearer });
    // Pro allows 60 calls a minute; the 61st is refused and leaves nothing to repeat.
    // The test clock stands still; a millisecond apart, as real calls are, so "oldest" is clear.
    for (let n = 0; n < 60; n++) {
      s.t.clock.advance(1);
      proxied(await f.proxy(at(n)));
    }
    const refused = await f.proxy(at(60));
    expect(refused.statusCode).toBe(429);
    expect(await s.t.redis.zcard(replayKey(f.instanceId))).toBe(60);
    expect(problemCode(await viewerCall(token, f.instanceId, at(60)))).toEqual([403, 'FORBIDDEN']);
    // Past 200, the oldest go: the list never grows without end.
    for (let n = 61; n < 215; n++) {
      s.t.clock.advance((n - 61) % 50 === 0 ? 61_000 : 1);
      proxied(await f.proxy(at(n)));
    }
    expect(await s.t.redis.zcard(replayKey(f.instanceId))).toBe(200);
    expect(problemCode(await viewerCall(token, f.instanceId, at(0)))).toEqual([403, 'FORBIDDEN']);
    proxied(await viewerCall(token, f.instanceId, at(214)));
    // Seven days on, nothing is left to repeat.
    s.t.clock.advance(7 * 24 * 3600_000 + 1000);
    expect(problemCode(await viewerCall(token, f.instanceId, at(214)))).toEqual([403, 'FORBIDDEN']);
  });

  it('TC-SH-021 viewers can’t use up the owner’s calls or decide how old the data is (LR-38, LR-39)', async () => {
    const f = await proxyFixture(s, 'sh21');
    const token = tokenOf(await makeLink(f));
    const url = `https://${MU}/echo?n=21`;
    proxied(await f.proxy({ url, headers: bearer }));
    // A viewer asks for an hour's cache; within the minute repeats come from the cache.
    proxied(await viewerCall(token, f.instanceId, { url, headers: bearer, cache: 3600 }));
    await s.reset();
    // The owner has used up their minute: cached answers still reach viewers.
    for (let n = 0; n < 60; n++) {
      s.t.clock.advance(1);
      await f.proxy({ url: `https://${MU}/echo?own=${String(n)}`, headers: bearer });
    }
    expect((await f.proxy({ url: `https://${MU}/echo?own=x`, headers: bearer })).statusCode).toBe(
      429,
    );
    const upstreamSoFar = s.egressCalls();
    const cachedForViewer = proxied(
      await viewerCall(token, f.instanceId, { url, headers: bearer }),
    );
    expect(cachedForViewer.fromCache).toBe(true);
    expect(s.egressCalls()).toBe(upstreamSoFar);
    // Past the minute the viewer's hour doesn't count: the next call is fresh (61 s, a new window).
    s.t.clock.advance(61_000);
    const fresh = proxied(
      await viewerCall(token, f.instanceId, { url, headers: bearer, cache: 3600 }),
    );
    expect(fresh.fromCache).toBe(false);
    // The owner asking for 30 s never gets an answer 45 s old.
    s.t.clock.advance(45_000);
    expect(proxied(await f.proxy({ url, headers: bearer, cache: 30 })).fromCache).toBe(false);

    // A failure is answered once upstream, then from memory for the minute, for viewers.
    const failing = `https://${MU}/status/404`;
    s.t.clock.advance(61_000);
    await f.proxy({ url: failing, headers: bearer });
    await s.reset();
    for (let n = 0; n < 5; n++)
      await viewerCall(token, f.instanceId, { url: failing, headers: bearer });
    expect(s.egressCalls()).toBe(1);
  });

  it('TC-SH-023 a watched link keeps the owner’s calls: the 7 days count from the last view (LR-12)', async () => {
    const f = await proxyFixture(s, 'sh22');
    const token = tokenOf(await makeLink(f));
    const url = `https://${MU}/echo?n=22`;
    const day = 24 * 3600_000;
    proxied(await f.proxy({ url, headers: bearer }));
    // The owner never opens the canvas again; a TV on the link repeats the call every few days.
    for (let n = 0; n < 4; n++) {
      s.t.clock.advance(6 * day);
      proxied(await viewerCall(token, f.instanceId, { url, headers: bearer }));
    }
    // 24 days after the owner's call, still one call remembered, and only that one.
    expect(await s.t.redis.zcard(replayKey(f.instanceId))).toBe(1);
    // A refused request renews nothing and adds nothing.
    await viewerCall(token, f.instanceId, { url: `${url}&other=1`, headers: bearer });
    expect(await s.t.redis.zcard(replayKey(f.instanceId))).toBe(1);
    // Nobody watches for more than 7 days: the link stops repeating it.
    s.t.clock.advance(7 * day + 1000);
    expect(problemCode(await viewerCall(token, f.instanceId, { url, headers: bearer }))).toEqual([
      403,
      'FORBIDDEN',
    ]);
  });

  it('TC-SH-014 a viewer’s call never records a call to repeat, and needs no session or cookie', async () => {
    const f = await proxyFixture(s, 'sh14');
    const token = tokenOf(await makeLink(f));
    const url = `https://${MU}/echo?n=14`;
    proxied(await f.proxy({ url, headers: bearer }));
    const before = await s.t.redis.zrange(replayKey(f.instanceId), '0', '-1');
    // A viewer's own new request is refused and leaves nothing behind for the next viewer.
    await viewerCall(token, f.instanceId, { url: `${url}&evil=1`, headers: bearer });
    expect(await s.t.redis.zrange(replayKey(f.instanceId), '0', '-1')).toEqual(before);
    // The owner's session cookie isn't needed, and isn't used if sent.
    const res = await s.t.request('POST', `/v1/shares/${token}/proxy`, {
      cookie: '__Host-dp_session=not-a-session',
      body: {
        instanceId: f.instanceId,
        request: { method: 'GET', url, headers: bearer, body: null },
      },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('opening links from an address that can’t be told (FR-17)', () => {
  it('every such request shares one limit, apart from known addresses', async () => {
    const f = await proxyFixture(s, 'sh-noip');
    const token = tokenOf(await makeLink(f));
    await s.t.redis.del('rl:share:unknown');
    for (const remoteAddress of ['unix-socket', 'not-an-address'])
      expectStatus(await s.t.request('GET', `/v1/shares/${token}`, { remoteAddress }), 200);
    expect(await s.t.redis.zcard('rl:share:unknown')).toBe(2);
    expectStatus(await open(token), 200);
    expect(await s.t.redis.zcard('rl:share:unknown')).toBe(2);
    expect(await s.t.redis.zcard('rl:share:127.0.0.1')).toBeGreaterThan(0);
  });
});

describe('extended views on a link (FR-23.6)', () => {
  it('TC-EXT-009 a link tells its viewer how the owner set extended views to open, and nothing else; a dead or forged link tells nothing', async () => {
    const f = await proxyFixture(s, 'ext9');
    const state = await makeLink(f);
    const token = tokenOf(state);
    const view = (t: string) => s.t.request('GET', `/v1/shares/${t}/view`);
    expect(expectStatus(await view(token), 200)).toEqual({
      extended: { opens: 'hover', off: [] },
    });

    expectStatus(
      await f.a.call('PUT', `/v1/canvases/${f.canvasId}/view`, {
        opens: 'button',
        panes: { [f.instanceId]: false },
      }),
      200,
    );
    const set = await view(token);
    expect(expectStatus(set, 200)).toEqual({
      extended: { opens: 'button', off: [f.instanceId] },
    });
    // Only the setting: no owner, no key, nothing about the panes but the id the canvas already gave.
    expect(set.body).not.toContain(f.a.userId);
    expect(set.body).not.toContain(f.secretId);
    expect(set.body).not.toContain('@');

    // A token nobody was given, and a link its owner ended: the same nothing as the canvas itself.
    const forged = `${token.slice(0, 32)}${'A'.repeat(22)}`;
    expect((await view(forged)).statusCode).toBe(404);
    expectStatus(await f.a.call('DELETE', `/v1/canvases/${f.canvasId}/share`), 204);
    expect((await view(token)).statusCode).toBe(404);
  });
});
