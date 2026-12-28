// TEST-PLAN §3.3 P-PX: the api in-process on Testcontainers Postgres and Redis, a real
// in-process egress (listening, signed calls), and an in-process HTTPS mock-upstream (MU) that
// egress reaches through EGRESS_TEST_ALLOW_HOSTS-style mappings and the test CA (OQ-15).
import { buildEgress, createLogger as createEgressLogger, type EgressApp } from '@dotpane/egress';
import {
  createMockUpstream,
  DEFAULT_TEST_HOSTS,
  generateTestPki,
  type RecordedRequest,
  type RecordedTokenGrant,
} from '@dotpane/mock-upstream';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { AddressInfo } from 'node:net';
import { expect } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import {
  createTestApi,
  LogCapture,
  type TestApi,
  type TestApiOptions,
  testKey,
} from './harness.ts';
import { type Actor, actor, expectStatus } from './resources.ts';

export const MU = 'upstream.mock.dotpane.com';
export const OTHER = 'other.mock.dotpane.com';
export const ATTACKER = 'attacker.mock.dotpane.com';
export const PREVIEW = 'preview.mock.dotpane.com';
export const WILD = 'a.wild.mock.dotpane.com';
/** Resolves to 10.0.0.1 (egress blocks it). */
export const PRIVATE = 'private.mock.dotpane.com';
/** Mapped to a closed port (connection refused). */
export const DOWN = 'down.mock.dotpane.com';
/** Not mapped and not resolvable (NXDOMAIN). */
export const NX = 'nx.mock.dotpane.com';
/**
 * FR-07.10: Google's token address and one of its API hosts, both answered by the mock upstream
 * (the test certificate names them; nothing here reaches Google).
 */
export const GOOGLE_TOKEN = 'oauth2.googleapis.com';
export const GOOGLE_API = 'searchconsole.googleapis.com';
const MAPPED = [MU, OTHER, ATTACKER, PREVIEW, WILD, GOOGLE_TOKEN, GOOGLE_API];

export interface ProxyStack {
  t: TestApi;
  upstream: FastifyInstance;
  egress: EgressApp;
  egressLogs: LogCapture;
  /** Signed POST /v1/fetch requests egress received since the last reset. */
  egressCalls(): number;
  muRequests(): Promise<RecordedRequest[]>;
  /** The requests for a Google token the mock upstream received since the last reset. */
  muTokenGrants(): Promise<RecordedTokenGrant[]>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function createProxyStack(options: TestApiOptions = {}): Promise<ProxyStack> {
  const pki = await generateTestPki([...DEFAULT_TEST_HOSTS, GOOGLE_TOKEN, GOOGLE_API]);
  const upstream = createMockUpstream({ tls: { key: pki.keyPem, cert: pki.certPem } });
  await upstream.listen({ port: 0, host: '127.0.0.1' });
  const muPort = (upstream.server.address() as AddressInfo).port;

  const egressLogs = new LogCapture();
  const egress = await buildEgress({
    config: {
      nodeEnv: 'test',
      port: 0,
      logLevel: 'trace',
      secrets: [Buffer.from(testKey('egress'), 'hex')],
      testUpstreams: new Map([
        ...MAPPED.map((h): [string, { address: string; port: number }] => [
          h,
          { address: '127.0.0.1', port: muPort },
        ]),
        [DOWN, { address: '127.0.0.1', port: 1 }],
      ]),
      testCaPem: pki.caCertPem,
    },
    logger: createEgressLogger('trace', egressLogs),
    resolve: (host) =>
      host === PRIVATE
        ? Promise.resolve([{ address: '10.0.0.1', family: 4 }])
        : Promise.reject(Object.assign(new Error('no dns in tests'), { code: 'ENOTFOUND' })),
  });
  let calls = 0;
  egress.server.on('request', (req: { url?: string }) => {
    if (req.url === '/v1/fetch') calls += 1;
  });
  await egress.listen({ port: 0, host: '127.0.0.1' });
  const egressPort = (egress.server.address() as AddressInfo).port;

  const t = await createTestApi({
    ...options,
    env: { EGRESS_URL: `http://127.0.0.1:${String(egressPort)}`, ...options.env },
  });
  t.logSources.push({ name: 'egress', text: () => egressLogs.text() });

  const internal = (method: 'GET' | 'DELETE') =>
    upstream.inject({ method, url: '/__requests', headers: { host: MU } });
  return {
    t,
    upstream,
    egress,
    egressLogs,
    egressCalls: () => calls,
    muRequests: async () =>
      (await internal('GET')).json<{ requests: RecordedRequest[] }>().requests,
    muTokenGrants: async () =>
      (await internal('GET')).json<{ tokenGrants: RecordedTokenGrant[] }>().tokenGrants,
    async reset() {
      calls = 0;
      await internal('DELETE');
    },
    async close() {
      try {
        await t.close();
      } finally {
        await egress.close();
        await upstream.close();
      }
    },
  };
}

// --- the P-PX fixture ------------------------------------------------------------------------

export interface ProxyFixture {
  a: Actor;
  paneId: string;
  canvasId: string;
  instanceId: string;
  secretId: string;
  /** POST /v1/proxy for this actor; the context defaults to the instance. */
  proxy(
    request: Record<string, unknown>,
    context?: Record<string, unknown>,
    headers?: Record<string, string>,
  ): Promise<LightMyRequestResponse>;
  createSecret(
    name: string,
    value: string,
    allowedHosts?: string[],
    placement?: 'header' | 'anywhere',
  ): Promise<string>;
  bind(instanceId: string, slots: Record<string, string | null>): Promise<void>;
}

export const fixtureManifest = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    name: 'Proxy fixture',
    size: { default: [4, 2] },
    secrets: { TEST_TOKEN: { label: 'Token', hosts: [MU], required: true } },
    network: [MU, OTHER, '*.wild.mock.dotpane.com'],
    ...overrides,
  });

