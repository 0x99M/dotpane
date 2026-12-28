// TDD §9.3 (SEC-01, SEC-02). Egress is the authoritative check: it re-validates the URL and host,
// resolves DNS exactly once, refuses any non-public address, and connects only to the vetted
// address with TLS verification on. Redirects are returned, never followed. The response is
// read with a byte counter applied after decompression.
import {
  EGRESS,
  EGRESS_ERROR_STATUS,
  type EgressErrorCode,
  type EgressRequest,
  type EgressResponse,
} from '@dotpane/shared';
import { type NetGuardError, classifyIp, isHostAllowed, parseAllowedUrl } from '@dotpane/net-guard';
import { STATUS_CODES } from 'node:http';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { performance } from 'node:perf_hooks';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { Agent, buildConnector, request } from 'undici';

import type { TestUpstream } from '../config.ts';

export const USER_AGENT = 'Dotpane-Proxy/1 (+https://dotpane.com/proxy)';
/** OQ-11: the only encodings egress can measure after decompression. */
export const ACCEPT_ENCODING = 'gzip, deflate, br';
export const DNS_TIMEOUT_MS = 2000;

export type FetchErrorCode = Exclude<EgressErrorCode, 'PROXY_REQUEST_TOO_LARGE'>;

const MESSAGES: Record<FetchErrorCode, string> = {
  VALIDATION_FAILED: 'The request is invalid.',
  PROXY_URL_INVALID: 'The URL is not allowed.',
  PROXY_HOST_NOT_ALLOWED: 'The host is not in the allowed list.',
  PROXY_BLOCKED_ADDRESS: 'The host resolves to a non-public address.',
  PROXY_DNS_FAILED: 'The host could not be resolved.',
  PROXY_TIMEOUT: 'The upstream did not respond in time.',
  PROXY_RESPONSE_TOO_LARGE: 'The upstream response is too large.',
  PROXY_UPSTREAM_ERROR: 'The upstream request failed.',
};

/** A refused or failed fetch. `reason` is a short machine string that is safe to log. */
export class FetchFailure extends Error {
  readonly code: FetchErrorCode;
  readonly status: number;
  readonly reason: string;
  readonly address: string | undefined;
  constructor(code: FetchErrorCode, reason: string, address?: string) {
    super(MESSAGES[code]);
    this.name = 'FetchFailure';
    this.code = code;
    this.status = EGRESS_ERROR_STATUS[code];
    this.reason = reason;
    this.address = address;
  }
}

export interface ResolvedAddress {
  address: string;
  family: number;
}
/** Resolves every A and AAAA record (TDD §9.3 step 2). Injected in tests. */
export type Resolver = (host: string) => Promise<readonly ResolvedAddress[]>;

export interface FetchDeps {
  resolve: Resolver;
  /** 'public' or a block reason (net-guard). Injected only by the DNS-rebinding test. */
  classify?: (ip: string) => string;
  /** Upstream port for non-test hosts. Always 443 outside tests (URLs never carry a port). */
  upstreamPort?: number;
  testUpstreams?: ReadonlyMap<string, TestUpstream>;
  testCaPem?: string | undefined;
}

/**
 * Test mode's trust store (the public roots plus the mock-upstream CA), parsed once per CA. Built
 * per connection, it parsed ~150 certificates into a fresh native context every request, and
 * freeing those cost egress 700 ms GC pauses under load (TC-LD-001). Only the CA list is shared:
 * each connection still verifies the chain and the hostname (rejectUnauthorized, servername), and
 * still gets its own agent and pinned address. Outside tests Node's built-in root store is used.
 */
const testContexts = new Map<string, tls.SecureContext>();
function testSecureContext(caPem: string): tls.SecureContext {
  let context = testContexts.get(caPem);
  if (context === undefined) {
    context = tls.createSecureContext({ ca: [...tls.rootCertificates, caPem] });
    testContexts.set(caPem, context);
  }
  return context;
}

export interface FetchResult {
  response: EgressResponse;
  host: string;
  /** Body bytes after decompression. */
  bytes: number;
}

