// TEST-PLAN §3.2 (SEC-01, SEC-02, SEC-05, SEC-14): egress accepts only fresh, correctly signed,
// non-replayed requests, and connects only to vetted public addresses.
import { generateDataKey, randomNonceHex } from '@dotpane/crypto';
import { createMockUpstream } from '@dotpane/mock-upstream';
import { classifyIp } from '@dotpane/net-guard';
import { EGRESS, EgressErrorSchema, EgressResponseSchema } from '@dotpane/shared';
import type { LightMyRequestResponse } from 'fastify';
import type { Socket } from 'node:net';
import { Readable } from 'node:stream';
import tls from 'node:tls';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TEST_SECRET } from '../../../tooling/vitest/constants.ts';
import type { ResolvedAddress } from './fetch/fetch.ts';
import {
  createTestEgress,
  fetchBody,
  generateTestPki,
  OTHER,
  PREVIOUS,
  SECRET,
  startUpstream,
  type TestEgress,
  type Upstream,
  UPSTREAM,
} from './testing/harness.ts';
import type * as VerifyModule from './verify/verify.ts';
import { verifyRequest } from './verify/verify.ts';

vi.mock('./verify/verify.ts', async (importOriginal) => {
  const m = await importOriginal<typeof VerifyModule>();
  return { ...m, verifyRequest: vi.fn(m.verifyRequest) };
});

const H = EGRESS.headers;
const PRIVATE_HOST = 'private.mock.dotpane.com';

let pki: Awaited<ReturnType<typeof generateTestPki>>;
let upstream: Upstream;
let e: TestEgress;
const dns = new Map<string, ResolvedAddress[]>();
const resolve = vi.fn((host: string) => {
  const answer = dns.get(host);
  return answer === undefined
    ? Promise.reject(Object.assign(new Error('nxdomain'), { code: 'ENOTFOUND' }))
    : Promise.resolve(answer);
});
const v4 = (address: string): ResolvedAddress => ({ address, family: 4 });
const v6 = (address: string): ResolvedAddress => ({ address, family: 6 });

beforeAll(async () => {
  pki = await generateTestPki();
  upstream = await startUpstream(pki);
  e = await createTestEgress({
    pki,
    resolve,
    upstreams: {
      [UPSTREAM]: { address: '127.0.0.1', port: upstream.port },
      [OTHER]: { address: '127.0.0.1', port: upstream.port },
    },
  });
});
afterAll(async () => {
  await e.close();
  await upstream.close();
});
beforeEach(async () => {
  await upstream.reset();
  e.logs.clear();
  resolve.mockClear();
  vi.mocked(verifyRequest).mockClear();
  dns.clear();
});

const rejections = () =>
  e.logs
    .entries()
    .filter((l) => l['msg'] === 'egress request rejected')
    .map((l) => l['reason']);
const problemOf = (res: LightMyRequestResponse) => EgressErrorSchema.parse(res.json());

function expect401(res: LightMyRequestResponse) {
  expect(res.statusCode).toBe(401);
  expect(res.body).toBe('');
}

