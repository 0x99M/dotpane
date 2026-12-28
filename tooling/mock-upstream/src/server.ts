// mock-upstream: the only "internet" tests ever reach (TDD §15, TEST-PLAN §6.4).
// HTTPS only (OQ-15). Every route is deliberately simple and deterministic.
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import zlib from 'node:zlib';

export interface MockUpstreamOptions {
  tls: { key: string; cert: string };
  logger?: boolean;
}

export interface RecordedRequest {
  method: string;
  host: string | undefined;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
  remoteAddress: string | undefined;
  at: string;
}

/** A request for a Google token, as `POST /token` received it (FR-07.10). */
export interface RecordedTokenGrant {
  grantType: string | null;
  /** The signed request (a JWT): the test checks its signature and claims. */
  assertion: string | null;
}

/** The token `POST /token` gives for a signed request: the same one every time for the same one. */
export const mockGoogleToken = (assertion: string) =>
  `ya29.mock-${createHash('sha256').update(assertion).digest('base64url')}`;

export const MAX_BIG_BYTES = 64 * 1024 * 1024;
export const MAX_BINARY_BYTES = 8 * 1024 * 1024;
export const MAX_SLOW_MS = 60_000;
export const MAX_BOMB_MB = 4096;
const BOMB_CHUNK = Buffer.alloc(1024 * 1024);
const INTERNAL_PATHS = new Set(['/__requests', '/healthz']);
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

type BombAlg = 'gzip' | 'br' | 'deflate';

function intParam(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : fallback;
  return Math.min(Math.max(n, min), max);
}

function encodeLeak(value: string, enc: string | undefined): string {
  switch (enc) {
    case 'pct':
      return encodeURIComponent(value);
    case 'b64':
      return Buffer.from(value, 'utf8').toString('base64');
    case 'b64url':
      return Buffer.from(value, 'utf8').toString('base64url');
    default:
      return value;
  }
}

