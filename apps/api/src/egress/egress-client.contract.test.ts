// TC-RT-002 (SEC-14): the api's EgressClient against a real, listening egress. Both sides use the
// shared EgressRequest/EgressResponse schemas; every egress error maps onto an api error code.
import { sha256Hex } from '@dotpane/crypto';
import { buildEgress, createLogger as createEgressLogger, type EgressApp } from '@dotpane/egress';
import { createMockUpstream, generateTestPki } from '@dotpane/mock-upstream';
import { type EgressRequest, ErrorCodeSchema } from '@dotpane/shared';
import type { FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { systemClock } from '../clock.ts';
import { AppError } from '../http/problem.ts';
import { createLogger } from '../logging/logger.ts';
import { LogCapture } from '../testing/log-capture.ts';
import { EgressClient } from './egress-client.ts';

const UPSTREAM = 'upstream.mock.dotpane.com';
const SECRET = Buffer.from(sha256Hex('dotpane-api-test:egress-contract'), 'hex');

let upstream: FastifyInstance;
let egress: EgressApp;
let egressUrl: string;

beforeAll(async () => {
  const pki = await generateTestPki();
  upstream = createMockUpstream({ tls: { key: pki.keyPem, cert: pki.certPem } });
  await upstream.listen({ port: 0, host: '127.0.0.1' });
  const { port } = upstream.server.address() as AddressInfo;
  egress = await buildEgress({
    config: {
      nodeEnv: 'test',
      port: 0,
      logLevel: 'silent',
      secrets: [SECRET],
      testUpstreams: new Map([[UPSTREAM, { address: '127.0.0.1', port }]]),
      testCaPem: pki.caCertPem,
    },
    logger: createEgressLogger('silent'),
    resolve: () => Promise.reject(Object.assign(new Error('no dns'), { code: 'ENOTFOUND' })),
  });
  await egress.listen({ port: 0, host: '127.0.0.1' });
  egressUrl = `http://127.0.0.1:${String((egress.server.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  await egress.close();
  await upstream.close();
});

const client = (secret = SECRET) =>
  new EgressClient({
    url: egressUrl,
    secret,
    clock: systemClock,
    logger: createLogger('silent', new LogCapture()),
  });
const request = (overrides: Partial<EgressRequest> = {}): EgressRequest => ({
  requestId: 'rid-contract',
  method: 'GET',
  url: `https://${UPSTREAM}/json`,
  headers: [['accept', 'application/json']],
  body: null,
  allowedHosts: [UPSTREAM],
  timeoutMs: 5000,
  maxResponseBytes: 2 * 1024 * 1024,
  ...overrides,
});

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return [e.status, ErrorCodeSchema.parse(e.code)];
    throw e;
  }
  throw new Error('expected an AppError');
}

describe('api ↔ egress contract', () => {
  it('TC-RT-002 signed requests are accepted and the responses parse; errors map to ErrorCode', async () => {
    const res = await client().fetch(request());
    expect(res.status).toBe(200);
    expect(JSON.parse(Buffer.from(res.body, 'base64').toString())).toMatchObject({ ok: true });
    expect(res.resolvedAddress).toBe('127.0.0.1');

    const posted = await client().fetch(
      request({
        method: 'POST',
        url: `https://${UPSTREAM}/echo`,
        body: Buffer.from('{"a":1}').toString('base64'),
      }),
    );
    expect(JSON.parse(Buffer.from(posted.body, 'base64').toString())).toMatchObject({
      method: 'POST',
      body: '{"a":1}',
    });

    expect(await codeOf(client().fetch(request({ url: `http://${UPSTREAM}/` })))).toEqual([
      400,
      'PROXY_URL_INVALID',
    ]);
    expect(
      await codeOf(client().fetch(request({ allowedHosts: ['other.mock.dotpane.com'] }))),
    ).toEqual([403, 'PROXY_HOST_NOT_ALLOWED']);
    expect(
      await codeOf(
        client().fetch(
          request({ url: 'https://nx.mock.dotpane.com/', allowedHosts: ['nx.mock.dotpane.com'] }),
        ),
      ),
    ).toEqual([502, 'PROXY_DNS_FAILED']);
    expect(
      await codeOf(
        client().fetch(request({ url: `https://${UPSTREAM}/slow?ms=3000`, timeoutMs: 200 })),
      ),
    ).toEqual([504, 'PROXY_TIMEOUT']);
    expect(
      await codeOf(
        client().fetch(
          request({ url: `https://${UPSTREAM}/big?bytes=2000`, maxResponseBytes: 1000 }),
        ),
      ),
    ).toEqual([502, 'PROXY_RESPONSE_TOO_LARGE']);
    // A wrong shared secret is an operator problem, reported as egress being unavailable.
    expect(await codeOf(client(Buffer.alloc(32, 1)).fetch(request()))).toEqual([
      502,
      'EGRESS_UNAVAILABLE',
    ]);
  });
});