describe('request verification (SEC-14)', () => {
  it('TC-EG-001 a valid signed request is fetched', async () => {
    const res = await e.send({});
    expect(res.statusCode).toBe(200);
    const body = EgressResponseSchema.parse(res.json());
    expect(body.status).toBe(200);
    expect(JSON.parse(Buffer.from(body.body, 'base64').toString('utf8'))).toMatchObject({
      ok: true,
    });
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
    expect(body.resolvedAddress).toBe('127.0.0.1');
    expect(await upstream.requests()).toHaveLength(1);
  });

  it('TC-EG-002 a request signed with the wrong secret is 401 with no detail', async () => {
    expect401(await e.send({}, { secret: generateDataKey() }));
    expect(rejections()).toEqual(['sig_invalid']);
    expect(await upstream.requests()).toHaveLength(0);
  });

  it('TC-EG-003 a body altered after signing is 401', async () => {
    const s = e.signed({ requestId: 'req-aaaa' });
    const payload = Buffer.from(s.payload.toString('utf8').replace('req-aaaa', 'req-aaab'));
    expect401(await e.send({}, { headers: s.headers, payload }));
    expect(rejections()).toEqual(['sig_invalid']);
  });

  it('TC-EG-004 a timestamp altered by 1 ms is 401', async () => {
    const ts = e.clock.now();
    expect401(await e.send({}, { ts, headers: { [H.timestamp]: String(ts + 1) } }));
    expect(rejections()).toEqual(['sig_invalid']);
  });

  it('TC-EG-005 an altered nonce is 401', async () => {
    expect401(await e.send({}, { headers: { [H.nonce]: randomNonceHex() } }));
    expect(rejections()).toEqual(['sig_invalid']);
  });

  it('TC-EG-006 timestamps within ±29 s pass; ±31 s are stale', async () => {
    const now = e.clock.now();
    for (const skew of [29_000, -29_000])
      expect((await e.send({}, { ts: now + skew })).statusCode).toBe(200);
    for (const skew of [31_000, -31_000]) expect401(await e.send({}, { ts: now + skew }));
    expect(rejections()).toEqual(['ts_stale', 'ts_stale']);
  });

  it('TC-EG-007 a replayed request is 401', async () => {
    const s = e.signed({});
    const send = () =>
      e.app.inject({ method: 'POST', url: '/v1/fetch', headers: s.headers, payload: s.payload });
    expect((await send()).statusCode).toBe(200);
    expect401(await send());
    expect(rejections()).toEqual(['nonce_replay']);
    expect(await upstream.requests()).toHaveLength(1);
  });

  it('TC-EG-008 the previous secret is accepted during a rotation, and not after', async () => {
    const rotating = await createTestEgress({
      pki,
      secrets: [SECRET, PREVIOUS],
      upstreams: { [UPSTREAM]: { address: '127.0.0.1', port: upstream.port } },
    });
    const rotated = await createTestEgress({
      pki,
      secrets: [SECRET],
      upstreams: { [UPSTREAM]: { address: '127.0.0.1', port: upstream.port } },
    });
    try {
      expect((await rotating.send({}, { secret: PREVIOUS })).statusCode).toBe(200);
      expect((await rotating.send({}, { secret: SECRET })).statusCode).toBe(200);
      expect401(await rotated.send({}, { secret: PREVIOUS }));
    } finally {
      await rotating.close();
      await rotated.close();
    }
  });

  it('TC-EG-009 missing or malformed headers are 401 without an error log', async () => {
    const cases: Record<string, string | undefined>[] = [
      { [H.timestamp]: undefined },
      { [H.nonce]: undefined },
      { [H.signature]: undefined },
      { [H.nonce]: 'abc123' },
      { [H.nonce]: `${'a'.repeat(31)}g` },
      { [H.nonce]: 'A'.repeat(32) },
      { [H.signature]: 'z'.repeat(64) },
      { [H.signature]: 'ab'.repeat(16) },
      { [H.signature]: 'ab'.repeat(33) },
      { [H.timestamp]: 'now' },
      { [H.timestamp]: '-1' },
    ];
    for (const headers of cases) expect401(await e.send({}, { headers }));
    expect(rejections()).toEqual([
      ...Array<string>(3).fill('headers_missing'),
      ...Array<string>(8).fill('headers_malformed'),
    ]);
    expect(e.logs.entries().filter((l) => Number(l['level']) >= 50)).toEqual([]);
    expect(await upstream.requests()).toHaveLength(0);
  });

  it('TC-EG-010 oversized requests are 413 before the verifier runs', async () => {
    const big = Buffer.alloc(EGRESS.maxRequestBytes + 1, 0x61);
    const declared = await e.app.inject({
      method: 'POST',
      url: '/v1/fetch',
      headers: { 'content-type': 'application/json' },
      payload: big,
    });
    expect(declared.statusCode).toBe(413);
    expect(problemOf(declared).code).toBe('PROXY_REQUEST_TOO_LARGE');

    const half = EGRESS.maxRequestBytes / 2;
    const chunked = await e.app.inject({
      method: 'POST',
      url: '/v1/fetch',
      headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      payload: Readable.from([Buffer.alloc(half), Buffer.alloc(half), Buffer.alloc(1)]),
    });
    expect(chunked.statusCode).toBe(413);
    expect(vi.mocked(verifyRequest)).not.toHaveBeenCalled();
  });

  it('TC-EG-011 the first failing check decides the response', async () => {
    // Oversized and unsigned → 413.
    const oversized = await e.app.inject({
      method: 'POST',
      url: '/v1/fetch',
      payload: Buffer.alloc(EGRESS.maxRequestBytes + 1),
    });
    expect(oversized.statusCode).toBe(413);
    // Stale and badly signed → ts_stale.
    expect401(await e.send({}, { ts: e.clock.now() - 60_000, secret: generateDataKey() }));
    // Correctly signed but replayed and schema-invalid → 400 first time, then nonce_replay.
    const s = e.signed(Buffer.from('{"not":"a fetch"}'));
    const send = () =>
      e.app.inject({ method: 'POST', url: '/v1/fetch', headers: s.headers, payload: s.payload });
    expect((await send()).statusCode).toBe(400);
    expect401(await send());
    expect(rejections()).toEqual(['ts_stale', 'schema_invalid', 'nonce_replay']);
  });

  it('TC-EG-012 a signed but schema-invalid body is 400 VALIDATION_FAILED', async () => {
    const valid = fetchBody();
    const noUrl = Object.fromEntries(Object.entries(valid).filter(([k]) => k !== 'url'));
    for (const body of [
      noUrl,
      { ...valid, timeoutMs: 0 },
      { ...valid, method: 'TRACE' },
      { ...valid, extra: true },
      'not json',
    ]) {
      const res = await e.send(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
      expect(res.statusCode).toBe(400);
      expect(problemOf(res).code).toBe('VALIDATION_FAILED');
    }
    expect(await upstream.requests()).toHaveLength(0);
  });

  it('TC-EG-033 only /healthz and a signed POST /v1/fetch exist; refusals carry no detail', async () => {
    const health = await e.app.inject({ method: 'GET', url: '/healthz' });
    expect([health.statusCode, health.body]).toEqual([200, 'ok']);
    for (const [method, url] of [
      ['GET', '/'],
      ['POST', '/v1/other'],
      ['GET', '/v1/fetch'],
      ['GET', '/healthz/../v1/fetch'],
    ] as const) {
      const res = await e.app.inject({ method, url });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.body).toBe('');
    }
    expect401(await e.app.inject({ method: 'POST', url: '/v1/fetch', payload: '{}' }));
    for (const res of [
      await e.app.inject({ method: 'GET', url: '/%zz' }),
      await e.app.inject({
        method: 'POST',
        url: '/v1/fetch',
        headers: { 'content-length': '5' },
        payload: '0123456789',
      }),
    ]) {
      expect(res.statusCode).toBe(400);
      expect(res.body).toBe('');
    }
    expect(vi.mocked(verifyRequest)).toHaveBeenCalledTimes(1);
  });

  it('TC-EG-034 parallel duplicates: exactly one wins; distinct nonces all pass', async () => {
    const s = e.signed({});
    const twins = await Promise.all(
      [0, 1].map(() =>
        e.app.inject({ method: 'POST', url: '/v1/fetch', headers: s.headers, payload: s.payload }),
      ),
    );
    expect(twins.map((r) => r.statusCode).sort()).toEqual([200, 401]);
    // The case is about nonces, not upstream speed: under a loaded machine 100 parallel TLS
    // fetches to the mock upstream can pass the default 10 s and come back 504. Allow the
    // largest upstream timeout so only verification decides the status.
    const many = await Promise.all(
      Array.from({ length: 100 }, () => e.send({ timeoutMs: EGRESS.maxTimeoutMs })),
    );
    expect(many.map((r) => r.statusCode).filter((code) => code !== 200)).toEqual([]);
  });
});