async function compressZeros(alg: BombAlg, mb: number): Promise<Buffer> {
  const source = Readable.from(
    (function* () {
      for (let i = 0; i < mb; i += 1) yield BOMB_CHUNK;
    })(),
  );
  const compressor =
    alg === 'br'
      ? zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
      : alg === 'deflate'
        ? zlib.createDeflate({ level: 6 })
        : zlib.createGzip({ level: 6 });
  const chunks: Buffer[] = [];
  for await (const chunk of source.pipe(compressor)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export function createMockUpstream(options: MockUpstreamOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
    https: { key: options.tls.key, cert: options.tls.cert },
    bodyLimit: 4 * 1024 * 1024,
  });

  let requests: RecordedRequest[] = [];
  let tokenGrants: RecordedTokenGrant[] = [];
  const counters = new Map<string, number>();
  const inflight = new Map<string, number>();
  const maxConcurrent = new Map<string, number>();
  const bombs = new Map<string, Promise<Buffer>>();

  // Keep every body raw so /echo returns exactly what was sent.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    const path = req.url.split('?')[0] ?? '/';
    if (INTERNAL_PATHS.has(path)) return;
    requests.push({
      method: req.method,
      host: req.headers.host,
      path,
      query: req.query as Record<string, string>,
      headers: req.headers,
      remoteAddress: req.socket.remoteAddress,
      at: new Date().toISOString(),
    });
    const user = req.headers['x-load-user'];
    if (typeof user === 'string') {
      const now = (inflight.get(user) ?? 0) + 1;
      inflight.set(user, now);
      maxConcurrent.set(user, Math.max(maxConcurrent.get(user) ?? 0, now));
      reply.raw.once('close', () => inflight.set(user, (inflight.get(user) ?? 1) - 1));
    }
  });

  app.get('/healthz', () => ({ ok: true }));

  app.get('/__requests', () => ({
    requests,
    tokenGrants,
    maxConcurrentByUser: Object.fromEntries(maxConcurrent),
  }));
  app.delete('/__requests', (_req, reply) => {
    requests = [];
    tokenGrants = [];
    counters.clear();
    maxConcurrent.clear();
    return reply.code(204).send();
  });

  app.get('/json', () => ({
    ok: true,
    items: [
      { id: 1, name: 'alpha' },
      { id: 2, name: 'beta' },
    ],
  }));

  // Google's token address, as much of it as Dotpane uses (FR-07.10): a signed request in, a
  // token out. An account whose name starts with `refused` is turned away the way Google does.
  app.post('/token', (req, reply) => {
    const form = new URLSearchParams(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '');
    const assertion = form.get('assertion');
    tokenGrants.push({ grantType: form.get('grant_type'), assertion });
    let issuer = '';
    try {
      const claims = JSON.parse(
        Buffer.from(assertion?.split('.')[1] ?? '', 'base64url').toString('utf8'),
      ) as { iss?: unknown };
      if (typeof claims.iss === 'string') issuer = claims.iss;
    } catch {
      issuer = '';
    }
    if (assertion === null || issuer === '')
      return reply.code(400).send({ error: 'invalid_request', error_description: 'Bad request.' });
    if (issuer.startsWith('refused'))
      return reply
        .code(400)
        .send({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
    return { access_token: mockGoogleToken(assertion), expires_in: 3599, token_type: 'Bearer' };
  });

  const echo = (req: FastifyRequest) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    return {
      method: req.method,
      path: req.url.split('?')[0],
      query: req.query,
      headers: req.headers,
      body: body.toString('utf8'),
      bodyBase64: body.toString('base64'),
    };
  };
  app.all('/echo', echo);
  app.all('/echo/*', echo);

  app.get<{ Querystring: { ms?: string; drip?: string } }>('/slow', async (req, reply) => {
    const ms = intParam(req.query.ms, 1000, 0, MAX_SLOW_MS);
    if (req.query.drip === undefined) {
      await sleep(ms);
      return { sleptMs: ms };
    }
    // Headers immediately, body dripped over `ms` (tests the *total* timeout, TC-EG-023).
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/plain' });
    const steps = 10;
    for (let i = 0; i < steps && !res.destroyed; i += 1) {
      await sleep(ms / steps);
      res.write(`chunk-${i}\n`);
    }
    res.end();
    return reply;
  });

  app.get<{ Querystring: { bytes?: string; lie?: string; chunked?: string } }>(
    '/big',
    (req, reply) => {
      const bytes = intParam(req.query.bytes, 1024, 0, MAX_BIG_BYTES);
      if (req.query.lie !== undefined) {
        // Declares 16 bytes but sends `bytes` (TC-EG-024). Written raw: Node's HTTP layer
        // would refuse to send more than Content-Length.
        reply.hijack();
        const socket = reply.raw.socket;
        if (socket === null) return reply;
        socket.write(
          'HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-length: 16\r\nconnection: close\r\n\r\n',
        );
        socket.end(Buffer.alloc(bytes, 0x61));
        return reply;
      }
      const chunk = Buffer.alloc(64 * 1024, 0x61);
      let left = bytes;
      const stream = Readable.from(
        (function* () {
          while (left > 0) {
            const n = Math.min(left, chunk.length);
            left -= n;
            yield n === chunk.length ? chunk : chunk.subarray(0, n);
          }
        })(),
      );
      // `chunked` omits Content-Length, so only a byte counter can bound the body (TC-EG-024).
      if (req.query.chunked === undefined) reply.header('content-length', String(bytes));
      return reply.header('content-type', 'application/octet-stream').send(stream);
    },
  );

  app.get<{ Querystring: { alg?: string; mb?: string } }>('/gzip-bomb', async (req, reply) => {
    const alg: BombAlg =
      req.query.alg === 'br' || req.query.alg === 'deflate' ? req.query.alg : 'gzip';
    const mb = intParam(req.query.mb, 1024, 1, MAX_BOMB_MB);
    const key = `${alg}:${mb}`;
    let body = bombs.get(key);
    if (body === undefined) {
      body = compressZeros(alg, mb);
      bombs.set(key, body);
    }
    return reply
      .header('content-type', 'application/json')
      .header('content-encoding', alg)
      .header('x-decompressed-bytes', String(mb * 1024 * 1024))
      .send(await body);
  });

  app.get<{ Querystring: { to?: string; code?: string } }>('/redirect', (req, reply) => {
    const code = Number(req.query.code ?? 302);
    return reply
      .code(REDIRECT_CODES.has(code) ? code : 302)
      .header('location', req.query.to ?? '/json')
      .send();
  });

  app.all<{ Params: { code: string } }>('/status/:code', (req, reply) => {
    const code = intParam(req.params.code, 200, 200, 599);
    if (code === 204 || code === 304) return reply.code(code).send();
    return reply.code(code).send({ status: code });
  });

  app.get<{ Querystring: { enc?: string; in?: string; type?: string } }>('/leak', (req, reply) => {
    const auth = req.headers.authorization ?? '';
    const leaked = encodeLeak(auth, req.query.enc);
    if (req.query.in === 'header') {
      return reply
        .header('location', `https://upstream.mock.dotpane.com/?v=${leaked}`)
        .header('link', `<https://upstream.mock.dotpane.com/${leaked}>; rel="next"`)
        .header('x-ratelimit-echo', leaked)
        .send({ ok: true });
    }
    return reply.header('content-type', req.query.type ?? 'text/plain').send(`leaked:${leaked}`);
  });

  app.get('/count', (req) => {
    const header = req.headers['x-count-key'];
    const key = typeof header === 'string' ? header : 'default';
    const count = (counters.get(key) ?? 0) + 1;
    counters.set(key, count);
    return { key, count };
  });

  app.get<{ Querystring: { bytes?: string } }>('/binary', (req, reply) => {
    const bytes = intParam(req.query.bytes, 1024, 0, MAX_BINARY_BYTES);
    const body = Buffer.alloc(bytes);
    for (let i = 0; i < bytes; i += 1) body[i] = i % 256;
    return reply.header('content-type', 'application/octet-stream').send(body);
  });

  app.get<{ Querystring: { set?: string } }>('/headers', (req, reply) => {
    for (const pair of (req.query.set ?? '').split(',')) {
      const at = pair.indexOf(':');
      if (at > 0) reply.header(pair.slice(0, at).trim().toLowerCase(), pair.slice(at + 1).trim());
    }
    return reply.send({ ok: true });
  });

  return app;
}