// Hop-by-hop and framing headers are egress's to set; a signed request still can't choose them.
const DROPPED_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'expect',
  'http2-settings',
  'accept-encoding',
]);
const DROPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'proxy-connection',
]);
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Visible ASCII, tab and obs-text only: no CR, LF or NUL can reach the wire.
const FIELD_VALUE = /^[\t -~\u0080-ÿ]*$/;

function outboundHeaders(pairs: EgressRequest['headers']): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [rawName, value] of pairs) {
    const name = rawName.toLowerCase();
    if (!TOKEN.test(name) || !FIELD_VALUE.test(value))
      throw new FetchFailure('VALIDATION_FAILED', 'header_invalid');
    if (DROPPED_REQUEST_HEADERS.has(name) || name.startsWith('proxy-')) continue;
    const existing = out[name];
    out[name] = existing === undefined ? value : [...[existing].flat(), value];
  }
  out['accept-encoding'] = ACCEPT_ENCODING;
  out['user-agent'] ??= USER_AGENT;
  return out;
}

function resolveOnce(
  resolve: Resolver,
  host: string,
  signal: AbortSignal,
): Promise<readonly ResolvedAddress[]> {
  // One promise settled by whichever comes first, so no losing branch rejects unhandled.
  return new Promise((done, fail) => {
    const finish = (error: FetchFailure | undefined, value: readonly ResolvedAddress[] = []) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (error === undefined) done(value);
      else fail(error);
    };
    const onAbort = () => {
      finish(new FetchFailure('PROXY_TIMEOUT', 'timeout'));
    };
    const timer = setTimeout(() => {
      finish(new FetchFailure('PROXY_DNS_FAILED', 'dns_timeout'));
    }, DNS_TIMEOUT_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    resolve(host).then(
      (addresses) => {
        finish(undefined, addresses);
      },
      (e: unknown) => {
        finish(new FetchFailure('PROXY_DNS_FAILED', `dns_${errorCode(e)}`));
      },
    );
  });
}

/** A `net` lookup that only ever answers with the vetted address (TDD §9.3 step 4, SEC-02). */
export function pinnedLookup(host: string, address: string): LookupFunction {
  const family = isIP(address);
  return (hostname, options, callback) => {
    if (hostname !== host) {
      callback(Object.assign(new Error('unexpected lookup'), { code: 'EPINNED' }), '', 0);
      return;
    }
    if (options.all === true) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

function errorCode(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string')
    return e.code.toLowerCase();
  return 'error';
}

function decoderFor(coding: string): Transform | undefined {
  switch (coding) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
    case 'deflate':
      return zlib.createInflate({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
    case 'br':
      return zlib.createBrotliDecompress({
        finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH,
      });
    default:
      return undefined;
  }
}

/** Decoders for Content-Encoding, last-applied first; undefined if any coding is unknown. */
export function decodersFor(header: string | string[] | undefined): Transform[] | undefined {
  const codings = [header ?? []]
    .flat()
    .join(',')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter((c) => c !== '' && c !== 'identity');
  if (codings.length > 3) return undefined;
  const decoders = codings.reverse().map(decoderFor);
  return decoders.every((d) => d !== undefined) ? decoders : undefined;
}

function byteLimit(max: number, onChunk: (n: number) => void = () => undefined): Transform {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      total += chunk.length;
      onChunk(total);
      if (total > max) done(new FetchFailure('PROXY_RESPONSE_TOO_LARGE', 'too_large'));
      else done(null, chunk);
    },
  });
}

async function readBody(body: Readable, decoders: Transform[], max: number, signal: AbortSignal) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  const sink = new Writable({
    write(chunk: Buffer, _enc, done) {
      chunks.push(chunk);
      done();
    },
  });
  // The compressed stream is limited too, so an unknown encoding can't bypass the counter.
  await pipeline([body, byteLimit(max), ...decoders, byteLimit(max, (n) => (bytes = n)), sink], {
    signal,
  });
  return { body: Buffer.concat(chunks, bytes), bytes };
}

