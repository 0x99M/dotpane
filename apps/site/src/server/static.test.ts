import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CHECKOUT_CSP,
  CSP,
  HOME_CSP,
  cacheControl,
  cspFor,
  decide,
  MOVED,
  PADDLE_PATHS,
  resolveFile,
  startServer,
  WALL_WINDOW_ORIGIN,
} from './static.ts';
import { APP_URL, PADDLE_PAGES } from '../lib/site.ts';

/** fetch() cannot set Host, so one-host tests use node:http. */
function get(
  base: string,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; location: string | undefined }> {
  return new Promise((ok, fail) => {
    const req = request(`${base}${path}`, { headers }, (res) => {
      res.resume();
      ok({ status: res.statusCode ?? 0, location: res.headers.location });
    });
    req.on('error', fail);
    req.end();
  });
}

let root: string;
let outside: string;

beforeAll(() => {
  const base = mkdtempSync(join(tmpdir(), 'dp-site-'));
  root = join(base, 'dist');
  outside = join(base, 'secret.html');
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(root, '_assets'));
  writeFileSync(join(root, 'index.html'), 'home');
  writeFileSync(join(root, '404.html'), 'not found');
  writeFileSync(join(root, 'pricing.html'), 'pricing');
  writeFileSync(join(root, 'checkout.html'), 'checkout');
  writeFileSync(join(root, 'docs', 'dash-fetch.html'), 'docs');
  writeFileSync(join(root, 'long.html'), `<p>${'Dotpane panes. '.repeat(400)}</p>`);
  writeFileSync(join(root, '_assets', 'a.css'), 'body{}');
  writeFileSync(outside, 'secret');
});

afterAll(() => {
  rmSync(join(root, '..'), { recursive: true, force: true });
});

describe('resolveFile', () => {
  it('maps clean addresses to built files', async () => {
    expect(await resolveFile(root, '/')).toBe(join(root, 'index.html'));
    expect(await resolveFile(root, '/pricing')).toBe(join(root, 'pricing.html'));
    expect(await resolveFile(root, '/docs/dash-fetch')).toBe(join(root, 'docs', 'dash-fetch.html'));
    expect(await resolveFile(root, '/_assets/a.css')).toBe(join(root, '_assets', 'a.css'));
  });

  it('TC-SITE-016 never resolves outside the build directory', async () => {
    for (const p of [
      '/../secret',
      '/..%2fsecret',
      '/%2e%2e/secret.html',
      '/docs/../../secret',
      '/..\\secret',
      '/%00',
      '/%E0%A4%A',
    ]) {
      expect(await resolveFile(root, p)).toBeUndefined();
    }
  });

  it('TC-SITE-008 gives unknown addresses, /404 and /index nothing', async () => {
    expect(await resolveFile(root, '/panes')).toBeUndefined();
    expect(await resolveFile(root, '/404')).toBeUndefined();
    expect(await resolveFile(root, '/index')).toBeUndefined();
    expect(await resolveFile(root, '/pricing.html')).toBe(join(root, 'pricing.html'));
  });
});

