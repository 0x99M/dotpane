// TEST-PLAN §3.2 (integration cases): DNS failures, limits, headers, status pass-through, request
// ids. In-process egress against an in-process HTTPS mock-upstream (no containers).
import { EGRESS, EgressErrorSchema, EgressResponseSchema } from '@dotpane/shared';
import type { LightMyRequestResponse } from 'fastify';
import type { Socket } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestEgress,
  generateTestPki,
  MAX_RESPONSE,
  startUpstream,
  type TestEgress,
  type Upstream,
  UPSTREAM,
} from '../testing/harness.ts';
import { ACCEPT_ENCODING, DNS_TIMEOUT_MS, USER_AGENT } from './fetch.ts';

const SLOW_DNS = 'slow-dns.mock.dotpane.com';
const NO_DNS = 'nxdomain.mock.dotpane.com';

let upstream: Upstream;
let e: TestEgress;
const sockets: Socket[] = [];

beforeAll(async () => {
  const pki = await generateTestPki();
  upstream = await startUpstream(pki);
  upstream.app.server.on('secureConnection', (s: Socket) => sockets.push(s));
  e = await createTestEgress({
    pki,
    upstreams: { [UPSTREAM]: { address: '127.0.0.1', port: upstream.port } },
    resolve: (host) =>
      host === SLOW_DNS
        ? new Promise((resolve) => {
            setTimeout(() => {
              resolve([{ address: '1.1.1.1', family: 4 }]);
            }, 3000);
          })
        : Promise.reject(Object.assign(new Error('nxdomain'), { code: 'ENOTFOUND' })),
  });
  // Compressing 1 GiB of zeros takes a few seconds per algorithm; do it once, up front.
  for (const alg of ['gzip', 'br', 'deflate'])
    await upstream.app.inject({ url: `/gzip-bomb?alg=${alg}`, headers: { host: UPSTREAM } });
}, 120_000);
afterAll(async () => {
  await e.close();
  await upstream.close();
});
beforeEach(async () => {
  await upstream.reset();
  e.logs.clear();
});

const ok = (res: LightMyRequestResponse) => {
  expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
  return EgressResponseSchema.parse(res.json());
};
const code = (res: LightMyRequestResponse) => EgressErrorSchema.parse(res.json()).code;
const text = (b64: string) => Buffer.from(b64, 'base64').toString('utf8');
const at = (path: string) => `https://${UPSTREAM}${path}`;

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const result = await fn();
  return [result, performance.now() - start];
}