describe('destination checks (SEC-01)', () => {
  it('TC-EG-015 egress re-checks the URL before any lookup or connection', async () => {
    const connect = vi.spyOn(tls, 'connect');
    try {
      for (const url of [
        `http://${UPSTREAM}/json`,
        'https://127.0.0.1/json',
        'https://[::1]/json',
        `https://user:pass@${UPSTREAM}/json`,
        `https://${UPSTREAM}:8443/json`,
        'https://localhost/json',
      ]) {
        const res = await e.send({ url });
        expect(res.statusCode, url).toBe(400);
        expect(problemOf(res).code).toBe('PROXY_URL_INVALID');
      }
      expect(resolve).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    } finally {
      connect.mockRestore();
    }
    expect(await upstream.requests()).toHaveLength(0);
  });

  it('TC-EG-016 egress re-checks the host against allowedHosts', async () => {
    const res = await e.send({ url: `https://${OTHER}/json`, allowedHosts: [UPSTREAM] });
    expect(res.statusCode).toBe(403);
    expect(problemOf(res).code).toBe('PROXY_HOST_NOT_ALLOWED');
    expect(await upstream.requests()).toHaveLength(0);
  });

  it('TC-EG-017 a private resolution is blocked with zero connection attempts', async () => {
    dns.set(PRIVATE_HOST, [v4('10.0.0.5')]);
    const connect = vi.spyOn(tls, 'connect');
    try {
      const res = await e.send({ url: `https://${PRIVATE_HOST}/`, allowedHosts: [PRIVATE_HOST] });
      expect(res.statusCode).toBe(403);
      expect(problemOf(res).code).toBe('PROXY_BLOCKED_ADDRESS');
      expect(connect).not.toHaveBeenCalled();
    } finally {
      connect.mockRestore();
    }
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('TC-EG-018 one private address among public ones blocks the request', async () => {
    for (const answer of [
      [v4('93.184.216.34'), v4('10.0.0.1')],
      [v6('2606:4700::1'), v6('::1')],
      [v4('93.184.216.34'), v6('::ffff:192.168.0.1')],
    ]) {
      dns.set(PRIVATE_HOST, answer);
      const res = await e.send({ url: `https://${PRIVATE_HOST}/`, allowedHosts: [PRIVATE_HOST] });
      expect(problemOf(res).code).toBe('PROXY_BLOCKED_ADDRESS');
    }
  });
});

describe('connection pinning (SEC-02)', () => {
  it('TC-EG-019 DNS rebinding: the socket goes to the vetted address, DNS is asked once', async () => {
    const host = 'rebind.wild.mock.dotpane.com';
    const good = await startUpstream(pki, '127.0.0.1');
    // Same port on the second loopback address, so only the address differs.
    const evilApp = createMockUpstream({ tls: { key: pki.keyPem, cert: pki.certPem } });
    await evilApp.listen({ port: good.port, host: '127.0.0.2' });
    const goodLocal: (string | undefined)[] = [];
    let evilConnections = 0;
    good.app.server.on('secureConnection', (s: Socket) => goodLocal.push(s.localAddress));
    evilApp.server.on('connection', () => (evilConnections += 1));

    let calls = 0;
    const rebinding = vi.fn((h: string) => {
      calls += 1;
      expect(h).toBe(host);
      return Promise.resolve([v4(calls === 1 ? '127.0.0.1' : '127.0.0.2')]);
    });
    const egress = await createTestEgress({
      pki,
      resolve: rebinding,
      classify: (ip) => (ip === '127.0.0.1' ? 'public' : classifyIp(ip)),
      upstreamPort: good.port,
    });
    try {
      const res = await egress.send({ url: `https://${host}/json`, allowedHosts: [host] });
      expect(res.statusCode).toBe(200);
      const body = EgressResponseSchema.parse(res.json());
      expect(body.status).toBe(200);
      expect(body.resolvedAddress).toBe('127.0.0.1');
      expect(goodLocal).toEqual(['127.0.0.1']);
      expect(await good.requests()).toHaveLength(1);
      expect(rebinding).toHaveBeenCalledTimes(1);
      expect(evilConnections).toBe(0);
    } finally {
      await egress.close();
      await good.close();
      await evilApp.close();
    }
  });

  it('TC-EG-020 TLS is verified on the pinned address; SNI and Host are the hostname', async () => {
    const WRONG = 'wrongname.mock.dotpane.com';
    const UNTRUSTED = 'untrusted.mock.dotpane.com';
    const pkiWrongName = await generateTestPki(['someone-else.mock.dotpane.com']);
    const pkiUntrusted = await generateTestPki([UNTRUSTED]);
    const wrong = await startUpstream(pkiWrongName);
    const untrusted = await startUpstream(pkiUntrusted);
    const sni: (string | false | null)[] = [];
    const onSecure = (s: tls.TLSSocket) => sni.push(s.servername);
    upstream.app.server.on('secureConnection', onSecure);
    const egress = await createTestEgress({
      caPem: `${pki.caCertPem}\n${pkiWrongName.caCertPem}`,
      upstreams: {
        [UPSTREAM]: { address: '127.0.0.1', port: upstream.port },
        [WRONG]: { address: '127.0.0.1', port: wrong.port },
        [UNTRUSTED]: { address: '127.0.0.1', port: untrusted.port },
      },
    });
    try {
      expect((await egress.send({})).statusCode).toBe(200);
      expect(sni).toEqual([UPSTREAM]);
      expect((await upstream.requests()).map((r) => r.host)).toEqual([UPSTREAM]);

      for (const host of [WRONG, UNTRUSTED]) {
        const res = await egress.send({ url: `https://${host}/json`, allowedHosts: [host] });
        expect(res.statusCode, host).toBe(502);
        expect(problemOf(res).code).toBe('PROXY_UPSTREAM_ERROR');
      }
      expect(await wrong.requests()).toHaveLength(0);
      expect(await untrusted.requests()).toHaveLength(0);
    } finally {
      upstream.app.server.off('secureConnection', onSecure);
      await egress.close();
      await wrong.close();
      await untrusted.close();
    }
  });

  it('TC-EG-022 redirects are returned, never followed', async () => {
    for (const to of ['https://10.0.0.1/', `https://${OTHER}/json`]) {
      await upstream.reset();
      const res = await e.send({
        url: `https://${UPSTREAM}/redirect?to=${encodeURIComponent(to)}`,
        allowedHosts: [UPSTREAM, OTHER],
      });
      const body = EgressResponseSchema.parse(res.json());
      expect(body.status).toBe(302);
      expect(body.headers).toContainEqual(['location', to]);
      const seen = await upstream.requests();
      expect(seen).toHaveLength(1);
      expect(seen[0]?.host).toBe(UPSTREAM);
    }
  });
});

describe('logging (SEC-05)', () => {
  it('TC-EG-029 request headers, query strings and bodies never reach the logs', async () => {
    const forms = (v: string) => [
      v,
      encodeURIComponent(v),
      Buffer.from(v).toString('base64'),
      Buffer.from(v).toString('base64url'),
    ];
    const headers: [string, string][] = [
      ['authorization', `Bearer ${TEST_SECRET}`],
      ['x-custom-probe', 'probe-value-91c4'],
    ];
    const query = `?token=${TEST_SECRET}&q=secretq`;
    dns.set(PRIVATE_HOST, [v4('10.1.2.3')]);
    const responses = [
      await e.send({ url: `https://${UPSTREAM}/leak${query}`, headers }),
      await e.send({
        method: 'POST',
        url: `https://${UPSTREAM}/echo${query}`,
        headers,
        body: Buffer.from(`{"token":"${TEST_SECRET}"}`).toString('base64'),
      }),
      await e.send({ url: `https://${UPSTREAM}/slow${query}&ms=3000`, headers, timeoutMs: 300 }),
      await e.send({
        url: `https://${PRIVATE_HOST}/${query}`,
        headers,
        allowedHosts: [PRIVATE_HOST],
      }),
      await e.send(
        { url: `https://${UPSTREAM}/x${query}`, headers },
        { secret: generateDataKey() },
      ),
      await e.send(
        Buffer.from(`{"url":"https://${UPSTREAM}/${query}","headers":"${TEST_SECRET}"}`),
      ),
    ];
    expect(responses.map((r) => r.statusCode)).toEqual([200, 200, 504, 403, 401, 400]);

    const text = e.logs.text();
    for (const needle of [
      ...forms(TEST_SECRET),
      'secretq',
      'Bearer',
      'authorization',
      'x-custom-probe',
      'probe-value-91c4',
      '/leak',
      '/echo',
    ])
      expect(text, needle).not.toContain(needle);

    const ok = e.logs.entries().find((l) => l['msg'] === 'egress fetch');
    expect(ok).toMatchObject({ host: UPSTREAM, status: 200, resolvedAddress: '127.0.0.1' });
    for (const field of ['requestId', 'durationMs', 'bytes']) expect(ok).toHaveProperty(field);
    const failures = e.logs.entries().filter((l) => l['msg'] === 'egress fetch failed');
    expect(failures.map((l) => [l['host'], l['code']])).toEqual([
      [UPSTREAM, 'PROXY_TIMEOUT'],
      [PRIVATE_HOST, 'PROXY_BLOCKED_ADDRESS'],
    ]);
  });
});