describe('decide', () => {
  const host = 'dotpane.com';

  it('TC-SITE-006 sends www, http and trailing slashes to https://dotpane.com in one hop', () => {
    expect(decide({ host: 'www.dotpane.com', proto: 'http', url: '/pricing/?a=1' }, host)).toEqual({
      kind: 'redirect',
      location: 'https://dotpane.com/pricing?a=1',
    });
    expect(decide({ host: 'WWW.dotpane.com:443', proto: 'https', url: '/' }, host)).toEqual({
      kind: 'redirect',
      location: 'https://dotpane.com/',
    });
    expect(decide({ host: 'dotpane.com', proto: 'http', url: '/blog' }, host)).toEqual({
      kind: 'redirect',
      location: 'https://dotpane.com/blog',
    });
    expect(decide({ host: 'dotpane.com', proto: 'https', url: '/blog/' }, host)).toEqual({
      kind: 'redirect',
      location: 'https://dotpane.com/blog',
    });
    expect(decide({ host: 'dotpane.com', proto: 'https', url: '/blog' }, host)).toEqual({
      kind: 'serve',
      path: '/blog',
    });
  });

  it('TC-SITE-006 refuses the hosting provider’s default hostname but answers health checks', () => {
    expect(
      decide({ host: 'site-production.up.railway.app', proto: 'https', url: '/' }, host),
    ).toEqual({ kind: 'refuse' });
    expect(decide({ host: undefined, proto: undefined, url: '/' }, host)).toEqual({
      kind: 'refuse',
    });
    expect(
      decide({ host: 'healthcheck.railway.app', proto: 'http', url: '/healthz' }, host),
    ).toEqual({ kind: 'health' });
  });

  it('TC-SITE-006 a page that moved answers with its new address, in the same single hop', () => {
    // /docs/secrets became /docs/keys (OQ-116); the app's Keys page still links to the old one.
    expect(decide({ host: 'dotpane.com', proto: 'https', url: '/docs/secrets' }, host)).toEqual({
      kind: 'redirect',
      location: 'https://dotpane.com/docs/keys',
    });
    expect(
      decide({ host: 'www.dotpane.com', proto: 'http', url: '/docs/secrets/?from=app' }, host),
    ).toEqual({ kind: 'redirect', location: 'https://dotpane.com/docs/keys?from=app' });
    expect(decide({ host: '127.0.0.1:4329', proto: undefined, url: '/docs/secrets' })).toEqual({
      kind: 'redirect',
      location: '/docs/keys',
    });
    // The new address is served, and nothing else under the old one moves with it.
    expect(decide({ host: 'dotpane.com', proto: 'https', url: '/docs/keys' }, host)).toEqual({
      kind: 'serve',
      path: '/docs/keys',
    });
    expect(decide({ host: 'dotpane.com', proto: 'https', url: '/docs/secrets-x' }, host)).toEqual({
      kind: 'serve',
      path: '/docs/secrets-x',
    });
    // Every old address leads to a page that exists (checked against the build by check:metadata).
    expect(Object.values(MOVED).every((to) => !Object.hasOwn(MOVED, to))).toBe(true);
  });

  it('serves any host locally and only normalises the trailing slash', () => {
    expect(decide({ host: '127.0.0.1:4329', proto: undefined, url: '/pricing' })).toEqual({
      kind: 'serve',
      path: '/pricing',
    });
    expect(decide({ host: '127.0.0.1:4329', proto: undefined, url: '/pricing/?x' })).toEqual({
      kind: 'redirect',
      location: '/pricing?x',
    });
  });
});

describe('cacheControl', () => {
  it('caches hashed assets for a year and revalidates pages', () => {
    expect(cacheControl('/_assets/a.css')).toContain('immutable');
    expect(cacheControl('/pricing')).toContain('must-revalidate');
  });
});