describe('egress fetching', () => {
  it('TC-EG-021 DNS that hangs fails at 2 s; NXDOMAIN fails at once', async () => {
    const [slow, ms] = await timed(() =>
      e.send({ url: `https://${SLOW_DNS}/`, allowedHosts: [SLOW_DNS] }),
    );
    expect(code(slow)).toBe('PROXY_DNS_FAILED');
    expect(ms).toBeGreaterThanOrEqual(DNS_TIMEOUT_MS - 200);
    expect(ms).toBeLessThanOrEqual(DNS_TIMEOUT_MS + 200);
    const missing = await e.send({ url: `https://${NO_DNS}/`, allowedHosts: [NO_DNS] });
    expect([missing.statusCode, code(missing)]).toEqual([502, 'PROXY_DNS_FAILED']);
  });

  it('TC-EG-023 the total timeout covers slow headers and a slow body; the socket is closed', async () => {
    for (const path of ['/slow?ms=5000', '/slow?ms=5000&drip=1']) {
      sockets.length = 0;
      const [res, ms] = await timed(() => e.send({ url: at(path), timeoutMs: 1000 }));
      expect([res.statusCode, code(res)], path).toEqual([504, 'PROXY_TIMEOUT']);
      expect(ms).toBeGreaterThanOrEqual(950);
      expect(ms).toBeLessThan(1500);
      await expect.poll(() => sockets.every((s) => s.destroyed), { timeout: 1000 }).toBe(true);
      expect(sockets).toHaveLength(1);
    }
  });

  it('TC-EG-024 the response limit is counted in bytes, not taken from Content-Length', async () => {
    const exact = ok(await e.send({ url: at(`/big?bytes=${String(MAX_RESPONSE)}`) }));
    expect(Buffer.from(exact.body, 'base64')).toHaveLength(MAX_RESPONSE);
    const over = await e.send({ url: at(`/big?bytes=${String(MAX_RESPONSE + 1)}`) });
    expect([over.statusCode, code(over)]).toEqual([502, 'PROXY_RESPONSE_TOO_LARGE']);
    // No Content-Length at all: only the counter can stop it.
    const chunked = await e.send({ url: at(`/big?bytes=${String(MAX_RESPONSE + 1)}&chunked=1`) });
    expect([chunked.statusCode, code(chunked)]).toEqual([502, 'PROXY_RESPONSE_TOO_LARGE']);
    // Declares 16 bytes, then sends max + 1. HTTP/1.1 framing ends the body at the declared length
    // (RFC 9112 §6.3), so egress reads 16 bytes and nothing past them (OQ-66).
    const lie = ok(await e.send({ url: at(`/big?bytes=${String(MAX_RESPONSE + 1)}&lie=1`) }));
    expect(Buffer.from(lie.body, 'base64')).toHaveLength(16);
  });

  it('TC-EG-025 decompression bombs stop at the limit after decompression', async () => {
    for (const alg of ['gzip', 'br', 'deflate']) {
      global.gc?.();
      const before = process.memoryUsage().rss;
      let peak = before;
      const sampler = setInterval(() => {
        peak = Math.max(peak, process.memoryUsage().rss);
      }, 5);
      try {
        const res = await e.send({ url: at(`/gzip-bomb?alg=${alg}`) });
        expect([res.statusCode, code(res)], alg).toEqual([502, 'PROXY_RESPONSE_TOO_LARGE']);
      } finally {
        clearInterval(sampler);
      }
      expect(peak - before, alg).toBeLessThan(50 * 1024 * 1024);
    }
    // A small compressed body is decoded, and the encoding headers no longer describe it.
    const small = ok(await e.send({ url: at('/gzip-bomb?alg=br&mb=1') }));
    expect(Buffer.from(small.body, 'base64')).toHaveLength(1024 * 1024);
    expect(small.headers.map(([k]) => k)).not.toContain('content-encoding');
  });

  it('TC-EG-026 the pane cannot choose Accept-Encoding', async () => {
    const echo = ok(await e.send({ url: at('/echo'), headers: [['accept-encoding', 'zstd']] }));
    const seen = JSON.parse(text(echo.body)) as { headers: Record<string, string> };
    expect(seen.headers['accept-encoding']).toBe(ACCEPT_ENCODING);
  });

  it('TC-EG-027 a default User-Agent unless the request sets one', async () => {
    const agentOf = async (headers: [string, string][]) => {
      const echo = ok(await e.send({ url: at('/echo'), headers }));
      return (JSON.parse(text(echo.body)) as { headers: Record<string, string> }).headers[
        'user-agent'
      ];
    };
    expect(await agentOf([])).toBe(USER_AGENT);
    expect(await agentOf([['User-Agent', 'x/1']])).toBe('x/1');
  });

  it('TC-EG-028 upstream statuses pass through unchanged', async () => {
    for (const status of [204, 304]) {
      const res = ok(await e.send({ url: at(`/status/${String(status)}`) }));
      expect([res.status, res.body]).toEqual([status, '']);
    }
    for (const status of [404, 500, 503]) {
      const res = ok(await e.send({ url: at(`/status/${String(status)}`) }));
      expect(res.status).toBe(status);
      expect(JSON.parse(text(res.body))).toEqual({ status });
    }
    const head = ok(await e.send({ method: 'HEAD', url: at('/json') }));
    expect([head.status, head.body]).toEqual([200, '']);
  });

  it('TC-EG-030 every log line for a request carries its x-request-id', async () => {
    const headers = { [EGRESS.headers.requestId]: 'rid-123' };
    expect((await e.send({}, { headers })).statusCode).toBe(200);
    expect(
      (await e.send({ url: at('/slow?ms=2000'), timeoutMs: 200 }, { headers })).statusCode,
    ).toBe(504);
    expect(
      (await e.send({}, { headers: { ...headers, [EGRESS.headers.nonce]: 'bad' } })).statusCode,
    ).toBe(401);
    const lines = e.logs.entries();
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) expect(line['requestId']).toBe('rid-123');
    // An unusable id is replaced rather than logged.
    e.logs.clear();
    await e.send({}, { headers: { [EGRESS.headers.requestId]: 'bad id\nwith newline' } });
    expect(e.logs.entries()[0]?.['requestId']).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('forwards request bodies and repeated headers; drops hop-by-hop headers', async () => {
    const echo = ok(
      await e.send({
        method: 'POST',
        url: at('/echo'),
        headers: [
          ['x-multi', 'a'],
          ['x-multi', 'b'],
          ['connection', 'close, x-multi'],
          ['proxy-authorization', 'nope'],
          ['host', 'evil.example.com'],
        ],
        body: Buffer.from('hello').toString('base64'),
      }),
    );
    const seen = JSON.parse(text(echo.body)) as { headers: Record<string, string>; body: string };
    expect(seen.body).toBe('hello');
    expect(seen.headers['x-multi']).toBe('a, b');
    expect(seen.headers['host']).toBe(UPSTREAM);
    expect(seen.headers['proxy-authorization']).toBeUndefined();
  });

  it('refuses unusable headers and bodies on GET', async () => {
    for (const body of [
      { headers: [['bad name', 'x']] as [string, string][] },
      { headers: [['x-ok', 'line\r\nbreak']] as [string, string][] },
      { headers: [['x-ok', 'ünïcödé ✓']] as [string, string][] },
      { body: Buffer.from('x').toString('base64') },
    ]) {
      const res = await e.send(body);
      expect([res.statusCode, code(res)]).toEqual([400, 'VALIDATION_FAILED']);
    }
    expect(await upstream.requests()).toHaveLength(0);
  });

  it('passes unknown encodings through untouched and keeps unknown status texts empty', async () => {
    const raw = ok(await e.send({ url: at('/headers?set=content-encoding:zstd') }));
    expect(raw.headers).toContainEqual(['content-encoding', 'zstd']);
    expect(JSON.parse(text(raw.body))).toEqual({ ok: true });
    const odd = ok(await e.send({ url: at('/status/599') }));
    expect([odd.status, odd.statusText]).toEqual([599, '']);
  });

  it('an upstream that is down is PROXY_UPSTREAM_ERROR', async () => {
    const down = await createTestEgress({
      upstreams: { [UPSTREAM]: { address: '127.0.0.1', port: 1 } },
    });
    try {
      const res = await down.send({});
      expect([res.statusCode, code(res)]).toEqual([502, 'PROXY_UPSTREAM_ERROR']);
      expect(down.logs.entries().find((l) => l['msg'] === 'egress fetch failed')).toMatchObject({
        reason: 'econnrefused',
      });
    } finally {
      await down.close();
    }
  });
});