function responseHeaders(
  headers: Record<string, string | string[] | undefined>,
  decoded: boolean,
): [string, string][] {
  const out: [string, string][] = [];
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || DROPPED_RESPONSE_HEADERS.has(name)) continue;
    if (decoded && (name === 'content-encoding' || name === 'content-length')) continue;
    for (const v of [value].flat()) out.push([name, v]);
  }
  return out;
}

export async function performFetch(req: EgressRequest, deps: FetchDeps): Promise<FetchResult> {
  const started = performance.now();

  // Step 1: the api's checks are repeated, not trusted.
  let url: URL;
  let host: string;
  try {
    ({ url, host } = parseAllowedUrl(req.url));
  } catch (e) {
    // parseAllowedUrl only throws NetGuardError; its reason is a fixed string, never the URL.
    throw new FetchFailure('PROXY_URL_INVALID', (e as NetGuardError).reason);
  }
  if (!isHostAllowed(host, req.allowedHosts))
    throw new FetchFailure('PROXY_HOST_NOT_ALLOWED', 'host_not_allowed');
  if ((req.method === 'GET' || req.method === 'HEAD') && req.body !== null)
    throw new FetchFailure('VALIDATION_FAILED', 'body_not_allowed');
  const headers = outboundHeaders(req.headers);

  const deadline = AbortSignal.timeout(Math.min(req.timeoutMs, EGRESS.maxTimeoutMs));

  // Steps 2–3: resolve once; every address must be public (OQ-15: test hosts are pre-mapped).
  const test = deps.testUpstreams?.get(host);
  let address: string;
  let port: number;
  if (test !== undefined) {
    ({ address, port } = test);
  } else {
    const resolved = await resolveOnce(deps.resolve, host, deadline);
    const [first] = resolved;
    if (first === undefined) throw new FetchFailure('PROXY_DNS_FAILED', 'no_addresses');
    const classify = deps.classify ?? classifyIp;
    for (const r of resolved) {
      const verdict = classify(r.address);
      if (verdict !== 'public') throw new FetchFailure('PROXY_BLOCKED_ADDRESS', verdict, r.address);
    }
    address = first.address;
    port = deps.upstreamPort ?? 443;
  }

  // Step 4: connect only to the vetted address. SNI and Host stay the hostname; TLS is verified.
  const connector = buildConnector({
    allowH2: false,
    lookup: pinnedLookup(host, address),
    rejectUnauthorized: true,
    ...(deps.testCaPem === undefined ? {} : { secureContext: testSecureContext(deps.testCaPem) }),
  });
  const agent = new Agent({
    connections: 1,
    pipelining: 0,
    connect: (opts, callback) => {
      connector({ ...opts, hostname: host, servername: host, port: String(port) }, callback);
    },
  });

  try {
    // Step 5: undici's request() never follows redirects; a 3xx comes back as-is.
    const res = await request(url, {
      dispatcher: agent,
      method: req.method,
      headers,
      body: req.body === null ? null : Buffer.from(req.body, 'base64'),
      signal: deadline,
    });
    // Steps 6–7: byte counter after decompression; total timeout covers the body too.
    const decoders = decodersFor(res.headers['content-encoding']);
    const { body, bytes } = await readBody(
      res.body,
      decoders ?? [],
      req.maxResponseBytes,
      deadline,
    );
    return {
      host,
      bytes,
      response: {
        status: res.statusCode,
        statusText: STATUS_CODES[res.statusCode] ?? '',
        headers: responseHeaders(res.headers, decoders !== undefined && decoders.length > 0),
        body: body.toString('base64'),
        durationMs: Math.round(performance.now() - started),
        resolvedAddress: address,
      },
    };
  } catch (e) {
    if (e instanceof FetchFailure) throw e;
    if (deadline.aborted) throw new FetchFailure('PROXY_TIMEOUT', 'timeout', address);
    throw new FetchFailure('PROXY_UPSTREAM_ERROR', errorCode(e), address);
  } finally {
    agent.destroy().catch(() => undefined);
  }
}
