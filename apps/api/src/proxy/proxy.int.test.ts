// TEST-PLAN §3.3 (integration cases) through the real stack: api → signed egress → HTTPS
// mock-upstream. Security cases are in proxy.sec.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { ControllableKeyProvider } from '../testing/key-providers.ts';
import {
  createProxyStack,
  DOWN,
  fixtureManifest,
  MU,
  NX,
  OTHER,
  PREVIEW,
  PRIVATE,
  problemCode,
  proxied,
  type ProxyStack,
  proxyFixture,
} from '../testing/proxy-stack.ts';
import { expectStatus } from '../testing/resources.ts';
import { usageHitsKey, usageKey } from './proxy.service.ts';

let s: ProxyStack;
let keys: ControllableKeyProvider | undefined;
beforeAll(async () => {
  s = await createProxyStack({
    env: { LIMIT_PROXY_TIMEOUT_MS: '1000' },
    keyProvider: (local) => (keys = new ControllableKeyProvider(local)),
  });
});
afterAll(async () => {
  await s.close();
});
beforeEach(async () => {
  await s.reset();
});

const at = (path: string, host = MU) => `https://${host}${path}`;
const auth: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the body type
const json = <T>(body: string) => JSON.parse(body) as T;
interface Echo {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
}

describe('proxy (FR-07)', () => {
  it('TC-PX-001 a GET returns the upstream response as text', async () => {
    const f = await proxyFixture(s, 'px1');
    const res = proxied(await f.proxy({ url: at('/json') }));
    expect(res).toMatchObject({
      status: 200,
      statusText: 'OK',
      bodyEncoding: 'text',
      fromCache: false,
    });
    expect(json<{ ok: boolean }>(res.body).ok).toBe(true);
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
    expect(s.egressCalls()).toBe(1);
  });

  it('TC-PX-003 a wildcard rule matches exactly one label', async () => {
    const f = await proxyFixture(s, 'px3');
    expect(proxied(await f.proxy({ url: 'https://a.wild.mock.dotpane.com/json' })).status).toBe(
      200,
    );
    for (const url of ['https://wild.mock.dotpane.com/', 'https://a.b.wild.mock.dotpane.com/'])
      expect(problemCode(await f.proxy({ url })), url).toEqual([403, 'PROXY_HOST_NOT_ALLOWED']);
  });

  it('TC-PX-006 TC-PX-007 TC-PX-008 placeholders in a query value, a header and a text body', async () => {
    const f = await proxyFixture(s, 'px6');
    expectStatus(await f.proxy({ url: at('/echo?k={{secrets.TEST_TOKEN}}&z=1') }), 200);
    expectStatus(await f.proxy({ url: at('/echo'), headers: auth }), 200);
    expectStatus(
      await f.proxy({ method: 'POST', url: at('/echo'), body: '{"t":"{{secrets.TEST_TOKEN}}"}' }),
      200,
    );
    const [query, header, body] = await s.muRequests();
    expect(query?.query).toEqual({ k: TEST_SECRET, z: '1' });
    expect(header?.headers['authorization']).toBe(`Bearer ${TEST_SECRET}`);
    expect(body?.method).toBe('POST');
    // The echoed body is scrubbed on the way back; MU saw the value (checked via the scrub).
    const echoed = proxied(
      await f.proxy({ method: 'POST', url: at('/echo'), body: '{"t":"{{secrets.TEST_TOKEN}}"}' }),
    );
    expect(json<Echo>(echoed.body).body).toBe('{"t":"[redacted]"}');
  });

  it('TC-PX-010 TC-PX-011 several secrets, and whitespace inside the braces', async () => {
    const f = await proxyFixture(s, 'px10', {
      manifest: fixtureManifest({
        secrets: {
          TEST_TOKEN: { label: 'T', hosts: [MU], required: true },
          OTHER: { label: 'O', hosts: [MU], required: false },
        },
      }),
    });
    const other = await f.createSecret('OTHER_ONE', 'other-value-91f0');
    await f.bind(f.instanceId, { TEST_TOKEN: f.secretId, OTHER: other });
    // LR-64: a key goes in one header per request, so each spelling is its own call.
    for (const [i, spelling] of [
      '{{ secrets.TEST_TOKEN }}',
      '{{secrets.TEST_TOKEN   }}',
      '{{\tsecrets.TEST_TOKEN}}',
    ].entries()) {
      expectStatus(
        await f.proxy({
          url: at(`/echo?o={{secrets.OTHER}}&n=${String(i)}`),
          headers: [['x-a', spelling]],
        }),
        200,
      );
      const seen = (await s.muRequests()).at(-1);
      expect(seen?.query).toEqual({ o: 'other-value-91f0', n: String(i) });
      expect(seen?.headers['x-a'], spelling).toBe(TEST_SECRET);
    }
  });

  it('TC-PX-021 the request body limit is 256 KB', async () => {
    const f = await proxyFixture(s, 'px21');
    const max = 256 * 1024;
    expectStatus(await f.proxy({ method: 'POST', url: at('/echo'), body: 'a'.repeat(max) }), 200);
    expect(
      problemCode(await f.proxy({ method: 'POST', url: at('/echo'), body: 'a'.repeat(max + 1) })),
    ).toEqual([413, 'PROXY_REQUEST_TOO_LARGE']);
  });

  it('TC-PX-022 response limit and timeout through the api', async () => {
    const f = await proxyFixture(s, 'px22');
    expect(
      problemCode(await f.proxy({ url: at(`/big?bytes=${String(2 * 1024 * 1024 + 1)}`) })),
    ).toEqual([502, 'PROXY_RESPONSE_TOO_LARGE']);
    expect(problemCode(await f.proxy({ url: at('/slow?ms=3000') }))).toEqual([
      504,
      'PROXY_TIMEOUT',
    ]);
  });

  it('TC-PX-023 a redirect is returned to the pane, not followed', async () => {
    const f = await proxyFixture(s, 'px23');
    const res = proxied(
      await f.proxy({ url: at(`/redirect?to=${encodeURIComponent(`https://${OTHER}/`)}`) }),
    );
    expect(res.status).toBe(302);
    expect(res.headers).toContainEqual(['location', `https://${OTHER}/`]);
    expect((await s.muRequests()).map((r) => r.host)).toEqual([MU]);
  });

  it('TC-PX-024 text and binary encodings; only allowlisted response headers', async () => {
    const f = await proxyFixture(s, 'px24');
    expect(proxied(await f.proxy({ url: at('/json') })).bodyEncoding).toBe('text');
    const bin = proxied(await f.proxy({ url: at('/binary?bytes=4') }));
    expect([bin.bodyEncoding, bin.body]).toEqual([
      'base64',
      Buffer.from([0, 1, 2, 3]).toString('base64'),
    ]);
    const set = 'set-cookie:a,server:x,x-powered-by:y,x-ratelimit-remaining:5,link:<a>,etag:"e"';
    const res = proxied(await f.proxy({ url: at(`/headers?set=${encodeURIComponent(set)}`) }));
    expect(res.headers.map(([k]) => k).sort()).toEqual([
      'content-type',
      'etag',
      'link',
      'x-ratelimit-remaining',
    ]);
  });

  it('TC-PX-031 cache hit and TTL', async () => {
    const f = await proxyFixture(s, 'px31');
    const call = () => f.proxy({ url: at('/count'), headers: [['x-count-key', 'px31']], cache: 2 });
    const counts: [number, boolean][] = [];
    for (let i = 0; i < 3; i += 1) {
      const r = proxied(await call());
      counts.push([json<{ count: number }>(r.body).count, r.fromCache]);
    }
    expect(counts).toEqual([
      [1, false],
      [1, true],
      [1, true],
    ]);
    await new Promise((r) => setTimeout(r, 2100));
    expect(json<{ count: number }>(proxied(await call()).body).count).toBe(2);
    expect(await s.muRequests()).toHaveLength(2);
  });

  it('TC-PX-035 cache rules: GET only, 0–3600, 200s only', async () => {
    const f = await proxyFixture(s, 'px35');
    for (const request of [
      { method: 'POST', url: at('/echo'), body: 'x', cache: 10 },
      { url: at('/json'), cache: 3601 },
      { url: at('/json'), cache: -1 },
    ])
      expect(problemCode(await f.proxy(request))).toEqual([400, 'VALIDATION_FAILED']);
    for (let i = 0; i < 2; i += 1)
      expect(proxied(await f.proxy({ url: at('/status/500'), cache: 60 })).status).toBe(500);
    expect(await s.muRequests()).toHaveLength(2);
  });

  it('TC-PX-040 TC-PX-041 preview uses the draft manifest and the preview bindings', async () => {
    const f = await proxyFixture(s, 'px40', { bind: false, allowedHosts: [MU, PREVIEW] });
    const draft = fixtureManifest({
      secrets: { TEST_TOKEN: { label: 'T', hosts: [MU, PREVIEW], required: true } },
      network: [MU, PREVIEW],
    });
    expectStatus(
      await f.a.call('PUT', `/v1/panes/${f.paneId}/draft`, {
        html: '',
        css: '',
        js: '',
        manifest: draft,
      }),
      200,
    );
    expectStatus(
      await f.a.call('PUT', `/v1/panes/${f.paneId}/preview-bindings`, {
        slots: { TEST_TOKEN: f.secretId },
      }),
      200,
    );
    const preview = { type: 'preview', paneId: f.paneId };
    expect(
      proxied(await f.proxy({ url: at('/echo', PREVIEW), headers: auth }, preview)).status,
    ).toBe(200);
    expect((await s.muRequests())[0]?.headers['authorization']).toBe(`Bearer ${TEST_SECRET}`);
    // The instance still follows the saved version, with no binding.
    expect(problemCode(await f.proxy({ url: at('/echo', PREVIEW) }))).toEqual([
      403,
      'PROXY_HOST_NOT_ALLOWED',
    ]);
    expect(problemCode(await f.proxy({ url: at('/echo'), headers: auth }))).toEqual([
      409,
      'PROXY_SECRET_NOT_BOUND',
    ]);

    expectStatus(
      await f.a.call('PUT', `/v1/panes/${f.paneId}/draft`, {
        html: '',
        css: '',
        js: '',
        manifest: '{not json',
      }),
      200,
    );
    expect(problemCode(await f.proxy({ url: at('/json') }, preview))).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });

  it('TC-PX-045 usage counters and a debounced last_used_at', async () => {
    const f = await proxyFixture(s, 'px45');
    const start = s.t.clock.now();
    const call = (cache: number) => f.proxy({ url: at('/json'), headers: auth, cache });
    await call(30);
    await call(30); // cache hit
    await call(0);
    const lastUsed = async () =>
      (
        await s.t.database.pool.query<{ last_used_at: Date }>(
          'select last_used_at from secrets where id = $1',
          [f.secretId],
        )
      ).rows[0]?.last_used_at.getTime();
    expect(await lastUsed()).toBe(start.getTime());
    s.t.clock.advance(61_000);
    await call(0);
    expect(await lastUsed()).toBe(start.getTime() + 61_000);
    // Three calls left Dotpane; the cache hit counts only as a hit (FR-12.7).
    expect(await s.t.redis.get(usageKey(f.a.userId, start))).toBe('3');
    expect(await s.t.redis.get(usageHitsKey(f.a.userId, start))).toBe('1');
    const logged = await s.t.database.pool.query<{ cache_hit: boolean }>(
      'select cache_hit from proxy_logs where user_id = $1 order by id',
      [f.a.userId],
    );
    expect(logged.rows.map((r) => r.cache_hit)).toEqual([false, true, false, false]);
  });

  it('TC-PX-046 TC-CR-018 egress down is 502 EGRESS_UNAVAILABLE; KMS down is 503 KMS_UNAVAILABLE', async () => {
    const f = await proxyFixture(s, 'px46');
    if (keys === undefined) throw new Error('setup');
    s.t.dekCache.delete(f.a.userId);
    keys.down = true;
    try {
      const kms = await f.proxy({ url: at('/json'), headers: auth });
      expect(problemCode(kms)).toEqual([503, 'KMS_UNAVAILABLE']);
      expect(kms.body).not.toMatch(/stack|Error:|at /);
    } finally {
      keys.down = false;
    }
    expect(s.egressCalls()).toBe(0);

    const down = await createProxyStack({ env: { EGRESS_URL: 'http://127.0.0.1:1' } });
    try {
      const g = await proxyFixture(down, 'px46b');
      const res = await g.proxy({ url: at('/json') });
      expect(problemCode(res)).toEqual([502, 'EGRESS_UNAVAILABLE']);
      expect(res.body).not.toContain('127.0.0.1');
    } finally {
      await down.close();
    }
  });

  it('TC-PX-047 egress errors pass through; a rejected signature is EGRESS_UNAVAILABLE', async () => {
    const f = await proxyFixture(s, 'px47', {
      manifest: fixtureManifest({ network: [MU, PRIVATE, DOWN, NX] }),
    });
    expect(problemCode(await f.proxy({ url: at('/', PRIVATE) }))).toEqual([
      403,
      'PROXY_BLOCKED_ADDRESS',
    ]);
    expect(problemCode(await f.proxy({ url: at('/', DOWN) }))).toEqual([
      502,
      'PROXY_UPSTREAM_ERROR',
    ]);
    expect(problemCode(await f.proxy({ url: at('/', NX) }))).toEqual([502, 'PROXY_DNS_FAILED']);
    expect(problemCode(await f.proxy({ url: at('/slow?ms=3000') }))).toEqual([
      504,
      'PROXY_TIMEOUT',
    ]);

    // This api signs with a different secret than its egress accepts.
    const wrong = await createProxyStack({ env: { EGRESS_SHARED_SECRET: 'ab'.repeat(32) } });
    try {
      const g = await proxyFixture(wrong, 'px47b');
      expect(problemCode(await g.proxy({ url: at('/json') }))).toEqual([502, 'EGRESS_UNAVAILABLE']);
      expect(wrong.egressLogs.text()).toContain('sig_invalid');
    } finally {
      await wrong.close();
    }
  });

  it('TC-PX-049 an instance follows the latest version', async () => {
    const f = await proxyFixture(s, 'px49', { manifest: fixtureManifest({ network: [MU] }) });
    expect(problemCode(await f.proxy({ url: at('/json', OTHER) }))).toEqual([
      403,
      'PROXY_HOST_NOT_ALLOWED',
    ]);
    await f.a.saveVersion(f.paneId, fixtureManifest({ network: [MU, OTHER] }));
    expect(proxied(await f.proxy({ url: at('/json', OTHER) })).status).toBe(200);
  });

  it('TC-PX-050 the request id reaches egress', async () => {
    const f = await proxyFixture(s, 'px50');
    expectStatus(await f.proxy({ url: at('/json') }, undefined, { 'x-request-id': 'rid-px' }), 200);
    const lines = s.egressLogs.entries().filter((l) => l['requestId'] === 'rid-px');
    expect(lines.map((l) => l['msg'])).toEqual(['egress fetch']);
  });

  it('TC-CR-010 the DEK is unwrapped once across 50 proxy calls', async () => {
    const f = await proxyFixture(s, 'cr10');
    if (keys === undefined) throw new Error('setup');
    s.t.dekCache.delete(f.a.userId);
    const before = keys.calls.unwrap;
    for (let i = 0; i < 50; i += 1)
      expectStatus(await f.proxy({ url: at('/json'), headers: auth }), 200);
    expect(keys.calls.unwrap - before).toBe(1);
  });

  it('TC-SC-008 (proxy half) bindingCount and lastUsedAt after a real proxy call', async () => {
    const f = await proxyFixture(s, 'sc8');
    const second = expectStatus<{ id: string }>(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/instances`, { paneId: f.paneId }),
      201,
    );
    await f.bind(second.id, { TEST_TOKEN: f.secretId });
    expectStatus(await f.proxy({ url: at('/json'), headers: auth }), 200);
    const list = expectStatus<{ id: string; bindingCount: number; lastUsedAt: string | null }[]>(
      await f.a.call('GET', '/v1/secrets'),
      200,
    );
    expect(list.find((x) => x.id === f.secretId)).toMatchObject({
      bindingCount: 2,
      lastUsedAt: s.t.clock.now().toISOString(),
    });
  });
});
