// egress HTTP surface (TDD §9): `POST /v1/fetch` and `GET /healthz`, nothing else.
// Verification order (§9.2): size (HTTP layer, before the body is read) → freshness →
// signature → nonce → schema. Unsigned or invalid requests get an empty 401; the reason is logged.
import { randomToken } from '@dotpane/crypto';
import { parseAllowedUrl } from '@dotpane/net-guard';
import { EGRESS, EGRESS_ERROR_STATUS, EgressRequestSchema, type ErrorCode } from '@dotpane/shared';
import Fastify, { type FastifyReply, type FastifyRequest, LogController } from 'fastify';
import { promises as dns } from 'node:dns';
import type { Logger } from 'pino';

import type { EgressConfig } from './config.ts';
import { DNS_TIMEOUT_MS, FetchFailure, performFetch, type Resolver } from './fetch/fetch.ts';
import { NonceCache } from './verify/nonce-cache.ts';
import { verifyRequest } from './verify/verify.ts';

export interface BuildEgressOptions {
  config: EgressConfig;
  logger: Logger;
  /** Test injections (TEST-PLAN §6.7). main.ts never passes these. */
  resolve?: Resolver;
  clock?: { now(): number };
  classify?: (ip: string) => string;
  upstreamPort?: number;
}

/**
 * LR-43: A and AAAA records through c-ares (`dns.promises.Resolver`), not `dns.lookup`, which
 * runs getaddrinfo on libuv's four shared threads: four names whose server never answers held
 * all four, and every other call then failed. One try, 2 s each, both families at once; every
 * address is still checked afterwards (§9.3).
 */
export function createSystemResolver(servers?: readonly string[]): Resolver {
  const resolver = new dns.Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 });
  if (servers !== undefined) resolver.setServers([...servers]);
  return async (host) => {
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    const out = [
      ...(v4.status === 'fulfilled' ? v4.value.map((address) => ({ address, family: 4 })) : []),
      ...(v6.status === 'fulfilled' ? v6.value.map((address) => ({ address, family: 6 })) : []),
    ];
    if (out.length > 0) return out;
    throw v4.status === 'rejected' ? v4.reason : new Error('no addresses');
  };
}

export const systemResolver: Resolver = createSystemResolver();

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

function requestId(req: { headers: Record<string, string | string[] | undefined> }): string {
  const header = req.headers[EGRESS.headers.requestId];
  return typeof header === 'string' && REQUEST_ID.test(header) ? header : randomToken(16);
}

function problem(reply: FastifyReply, status: number, code: ErrorCode, message: string) {
  return reply.code(status).type('application/json').send({ code, message });
}

/** Logged as the host only: the URL's path and query can carry secrets (SEC-05). */
function hostOf(url: string): string | undefined {
  try {
    return parseAllowedUrl(url).host;
  } catch {
    return undefined;
  }
}

export async function buildEgress(options: BuildEgressOptions) {
  const { config } = options;
  const clock = options.clock ?? { now: () => Date.now() };
  const nonces = new NonceCache();
  const deps = {
    resolve: options.resolve ?? systemResolver,
    ...(options.classify === undefined ? {} : { classify: options.classify }),
    ...(options.upstreamPort === undefined ? {} : { upstreamPort: options.upstreamPort }),
    testUpstreams: config.testUpstreams,
    testCaPem: config.testCaPem,
  };

  const app = Fastify({
    loggerInstance: options.logger,
    // One log line per fetch, written below; Fastify's request logs would add nothing safe.
    logController: new LogController({
      disableRequestLogging: true,
      requestIdLogLabel: 'requestId',
    }),
    requestIdHeader: false,
    genReqId: requestId,
    // A malformed path is refused without echoing it (Fastify's default puts it in the body).
    frameworkErrors: (_err, _req, reply: FastifyReply) => {
      void reply.code(400).send();
    },
    bodyLimit: EGRESS.maxRequestBytes,
    trustProxy: false,
  });

  // The signature covers the exact bytes, so the body is kept raw and parsed only after it.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send());

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status === 413)
      return problem(
        reply,
        EGRESS_ERROR_STATUS.PROXY_REQUEST_TOO_LARGE,
        'PROXY_REQUEST_TOO_LARGE',
        'The request is too large.',
      );
    if (status < 500) {
      req.log.warn({ err, status }, 'egress request refused');
      return reply.code(status).send();
    }
    req.log.error({ err }, 'egress internal error');
    return problem(reply, 500, 'INTERNAL', 'Internal error.');
  });

  app.get('/healthz', (_req, reply) => reply.type('text/plain').send('ok'));

  app.post('/v1/fetch', async (req: FastifyRequest, reply: FastifyReply) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const verdict = verifyRequest({
      headers: req.headers,
      rawBody,
      nowMs: clock.now(),
      secrets: config.secrets,
      nonces,
    });
    if (!verdict.ok) {
      req.log.warn({ reason: verdict.reason }, 'egress request rejected');
      return reply.code(401).send();
    }

    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      json = undefined;
    }
    const parsed = EgressRequestSchema.safeParse(json);
    if (!parsed.success) {
      req.log.warn({ reason: 'schema_invalid' }, 'egress request rejected');
      return problem(reply, 400, 'VALIDATION_FAILED', 'The request is invalid.');
    }

    const started = performance.now();
    try {
      const result = await performFetch(parsed.data, deps);
      req.log.info(
        {
          host: result.host,
          status: result.response.status,
          durationMs: result.response.durationMs,
          bytes: result.bytes,
          resolvedAddress: result.response.resolvedAddress,
        },
        'egress fetch',
      );
      return await reply.code(200).send(result.response);
    } catch (e) {
      if (!(e instanceof FetchFailure)) throw e;
      req.log.info(
        {
          host: hostOf(parsed.data.url),
          code: e.code,
          reason: e.reason,
          durationMs: Math.round(performance.now() - started),
          resolvedAddress: e.address,
        },
        'egress fetch failed',
      );
      return problem(reply, e.status, e.code, e.message);
    }
  });

  await app.ready();
  return app;
}

export type EgressApp = Awaited<ReturnType<typeof buildEgress>>;