describe('the server', () => {
  let server: Server;
  let base: string;
  let hosted: Server;
  let hostedBase: string;

  beforeAll(async () => {
    server = await startServer(root, 0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    hosted = await startServer(root, 0, { canonicalHost: 'dotpane.com' });
    hostedBase = `http://127.0.0.1:${(hosted.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.close();
    hosted.close();
  });

  it('TC-SITE-008 answers unknown and held-back addresses with the 404 page and status 404', async () => {
    for (const p of ['/panes', '/changelog', '/nope']) {
      const res = await fetch(base + p);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe('not found');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('serves pages with the CSP and security headers', async () => {
    const res = await fetch(`${base}/pricing`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('pricing');
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe(CSP);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('set-cookie')).toBeNull();
    const head = await fetch(`${base}/`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(405);
  });

  it('TC-SITE-021 widens the CSP for Paddle on /checkout and nowhere else', async () => {
    const checkout = await fetch(`${base}/checkout?txn=txn_01abcdefghij`);
    expect(checkout.status).toBe(200);
    expect(checkout.headers.get('content-security-policy')).toBe(CHECKOUT_CSP);
    expect(CHECKOUT_CSP).toContain("script-src 'self' https://cdn.paddle.com;");
    expect(CHECKOUT_CSP).toContain(
      'frame-src https://buy.paddle.com https://sandbox-buy.paddle.com;',
    );
    expect(CHECKOUT_CSP).toContain("frame-ancestors 'none'");
    for (const p of ['/pricing', '/nope', '/checkout/x', '/thank-you']) {
      const res = await fetch(base + p);
      expect(res.headers.get('content-security-policy'), p).toBe(CSP);
    }
    // The home page has its own, which is no wider for Paddle (TC-SITE-037).
    expect((await fetch(`${base}/`)).headers.get('content-security-policy')).toBe(HOME_CSP);
    expect(HOME_CSP).not.toContain('paddle');
    expect(CSP).not.toContain('paddle');
    expect(cspFor('/checkout')).toBe(CHECKOUT_CSP);
    expect(cspFor('/pay')).toBe(CHECKOUT_CSP);
    expect(cspFor('/pay/x')).toBe(CSP);
    // The server's list is the site's (static.ts imports nothing to stay small).
    expect(PADDLE_PATHS).toEqual(PADDLE_PAGES);
    expect(cspFor('/Checkout')).toBe(CSP);
    const redirect = await fetch(`${base}/checkout/`, { redirect: 'manual' });
    expect(redirect.headers.get('content-security-policy')).toBe(CSP);
  });

  it('TC-SITE-037 the home page alone may frame the app, and nothing else changes (SITE-07, OQ-147)', async () => {
    // One directive more than every other page: the frame, to the app's origin exactly.
    const plain = CSP.split('; ');
    const home = HOME_CSP.split('; ');
    expect(home.filter((d) => !plain.includes(d))).toEqual(['frame-src https://app.dotpane.com']);
    expect(plain.filter((d) => !home.includes(d))).toEqual([]);
    expect(WALL_WINDOW_ORIGIN).toBe(APP_URL);
    for (const directive of ["script-src 'self'", "connect-src 'self'", "frame-ancestors 'none'"])
      expect(home).toContain(directive);
    // Only `/` itself: the same file under another address, and pages beside it, get the plain one.
    expect(cspFor('/')).toBe(HOME_CSP);
    for (const p of ['/index', '/index.html', '/pricing', '/gallery', '//', '/?x', '']) {
      expect(cspFor(p), p).toBe(CSP);
    }
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toBe(HOME_CSP);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('TC-SITE-033 sends text compressed, with an ETag that answers 304 (LR-02)', async () => {
    const page = `<p>${'Dotpane panes. '.repeat(400)}</p>`;
    for (const [accept, encoding] of [
      ['br, gzip', 'br'],
      ['gzip', 'gzip'],
      ['', null],
    ] as const) {
      const res = await rawGet(`${base}/long`, { 'accept-encoding': accept });
      expect(res.headers['content-encoding'] ?? null, accept).toBe(encoding);
      expect(res.headers['vary']).toBe('Accept-Encoding');
      const text =
        encoding === 'br'
          ? brotliDecompressSync(res.body).toString()
          : encoding === 'gzip'
            ? gunzipSync(res.body).toString()
            : res.body.toString();
      expect(text).toBe(page);
      expect(res.body.length).toBeLessThan(encoding === null ? Infinity : page.length / 4);
    }
    const first = await fetch(`${base}/long`);
    const etag = first.headers.get('etag') ?? '';
    expect(etag).toMatch(/^"[0-9a-z]+-[0-9a-z]+"$/);
    const again = await fetch(`${base}/long`, { headers: { 'if-none-match': etag } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect((await fetch(`${base}/long`, { headers: { 'if-none-match': '"x"' } })).status).toBe(200);
  });

  it('TC-SITE-034 a path with dot segments is no address; the cache rule follows the file (LR-86)', async () => {
    // An encoded slash hides a dot segment from the address's own parsing: no address.
    for (const p of ['/_assets/..%2Fpricing', '/_assets/%2E%2E%2Fpricing', '/docs/.%2Fdash-fetch'])
      expect((await rawGet(base + p, {})).status, p).toBe(404);
    // A plain one is resolved first, and the page keeps its own rule, not /_assets/'s.
    const plain = await rawGet(`${base}/_assets/../pricing`, {});
    expect(plain.headers['cache-control']).not.toContain('immutable');
    expect((await fetch(`${base}/_assets/a.css`)).headers.get('cache-control')).toContain(
      'immutable',
    );
    expect((await fetch(`${base}/pricing`)).headers.get('cache-control')).toBe(
      'public, max-age=0, must-revalidate',
    );
  });

  it('redirects a trailing slash', async () => {
    const res = await fetch(`${base}/pricing/`, { redirect: 'manual' });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/pricing');
  });

  it('TC-SITE-006 applies the one-host rules when a host is configured', async () => {
    const www = await get(hostedBase, '/pricing', { host: 'www.dotpane.com' });
    expect(www.status).toBe(301);
    expect(www.location).toBe('https://dotpane.com/pricing');
    expect((await get(hostedBase, '/pricing', {})).status).toBe(421);
    expect((await get(hostedBase, '/healthz', {})).status).toBe(200);
    const ok = await get(hostedBase, '/pricing', {
      host: 'dotpane.com',
      'x-forwarded-proto': 'https',
    });
    expect(ok.status).toBe(200);
  });
});

/** A GET without fetch's own decompression or path normalisation. */
function rawGet(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; headers: Record<string, string | undefined>; body: Buffer }> {
  return new Promise((ok, fail) => {
    const u = new URL(url);
    const req = request(
      { host: u.hostname, port: u.port, path: url.slice(u.origin.length), headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          ok({
            status: res.statusCode ?? 0,
            headers: res.headers as Record<string, string | undefined>,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', fail);
    req.end();
  });
}
