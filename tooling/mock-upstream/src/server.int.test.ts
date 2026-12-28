import type { FastifyInstance } from 'fastify';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createMockUpstream,
  mockGoogleToken,
  type RecordedRequest,
  type RecordedTokenGrant,
} from './server.ts';
import { generateTestPki, type TestPki } from './tls.ts';

interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

let pki: TestPki;
let app: FastifyInstance;
let port: number;

/** HTTPS request to the mock, connecting to 127.0.0.1 but verifying TLS for `servername`. */
function request(
  path: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
    servername?: string;
    ca?: string;
  } = {},
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const servername = init.servername ?? 'upstream.mock.dotpane.com';
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: init.method ?? 'GET',
        headers: { host: servername, ...init.headers },
        servername,
        ca: init.ca ?? pki.caCertPem,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}

const json = (res: Res): unknown => JSON.parse(res.body.toString('utf8'));

beforeAll(async () => {
  pki = await generateTestPki();
  app = createMockUpstream({ tls: { key: pki.keyPem, cert: pki.certPem } });
  await app.listen({ port: 0, host: '127.0.0.1' });
  port = (app.server.address() as AddressInfo).port;
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await request('/__requests', { method: 'DELETE' });
});

describe('mock-upstream TLS', () => {
  it('serves a certificate valid for every test hostname, signed by the test CA', async () => {
    for (const host of [
      'upstream.mock.dotpane.com',
      'attacker.mock.dotpane.com',
      'a.wild.mock.dotpane.com',
    ]) {
      expect((await request('/healthz', { servername: host })).status).toBe(200);
    }
  });

  it('fails verification for a hostname not on the certificate', async () => {
    await expect(request('/healthz', { servername: 'api.github.com' })).rejects.toThrow(
      /altnames|ERR_TLS_CERT_ALTNAME_INVALID/,
    );
  });

  it('fails verification against an unrelated CA', async () => {
    const other = await generateTestPki();
    await expect(request('/healthz', { ca: other.caCertPem })).rejects.toThrow();
  });
});