export async function proxyFixture(
  stack: ProxyStack,
  label: string,
  options: { manifest?: string; value?: string; allowedHosts?: string[]; bind?: boolean } = {},
): Promise<ProxyFixture> {
  const a = await actor(stack.t, label);
  const pane = await a.pane({ manifest: options.manifest ?? fixtureManifest() });
  const canvas = expectStatus<{ id: string }>(
    await a.call('POST', '/v1/canvases', { name: 'C' }),
    201,
  );
  const instance = expectStatus<{ id: string }>(
    await a.call('POST', `/v1/canvases/${canvas.id}/instances`, { paneId: pane.id }),
    201,
  );
  const fixture: ProxyFixture = {
    a,
    paneId: pane.id,
    canvasId: canvas.id,
    instanceId: instance.id,
    secretId: '',
    proxy: (request, context = { type: 'instance', instanceId: instance.id }, headers = {}) =>
      stack.t.request('POST', '/v1/proxy', {
        cookie: a.cookie,
        headers,
        body: {
          context,
          request: { method: 'GET', headers: [], body: null, ...request },
        },
      }),
    // LR-64: these fixtures put keys in addresses and bodies to test encoding and scrubbing, so
    // their secrets allow it; the header-only default has its own test (TC-PX-078).
    async createSecret(name, value, allowedHosts = [MU], placement = 'anywhere') {
      return expectStatus<{ id: string }>(
        await a.call('POST', '/v1/secrets', { name, value, allowedHosts, placement }),
        201,
      ).id;
    },
    async bind(instanceId, slots) {
      expectStatus(await a.call('PUT', `/v1/instances/${instanceId}/bindings`, { slots }), 200);
    },
  };
  fixture.secretId = await fixture.createSecret(
    'TEST_TOKEN',
    options.value ?? TEST_SECRET,
    options.allowedHosts,
  );
  if (options.bind !== false) await fixture.bind(instance.id, { TEST_TOKEN: fixture.secretId });
  return fixture;
}

/** The pane-facing response of a successful proxy call. */
export function proxied(res: LightMyRequestResponse) {
  expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
  return res.json<{
    status: number;
    statusText: string;
    headers: [string, string][];
    body: string;
    bodyEncoding: 'text' | 'base64';
    fromCache: boolean;
    durationMs: number;
  }>();
}

/** The error code of a failed proxy call. */
export function problemCode(res: LightMyRequestResponse): [number, string] {
  return [res.statusCode, res.json<{ code: string }>().code];
}
