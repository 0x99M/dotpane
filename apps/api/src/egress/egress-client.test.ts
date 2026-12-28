import { verifyEgressSignature } from '@dotpane/crypto';
import { EGRESS, EGRESS_ERROR_STATUS, type EgressRequest } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { AppError } from '../http/problem.ts';
import { createLogger } from '../logging/logger.ts';
import { LogCapture } from '../testing/log-capture.ts';
import { EGRESS_GRACE_MS, EgressClient } from './egress-client.ts';

const SECRET = Buffer.alloc(32, 3);
const NOW = new Date('2026-11-07T10:00:00.000Z');
const request: EgressRequest = {
  requestId: 'rid-1',
  method: 'GET',
  url: `https://api.example.com/x?token=${TEST_SECRET}`,
  headers: [['authorization', `Bearer ${TEST_SECRET}`]],
  body: null,
  allowedHosts: ['api.example.com'],
  timeoutMs: 1000,
  maxResponseBytes: 1024,
};
const okBody = {
  status: 200,
  statusText: 'OK',
  headers: [['content-type', 'text/plain']],
  body: Buffer.from('hi').toString('base64'),
  durationMs: 5,
  resolvedAddress: '93.184.216.34',
};

interface Call {
  url: string;
  init: RequestInit;
}

function client(respond: (call: Call) => Promise<Response> | Response) {
  const logs = new LogCapture();
  const calls: Call[] = [];
  const c = new EgressClient({
    url: 'http://egress.test',
    secret: SECRET,
    clock: { now: () => NOW },
    logger: createLogger('trace', logs),
    fetch: (url, init) => {
      const call = { url: url instanceof Request ? url.url : url.toString(), init: init ?? {} };
      calls.push(call);
      return Promise.resolve(respond(call));
    },
  });
  return { c, logs, calls };
}

async function errorOf(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected an AppError');
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('EgressClient', () => {
  it('signs the exact body with a fresh timestamp and nonce', async () => {
    const { c, calls } = client(() => json(200, okBody));
    expect(await c.fetch(request)).toEqual(okBody);
    await c.fetch(request);
    const [first, second] = calls;
    if (first === undefined || second === undefined) throw new Error('setup');
    expect(first.url).toBe('http://egress.test/v1/fetch');
    const h = first.init.headers as Record<string, string>;
    const body = Buffer.from(first.init.body as Uint8Array);
    expect(JSON.parse(body.toString())).toEqual(request);
    expect(h[EGRESS.headers.timestamp]).toBe(String(NOW.getTime()));
    expect(h[EGRESS.headers.nonce]).toMatch(/^[0-9a-f]{32}$/);
    expect(h[EGRESS.headers.requestId]).toBe('rid-1');
    expect(
      verifyEgressSignature({
        secrets: [SECRET],
        timestamp: String(h[EGRESS.headers.timestamp]),
        nonce: String(h[EGRESS.headers.nonce]),
        body,
        signature: String(h[EGRESS.headers.signature]),
      }),
    ).toBe(true);
    expect((second.init.headers as Record<string, string>)[EGRESS.headers.nonce]).not.toBe(
      h[EGRESS.headers.nonce],
    );
    expect(first.init.redirect).toBe('manual');
    expect(first.init.signal?.aborted).toBe(false);
    expect(EGRESS_GRACE_MS).toBeGreaterThan(0);
  });

  it('maps every egress error code with the shared status table', async () => {
    for (const [code, status] of Object.entries(EGRESS_ERROR_STATUS)) {
      const { c } = client(() => json(status, { code, message: 'm' }));
      const e = await errorOf(c.fetch(request));
      expect([e.status, e.code]).toEqual([status, code]);
    }
  });

  it('anything else is EGRESS_UNAVAILABLE, logged without the request', async () => {
    const big = Buffer.alloc(Math.ceil(1024 / 3) * 4 + 256 * 1024 + 1, 0x61);
    const broken = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        controller.error(new Error('reset'));
      },
    });
    const responses: (() => Response | Promise<Response>)[] = [
      () => Promise.reject(new TypeError('fetch failed')),
      () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a non-Error rejection
      () => Promise.reject('not an error'),
      () => new Response(null, { status: 401 }),
      () => json(200, { ...okBody, resolvedAddress: 'not-an-ip' }),
      () => new Response('not json', { status: 200 }),
      () => json(500, { code: 'INTERNAL', message: 'x' }),
      () => json(502, { code: 'NOT_A_CODE', message: 'x' }),
      () => new Response('<html>bad gateway</html>', { status: 502 }),
      () => new Response(null, { status: 204 }),
      () => new Response(big, { status: 200 }),
      () => new Response(broken, { status: 200 }),
    ];
    for (const respond of responses) {
      const { c, logs } = client(respond);
      const e = await errorOf(c.fetch(request));
      expect([e.status, e.code]).toEqual([502, 'EGRESS_UNAVAILABLE']);
      expect(logs.lines.length).toBeGreaterThan(0);
      expect(logs.text()).not.toContain(TEST_SECRET);
      expect(logs.text()).not.toContain('api.example.com');
      for (const line of logs.entries()) expect(line['requestId']).toBe('rid-1');
    }
  });

  it('refuses an oversized request without calling egress', async () => {
    const { c, calls } = client(() => json(200, okBody));
    const body = Buffer.alloc(EGRESS.maxRequestBytes).toString('base64');
    const e = await errorOf(c.fetch({ ...request, method: 'POST', body }));
    expect([e.status, e.code]).toEqual([413, 'PROXY_REQUEST_TOO_LARGE']);
    expect(calls).toHaveLength(0);
  });
});