describe('mock-upstream routes (TDD §15, TEST-PLAN §6.4)', () => {
  it('/json returns fixed JSON', async () => {
    const res = await request('/json');
    expect(res.status).toBe(200);
    expect((json(res) as { ok: boolean }).ok).toBe(true);
  });

  it('/token gives a token for a signed request and turns a refused account away (FR-07.10)', async () => {
    const jwt = (iss: string) =>
      `e30.${Buffer.from(JSON.stringify({ iss })).toString('base64url')}.c2ln`;
    const ask = (assertion: string) =>
      request('/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'jwt-bearer', assertion }).toString(),
      });
    const good = jwt('reader@example-project.iam.gserviceaccount.com');
    const granted = await ask(good);
    expect(granted.status).toBe(200);
    expect(json(granted)).toEqual({
      access_token: mockGoogleToken(good),
      expires_in: 3599,
      token_type: 'Bearer',
    });
    const refused = await ask(jwt('refused@example-project.iam.gserviceaccount.com'));
    expect([refused.status, (json(refused) as { error: string }).error]).toEqual([
      400,
      'invalid_grant',
    ]);
    expect((await ask('not-a-jwt')).status).toBe(400);
    const seen = json(await request('/__requests')) as { tokenGrants: RecordedTokenGrant[] };
    expect(seen.tokenGrants.map((g) => [g.grantType, g.assertion === good])).toEqual([
      ['jwt-bearer', true],
      ['jwt-bearer', false],
      ['jwt-bearer', false],
    ]);
  });

  it('/echo returns method, path, query, headers and the raw body', async () => {
    const res = await request('/echo/a%2Fb?k=v', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer x' },
      body: '{"raw": true}',
    });
    const e = json(res) as {
      method: string;
      path: string;
      query: { k: string };
      headers: Record<string, string>;
      body: string;
    };
    expect(e).toMatchObject({
      method: 'POST',
      path: '/echo/a%2Fb',
      query: { k: 'v' },
      body: '{"raw": true}',
    });
    expect(e.headers['authorization']).toBe('Bearer x');
  });

  it('/slow delays the response', async () => {
    const t0 = performance.now();
    await request('/slow?ms=150');
    expect(performance.now() - t0).toBeGreaterThanOrEqual(140);
  });

  it('/slow?drip sends headers first and drips the body', async () => {
    const res = await request('/slow?ms=100&drip=1');
    expect(res.body.toString()).toContain('chunk-9');
  });

  it('/big returns exactly the requested size', async () => {
    const res = await request('/big?bytes=200000');
    expect(res.body.length).toBe(200_000);
    expect(res.headers['content-length']).toBe('200000');
  });

  it('/big?chunked sends the size without a Content-Length', async () => {
    const res = await request('/big?bytes=200000&chunked=1');
    expect(res.body.length).toBe(200_000);
    expect(res.headers['content-length']).toBeUndefined();
    expect(res.headers['transfer-encoding']).toBe('chunked');
  });

  it('/big?lie declares 16 bytes but sends more', async () => {
    // Read the raw TLS stream: a compliant HTTP client (rightly) refuses this response.
    const raw = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const socket = tls.connect(
        { host: '127.0.0.1', port, servername: 'upstream.mock.dotpane.com', ca: pki.caCertPem },
        () => {
          socket.write(
            'GET /big?bytes=5000&lie=1 HTTP/1.1\r\nhost: upstream.mock.dotpane.com\r\nconnection: close\r\n\r\n',
          );
        },
      );
      socket.on('data', (c: Buffer) => chunks.push(c));
      socket.on('end', () => {
        resolve(Buffer.concat(chunks));
      });
      socket.on('error', reject);
    });
    const split = raw.indexOf('\r\n\r\n');
    expect(raw.subarray(0, split).toString()).toContain('content-length: 16');
    expect(raw.length - split - 4).toBe(5000);
  });

  it.each(['gzip', 'br', 'deflate'] as const)(
    '/gzip-bomb?alg=%s is tiny but decompresses to mb MiB',
    async (alg) => {
      const res = await request(`/gzip-bomb?alg=${alg}&mb=4`);
      expect(res.headers['content-encoding']).toBe(alg);
      expect(res.body.length).toBeLessThan(64 * 1024);
      const inflate = {
        gzip: zlib.gunzipSync,
        br: zlib.brotliDecompressSync,
        deflate: zlib.inflateSync,
      }[alg];
      expect(inflate(res.body).length).toBe(4 * 1024 * 1024);
    },
  );

  it('/redirect returns a 3xx with location', async () => {
    const res = await request('/redirect?to=https://10.0.0.1/&code=307');
    expect(res.status).toBe(307);
    expect(res.headers['location']).toBe('https://10.0.0.1/');
  });

  it('/status/:code returns that status', async () => {
    expect((await request('/status/503')).status).toBe(503);
    expect((await request('/status/204')).status).toBe(204);
  });

  it.each([
    ['raw', 'Bearer a/b c'],
    ['pct', encodeURIComponent('Bearer a/b c')],
    ['b64', Buffer.from('Bearer a/b c').toString('base64')],
    ['b64url', Buffer.from('Bearer a/b c').toString('base64url')],
  ])('/leak?enc=%s echoes Authorization in the body', async (enc, expected) => {
    const res = await request(`/leak?enc=${enc}`, { headers: { authorization: 'Bearer a/b c' } });
    expect(res.body.toString()).toBe(`leaked:${expected}`);
  });

  it('/leak?in=header echoes Authorization in location, link and x-ratelimit-echo', async () => {
    const res = await request('/leak?in=header&enc=b64', {
      headers: { authorization: 'Bearer s' },
    });
    const b64 = Buffer.from('Bearer s').toString('base64');
    expect(res.headers['x-ratelimit-echo']).toBe(b64);
    expect(res.headers['location']).toContain(b64);
    expect(res.headers['link']).toContain(b64);
  });

  it('/count increments per key and resets with DELETE /__requests', async () => {
    await request('/count', { headers: { 'x-count-key': 'k' } });
    expect(
      (json(await request('/count', { headers: { 'x-count-key': 'k' } })) as { count: number })
        .count,
    ).toBe(2);
    await request('/__requests', { method: 'DELETE' });
    expect(
      (json(await request('/count', { headers: { 'x-count-key': 'k' } })) as { count: number })
        .count,
    ).toBe(1);
  });

  it('/binary returns deterministic octets', async () => {
    const res = await request('/binary?bytes=300');
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect([...res.body.subarray(254, 258)]).toEqual([254, 255, 0, 1]);
  });

  it('/headers sets arbitrary response headers', async () => {
    const res = await request('/headers?set=set-cookie:a=1,x-ratelimit-remaining:5');
    expect(res.headers['set-cookie']).toEqual(['a=1']);
    expect(res.headers['x-ratelimit-remaining']).toBe('5');
  });

  it('/__requests records requests (not itself) and max concurrency per x-load-user', async () => {
    await Promise.all(
      [1, 2, 3].map(() => request('/slow?ms=100', { headers: { 'x-load-user': 'u1' } })),
    );
    const log = json(await request('/__requests')) as {
      requests: RecordedRequest[];
      maxConcurrentByUser: Record<string, number>;
    };
    expect(log.requests).toHaveLength(3);
    expect(log.requests[0]).toMatchObject({
      path: '/slow',
      host: 'upstream.mock.dotpane.com',
      remoteAddress: '127.0.0.1',
    });
    expect(log.maxConcurrentByUser['u1']).toBe(3);
  });
});
