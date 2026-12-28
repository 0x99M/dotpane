// In-process egress for tests (TEST-PLAN §3.2 P-EG): `buildEgress` with an injected resolver and
// clock, a pino capture stream, and an HTTPS mock-upstream that the test CA vouches for.
import { randomNonceHex, sha256Hex, signEgressRequest } from '@dotpane/crypto';
import {
  createMockUpstream,
  generateTestPki,
  type RecordedRequest,
  type TestPki,
} from '@dotpane/mock-upstream';
import { EGRESS, type EgressRequest } from '@dotpane/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';

import { buildEgress, type EgressApp } from '../app.ts';
import type { EgressConfig, TestUpstream } from '../config.ts';
import type { Resolver } from '../fetch/fetch.ts';
import { createLogger } from '../logger.ts';

export const testKey = (label: string) => sha256Hex(`dotpane-egress-test:${label}`);
export const SECRET = Buffer.from(testKey('current'), 'hex');
export const PREVIOUS = Buffer.from(testKey('previous'), 'hex');
export const UPSTREAM = 'upstream.mock.dotpane.com';
export const OTHER = 'other.mock.dotpane.com';
export const MAX_RESPONSE = 2 * 1024 * 1024;

export class LogCapture extends Writable {
  readonly lines: string[] = [];
  override _write(chunk: Buffer, _enc: BufferEncoding, done: () => void): void {
    this.lines.push(
      ...chunk
        .toString('utf8')
        .split('\n')
        .filter((l) => l !== ''),
    );
    done();
  }
  text(): string {
    return this.lines.join('\n');
  }
  entries(): Record<string, unknown>[] {
    return this.lines.map((l) => JSON.parse(l) as Record<string, unknown>);
  }
  clear(): void {
    this.lines.length = 0;
  }
}

export interface Upstream {
  app: FastifyInstance;
  port: number;
  requests(): Promise<RecordedRequest[]>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function startUpstream(pki: TestPki, host = '127.0.0.1'): Promise<Upstream> {
  const app = createMockUpstream({ tls: { key: pki.keyPem, cert: pki.certPem } });
  await app.listen({ port: 0, host });
  const { port } = app.server.address() as AddressInfo;
  const internal = (method: 'GET' | 'DELETE') =>
    app.inject({ method, url: '/__requests', headers: { host: UPSTREAM } });
  return {
    app,
    port,
    requests: async () => (await internal('GET')).json<{ requests: RecordedRequest[] }>().requests,
    reset: async () => {
      await internal('DELETE');
    },
    close: () => app.close(),
  };
}

export interface TestEgress {
  app: EgressApp;
  logs: LogCapture;
  clock: { now(): number; set(ms: number): void };
  /** A signed `POST /v1/fetch`. Overrides apply after signing (to tamper with a valid request). */
  send(
    body: Partial<EgressRequest> | Buffer,
    options?: {
      secret?: Buffer;
      ts?: number;
      nonce?: string;
      headers?: Record<string, string | undefined>;
      payload?: Buffer;
    },
  ): Promise<LightMyRequestResponse>;
  signed(
    body: Partial<EgressRequest> | Buffer,
    options?: { secret?: Buffer; ts?: number; nonce?: string },
  ): { headers: Record<string, string>; payload: Buffer };
  close(): Promise<void>;
}

export function fetchBody(overrides: Partial<EgressRequest> = {}): EgressRequest {
  return {
    requestId: 'req-test',
    method: 'GET',
    url: `https://${UPSTREAM}/json`,
    headers: [],
    body: null,
    allowedHosts: [UPSTREAM],
    timeoutMs: 10_000,
    maxResponseBytes: MAX_RESPONSE,
    ...overrides,
  };
}

export async function createTestEgress(
  options: {
    pki?: TestPki;
    upstreams?: Record<string, TestUpstream>;
    secrets?: readonly Buffer[];
    resolve?: Resolver;
    classify?: (ip: string) => string;
    upstreamPort?: number;
    caPem?: string;
  } = {},
): Promise<TestEgress> {
  let now = Date.now();
  const clock = {
    now: () => now,
    set: (ms: number) => {
      now = ms;
    },
  };
  const logs = new LogCapture();
  const config: EgressConfig = {
    nodeEnv: 'test',
    port: 0,
    logLevel: 'trace',
    secrets: options.secrets ?? [SECRET],
    testUpstreams: new Map(Object.entries(options.upstreams ?? {})),
    testCaPem: options.caPem ?? options.pki?.caCertPem,
  };
  const app = await buildEgress({
    config,
    logger: createLogger('trace', logs),
    clock,
    resolve:
      options.resolve ??
      (() => Promise.reject(Object.assign(new Error('no dns in tests'), { code: 'ENOTFOUND' }))),
    ...(options.classify === undefined ? {} : { classify: options.classify }),
    ...(options.upstreamPort === undefined ? {} : { upstreamPort: options.upstreamPort }),
  });

  const signed: TestEgress['signed'] = (body, o = {}) => {
    const payload = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(fetchBody(body)));
    const ts = String(o.ts ?? clock.now());
    const nonce = o.nonce ?? randomNonceHex();
    const sig = signEgressRequest({
      secret: o.secret ?? SECRET,
      timestamp: ts,
      nonce,
      body: payload,
    });
    return {
      payload,
      headers: {
        'content-type': 'application/json',
        [EGRESS.headers.timestamp]: ts,
        [EGRESS.headers.nonce]: nonce,
        [EGRESS.headers.signature]: sig,
      },
    };
  };

  return {
    app,
    logs,
    clock,
    signed,
    send: (body, o = {}) => {
      const s = signed(body, o);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries({ ...s.headers, ...o.headers }))
        if (v !== undefined) headers[k] = v;
      return app.inject({
        method: 'POST',
        url: '/v1/fetch',
        headers,
        payload: o.payload ?? s.payload,
      });
    },
    close: () => app.close(),
  };
}

export { generateTestPki };
