// usercontent (SEC-07, SEC-08): exact runtime headers (TC-HDR-001/002), nothing else served
// (TC-HDR-003), and the production same-site boot guard (TC-CFG-003).
import {
  buildRuntimeAssets,
  type RuntimeAssets,
  runtimeBuildId,
  writeRuntimeAssets,
} from '@dotpane/sdk';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildUsercontent, type UsercontentApp } from './app.ts';
import { createLogger } from './logger.ts';
import { readPreviousRuntime } from './previous-runtime.ts';

const APP = 'https://app.test';
const UC = 'https://uc.test';

/** The headers block of TDD §6.2, with the origins substituted (the spec is the oracle). */
function specHeaders(): Record<string, string> {
  const tdd = readFileSync(new URL('../../../docs/TDD.md', import.meta.url), 'utf8');
  const section = tdd.slice(tdd.indexOf('### 6.2 usercontent responses'), tdd.indexOf('### 6.3'));
  const block = /```\n([\s\S]*?)```/.exec(section)?.[1] ?? '';
  const headers: Record<string, string> = {};
  let current = '';
  for (const raw of block.split('\n')) {
    const line = raw.replace(/\s+\(paths are versioned.*\)$/, '');
    const header = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (header !== null) {
      current = header[1]?.toLowerCase() ?? '';
      headers[current] = header[2] ?? '';
    } else if (line.trim() !== '') headers[current] = `${headers[current] ?? ''} ${line.trim()}`;
  }
  const csp = (headers['content-security-policy'] ?? '')
    .replaceAll('{USERCONTENT_ORIGIN}', UC)
    .replaceAll('{APP_ORIGIN}', APP)
    .split(';')
    .map((d) => d.trim().replace(/\s+/g, ' '))
    .filter((d) => d !== '')
    .join('; ');
  return { ...headers, 'content-security-policy': csp };
}

let assets: RuntimeAssets;
let app: UsercontentApp;
let port: number;

beforeAll(async () => {
  assets = await buildRuntimeAssets();
  app = buildUsercontent({
    config: { nodeEnv: 'test', port: 0, logLevel: 'silent', appOrigin: APP, usercontentOrigin: UC },
    logger: createLogger('silent'),
    assets,
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  port = (app.server.address() as AddressInfo).port;
}, 60_000);

afterAll(async () => {
  await app.close();
});

/** A raw request: the path is sent exactly as given, without client-side normalisation. */
function raw(
  method: string,
  path: string,
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
      });
    });
    req.on('error', reject);
    req.end(method === 'POST' ? 'x=1' : undefined);
  });
}

describe('runtime headers', () => {
  it('the spec block parses into the seven headers of TDD §6.2', () => {
    const spec = specHeaders();
    expect(Object.keys(spec).sort()).toEqual(
      [
        'cache-control',
        'content-security-policy',
        'cross-origin-resource-policy',
        'permissions-policy',
        'referrer-policy',
        'x-content-type-options',
      ].sort(),
    );
    expect(spec['content-security-policy']).toContain("connect-src 'none'");
    expect(spec['content-security-policy']).toContain(`frame-ancestors ${APP}`);
  });

  for (const [id, file, type, body] of [
    ['TC-HDR-001', 'frame.html', 'text/html', () => assets.frameHtml],
    ['TC-HDR-002', 'sdk.js', 'text/javascript', () => assets.sdkJs],
  ] as const) {
    it(`${id} ${file} carries exactly the TDD §6.2 headers and no cookie`, async () => {
      for (const method of ['GET', 'HEAD']) {
        const res = await raw(method, `/runtime/v1/${assets.buildId}/${file}`);
        expect(res.status).toBe(200);
        for (const [name, value] of Object.entries(specHeaders()))
          expect(res.headers[name], name).toBe(value);
        expect(String(res.headers['content-type']).split(';')[0]).toBe(type);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
        expect(res.body).toBe(method === 'GET' ? body() : '');
      }
    });
  }

  it('TC-HDR-008 a frame for a pane with `network` may connect to exactly those https hosts (SEC-27)', async () => {
    const b = assets.buildId;
    const csp = async (query: string) => {
      const res = await raw('GET', `/runtime/v1/${b}/frame.html${query}`);
      const header = res.headers['content-security-policy'];
      return { status: res.status, csp: typeof header === 'string' ? header : '' };
    };
    const spec = specHeaders()['content-security-policy'] ?? '';
    const ok = await csp('?net=api.coingecko.com,*.open-meteo.com');
    expect(ok.status).toBe(200);
    expect(ok.csp).toBe(
      spec.replace(
        "connect-src 'none'",
        'connect-src https://api.coingecko.com https://*.open-meteo.com',
      ),
    );
    // Everything else in the CSP stays as it is; no list, an empty one or sdk.js: none.
    for (const q of ['', '?net=']) expect((await csp(q)).csp).toBe(spec);
    // sdk.js takes no query at all (LR-55): refused, with the refusal's own headers.
    const sdk = await raw('GET', `/runtime/v1/${b}/sdk.js?net=api.coingecko.com`);
    expect(sdk.status).toBe(400);
    expect(sdk.headers['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    // A host the manifest itself would refuse makes the whole request fail.
    const tooMany = Array.from({ length: 21 }, (_, i) => `a${String(i)}.coingecko.com`).join(',');
    for (const bad of [
      '127.0.0.1',
      'localhost',
      'api.internal',
      'printer.local',
      'API.coingecko.com',
      'api.coingecko.com:8443',
      'api.coingecko.com/path',
      '*.com',
      '*.github.io',
      'a.*.coingecko.com',
      "api.coingecko.com 'unsafe-inline'",
      'api.coingecko.com;script-src *',
      tooMany,
    ]) {
      const res = await csp(`?net=${encodeURIComponent(bad)}`);
      expect(res.status, bad).toBe(400);
      expect(res.csp, bad).toBe("default-src 'none'; frame-ancestors 'none'");
    }
    expect((await csp('?net=a.coingecko.com&net=b.coingecko.com')).status).toBe(400);
  });

  it('TC-HDR-010 a frame asked for `pic=net` loads pictures only from its declared hosts (SEC-32)', async () => {
    const b = assets.buildId;
    const csp = async (query: string, file = 'frame.html') => {
      const res = await raw('GET', `/runtime/v1/${b}/${file}${query}`);
      const header = res.headers['content-security-policy'];
      return { status: res.status, csp: typeof header === 'string' ? header : '' };
    };
    const spec = specHeaders()['content-security-policy'] ?? '';
    expect(spec).toContain('img-src data: blob: https:;');
    // LR-13: the same frames run no inline script and nothing from the CDN (header rules 3).
    const OPEN_SCRIPTS = `script-src ${UC} 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net;`;
    const STRICT_SCRIPTS = `script-src ${UC} 'unsafe-eval';`;
    expect(spec).toContain(OPEN_SCRIPTS);

    // With hosts: pictures and connections go to exactly those, scripts come from usercontent
    // only, and nothing else changes.
    const both = await csp('?net=api.coingecko.com,*.open-meteo.com&pic=net');
    expect(both.status).toBe(200);
    expect(both.csp).toBe(
      spec
        .replace(OPEN_SCRIPTS, STRICT_SCRIPTS)
        .replace(
          'img-src data: blob: https:;',
          'img-src data: blob: https://api.coingecko.com https://*.open-meteo.com;',
        )
        .replace(
          "connect-src 'none'",
          'connect-src https://api.coingecko.com https://*.open-meteo.com',
        ),
    );
    // Without hosts: no picture from any other site at all.
    for (const q of ['?pic=net', '?net=&pic=net']) {
      const none = await csp(q);
      expect(none.status, q).toBe(200);
      expect(none.csp, q).toBe(
        spec
          .replace(OPEN_SCRIPTS, STRICT_SCRIPTS)
          .replace('img-src data: blob: https:;', 'img-src data: blob:;'),
      );
    }
    // Not asked for: any https address and the open scripts, as before (the user's own panes).
    expect((await csp('?net=api.coingecko.com')).csp).toContain('img-src data: blob: https:;');
    expect((await csp('?net=api.coingecko.com')).csp).toContain(OPEN_SCRIPTS);
    expect((await csp('')).csp).toBe(spec);
    // sdk.js never takes it: since LR-55 any query on it is refused.
    expect((await raw('GET', `/runtime/v1/${b}/sdk.js?pic=net`)).status).toBe(400);
    // Only that one value, once: a pane can't word its way to a wider policy.
    for (const bad of [
      '',
      'any',
      'https:',
      'NET',
      'net ',
      '*',
      'net;img-src *',
      "net 'unsafe-inline'",
    ]) {
      const res = await csp(`?net=api.coingecko.com&pic=${encodeURIComponent(bad)}`);
      expect(res.status, bad).toBe(400);
      expect(res.csp, bad).toBe("default-src 'none'; frame-ancestors 'none'");
    }
    expect((await csp('?pic=net&pic=net')).status).toBe(400);
    // Another name is not `pic`: refused, like any parameter the runtime doesn't know (LR-55),
    // so no later rule can meet an address an older server already answered.
    for (const q of ['?pic[]=net', '?net=a.example.com&v=2', '?t=1'])
      expect((await csp(q)).status, q).toBe(400);
  });

  it('TC-HDR-013 only a frame of the public canvas may have the public site above the app, and only where the site is named (OQ-147)', async () => {
    const SITE = 'https://site.test';
    const b = assets.buildId;
    const spec = specHeaders()['content-security-policy'] ?? '';
    expect(spec).toContain(`frame-ancestors ${APP}`);
    const REFUSED = "default-src 'none'; frame-ancestors 'none'";

    // No site configured (this file's server): the address is refused, never answered with the
    // app alone, so no browser keeps for a year an answer that leaves the site out.
    for (const q of ['?pic=net&in=site', '?in=site', '?net=&pic=net&in=site']) {
      const res = await raw('GET', `/runtime/v1/${b}/frame.html${q}`);
      expect(res.status, q).toBe(400);
      expect(res.headers['content-security-policy'], q).toBe(REFUSED);
      expect(res.headers['cache-control'], q).toBe('no-store');
    }

    const dir = pathToFileURL(`${mkdtempSync(join(tmpdir(), 'uc-site-'))}/`);
    writeFileSync(new URL('frame.html', dir), assets.frameHtml);
    writeFileSync(new URL('sdk.js', dir), `/* the build before */${assets.sdkJs}`);
    writeFileSync(new URL('header-rules', dir), '2\n');
    const previous = readPreviousRuntime(dir);
    const withSite = buildUsercontent({
      config: {
        nodeEnv: 'test',
        port: 0,
        logLevel: 'silent',
        appOrigin: APP,
        usercontentOrigin: UC,
        siteOrigin: SITE,
      },
      logger: createLogger('silent'),
      assets,
      previous,
    });
    try {
      const csp = async (query: string, file = 'frame.html', build = b) => {
        const res = await withSite.inject({
          method: 'GET',
          url: `/runtime/v1/${build}/${file}${query}`,
        });
        return { status: res.statusCode, csp: String(res.headers['content-security-policy']) };
      };
      // The public canvas's frame: no hosts, no pictures from elsewhere, the strict scripts, and
      // the app with the site above it. Nothing else differs from the spec's block.
      const wall = spec
        .replace(
          `script-src ${UC} 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net;`,
          `script-src ${UC} 'unsafe-eval';`,
        )
        .replace('img-src data: blob: https:;', 'img-src data: blob:;');
      for (const q of ['?pic=net&in=site', '?net=&pic=net&in=site']) {
        const res = await csp(q);
        expect(res.status, q).toBe(200);
        expect(res.csp, q).toBe(
          wall.replace(`frame-ancestors ${APP}`, `frame-ancestors ${APP} ${SITE}`),
        );
        expect(res.csp, q).toContain("connect-src 'none'");
      }
      // Naming the site changes no other address: every frame not asked for with `in=site`
      // keeps the app alone above it.
      expect((await csp('')).csp).toBe(spec);
      expect((await csp('?pic=net')).csp).toBe(wall);
      expect((await csp('?net=api.coingecko.com&pic=net')).csp).toContain(`frame-ancestors ${APP}`);
      expect((await csp('?net=api.coingecko.com&pic=net')).csp).not.toContain(SITE);
      expect((await csp('', 'sdk.js')).csp).toBe(spec);
      // Not a frame of the public canvas: a frame with hosts, or one with open pictures and
      // scripts (a user's own pane), is refused under the site.
      for (const q of [
        '?in=site',
        '?net=api.coingecko.com&in=site',
        '?net=api.coingecko.com&pic=net&in=site',
        '?net=*.open-meteo.com&pic=net&in=site',
      ]) {
        const res = await csp(q);
        expect(res.status, q).toBe(400);
        expect(res.csp, q).toBe(REFUSED);
      }
      // Only that one value, once; never on sdk.js; never a way to word in another origin.
      for (const bad of [
        '',
        'app',
        'SITE',
        'site ',
        '*',
        'https://evil.example',
        'site https://evil.example',
        'site; frame-ancestors *',
      ]) {
        const res = await csp(`?pic=net&in=${encodeURIComponent(bad)}`);
        expect(res.status, bad).toBe(400);
        expect(res.csp, bad).toBe(REFUSED);
      }
      expect((await csp('?pic=net&in=site&in=site')).status).toBe(400);
      expect((await csp('?pic=net&in[]=site')).status).toBe(400);
      expect((await csp('?in=site', 'sdk.js')).status).toBe(400);
      // A kept build served under older rules runs inline script in such a frame (LR-13), so it
      // is never the public canvas's frame under the site.
      expect(previous?.rules).toBe(2);
      expect((await csp('?pic=net', 'frame.html', previous?.buildId ?? '')).status).toBe(200);
      expect((await csp('?pic=net&in=site', 'frame.html', previous?.buildId ?? '')).status).toBe(
        400,
      );
    } finally {
      await withSite.close();
    }
  });

  it('TC-HDR-003 serves nothing else: other paths 404, other methods 405, no file outside the runtime', async () => {
    const b = assets.buildId;
    const notFound = [
      '/',
      '/runtime/v1/',
      `/runtime/v1/${b}/`,
      `/runtime/v1/${b}/dash.d.ts`,
      `/runtime/v1/${b}/runtime.json`,
      `/runtime/v1/${b}/constructor`,
      `/runtime/v1/${b}/__proto__`,
      '/runtime/v1/frame.html',
      '/runtime/v1/0000000000000000/frame.html',
      '/runtime/v2/frame.html',
      `/runtime/v2/${b}/frame.html`,
      '/runtime/v1/../../package.json',
      '/runtime/v1/x/%2e%2e/frame.html',
      `/runtime/v1/${b}/%2e%2e/%2e%2e/package.json`,
      `/runtime/v1/%2e%2e/frame.html`,
      '/package.json',
      '/src/main.ts',
      '/.env',
    ];
    for (const path of notFound) {
      const res = await raw('GET', path);
      expect(res.status, path).toBe(404);
      expect(res.body, path).toBe('');
      expect(res.headers['x-content-type-options'], path).toBe('nosniff');
      expect(res.headers['cache-control'], path).toBe('no-store');
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const res = await raw(method, `/runtime/v1/${b}/frame.html`);
      expect(res.status, method).toBe(405);
      expect(res.headers['allow']).toBe('GET, HEAD');
    }
    expect((await raw('POST', '/anything')).status).toBe(405);
    const malformed = await raw('GET', '/runtime/v1/%E0%A4%A/frame.html');
    expect([400, 404]).toContain(malformed.status);
    expect(malformed.body).not.toContain('%E0');
  });

  it('TC-HDR-009 the build before this one is served the same way; its id comes from its files (OQ-106)', async () => {
    const dir = pathToFileURL(`${mkdtempSync(join(tmpdir(), 'uc-prev-'))}/`);
    expect(readPreviousRuntime(dir)).toBeUndefined();
    const frameHtml = assets.frameHtml;
    const sdkJs = `/* the build before */${assets.sdkJs}`;
    writeFileSync(new URL('frame.html', dir), frameHtml);
    expect(readPreviousRuntime(dir)).toBeUndefined(); // both files or none
    writeFileSync(new URL('sdk.js', dir), sdkJs);
    // Without a header-rules file it was served under the rules from before LR-55 (1).
    const previous = readPreviousRuntime(dir);
    expect(previous).toEqual({
      buildId: runtimeBuildId(frameHtml, sdkJs, 1),
      frameHtml,
      sdkJs,
      rules: 1,
    });
    expect(previous?.buildId).not.toBe(assets.buildId);
    // With one, those rules are part of its id (LR-55).
    writeFileSync(new URL('header-rules', dir), '2\n');
    expect(readPreviousRuntime(dir)?.buildId).toBe(runtimeBuildId(frameHtml, sdkJs, 2));
    writeFileSync(new URL('header-rules', dir), '1\n');

    const both = buildUsercontent({
      config: {
        nodeEnv: 'test',
        port: 0,
        logLevel: 'silent',
        appOrigin: APP,
        usercontentOrigin: UC,
      },
      logger: createLogger('silent'),
      assets,
      previous,
    });
    try {
      for (const build of [assets.buildId, previous?.buildId ?? ''])
        for (const [file, body] of [
          ['frame.html', frameHtml],
          ['sdk.js', build === assets.buildId ? assets.sdkJs : sdkJs],
        ] as const) {
          const res = await both.inject({ method: 'GET', url: `/runtime/v1/${build}/${file}` });
          expect(res.statusCode, `${build}/${file}`).toBe(200);
          expect(res.body).toBe(body);
          for (const [name, value] of Object.entries(specHeaders()))
            expect(res.headers[name], name).toBe(value);
        }
      const net = await both.inject({
        method: 'GET',
        url: `/runtime/v1/${previous?.buildId ?? ''}/frame.html?net=api.coingecko.com`,
      });
      expect(net.headers['content-security-policy']).toContain(
        'connect-src https://api.coingecko.com',
      );
      // LR-13, LR-55: it keeps the rules it was served under, so its sdk.js (which runs pane code
      // as an inline script) still works for a pane someone else wrote; the current build is strict.
      const pic = (build: string) =>
        both.inject({
          method: 'GET',
          url: `/runtime/v1/${build}/frame.html?net=api.coingecko.com&pic=net`,
        });
      expect((await pic(previous?.buildId ?? '')).headers['content-security-policy']).toContain(
        "'unsafe-inline'",
      );
      expect((await pic(assets.buildId)).headers['content-security-policy']).toContain(
        `script-src ${UC} 'unsafe-eval';`,
      );
      // Any other build is still unknown, and so is the kept build's id in another place.
      for (const url of [
        '/runtime/v1/0000000000000000/sdk.js',
        `/runtime/v1/${previous?.buildId ?? ''}/dash.d.ts`,
      ])
        expect((await both.inject({ method: 'GET', url })).statusCode, url).toBe(404);
    } finally {
      await both.close();
    }
    // The kept build in the repository reads (or none is kept) without a mistake.
    const kept = readPreviousRuntime();
    expect(kept === undefined || /^[0-9a-f]{16}$/.test(kept.buildId)).toBe(true);
  });

  it('TC-HDR-012 Chart.js is served at its one fixed address, from the pinned package (LR-13)', async () => {
    const res = await raw('GET', '/vendor/chart.js@4.6.1/chart.umd.min.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toBe(
      readFileSync(
        new URL('../../../node_modules/chart.js/dist/chart.umd.min.js', import.meta.url),
        'utf8',
      ),
    );
    for (const path of [
      '/vendor/chart.js@4.6.1/chart.umd.min.js?x=1',
      '/vendor/chart.js@4.6.0/chart.umd.min.js',
      '/vendor/chart.js@4.6.1/chart.js',
      '/vendor/',
      '/vendor/chart.js@4.6.1/../../package.json',
    ])
      expect((await raw('GET', path)).status, path).not.toBe(200);
  });

  it('health is plain and uncached', async () => {
    const res = await raw('GET', '/healthz');
    expect([res.status, res.body, res.headers['cache-control']]).toEqual([200, 'ok', 'no-store']);
  });
});

describe('boot guard', () => {
  beforeAll(async () => {
    // main.ts serves the built runtime from packages/sdk/dist/runtime.
    writeRuntimeAssets(await buildRuntimeAssets());
  }, 60_000);

  function boot(
    env: Record<string, string>,
  ): Promise<{ code: number | null; stderr: string; stdout: string }> {
    return new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ['--conditions=@dotpane/source', new URL('./main.ts', import.meta.url).pathname],
        {
          env: { PATH: process.env['PATH'] ?? '', PORT: '0', LOG_LEVEL: 'info', ...env },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      let stdout = '';
      let stderr = '';
      let killed = false;
      child.stdout.on('data', (c: Buffer) => {
        stdout += c.toString();
        if (!killed && stdout.includes('runtime ready')) {
          killed = true;
          child.kill('SIGTERM');
        }
      });
      child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
      const timer = setTimeout(() => child.kill('SIGKILL'), 20_000);
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, stderr, stdout });
      });
    });
  }

  it('TC-CFG-003 production refuses a same-site usercontent origin, boots with a separate one, and dev boots on localhost', async () => {
    const sameSite = await boot({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.dotpane.com',
      USERCONTENT_ORIGIN: 'https://x.dotpane.com',
    });
    expect(sameSite.code).not.toBe(0);
    expect(sameSite.stderr).toContain(
      'USERCONTENT_ORIGIN must be a different registrable domain from APP_ORIGIN',
    );
    expect(sameSite.stderr).not.toContain('x.dotpane.com');

    const separate = await boot({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.dotpane.com',
      USERCONTENT_ORIGIN: 'https://dotpane-usercontent.com',
    });
    expect(separate.stdout).toContain('runtime ready');
    expect(separate.code).toBe(0);

    const dev = await boot({
      NODE_ENV: 'development',
      APP_ORIGIN: 'http://localhost:3000',
      USERCONTENT_ORIGIN: 'http://localhost:4100',
    });
    expect(dev.stdout).toContain('runtime ready');

    const localhostInProduction = await boot({
      NODE_ENV: 'production',
      APP_ORIGIN: 'http://localhost:3000',
      USERCONTENT_ORIGIN: 'http://127.0.0.1:4100',
    });
    expect(localhostInProduction.code).not.toBe(0);

    // OQ-147: the public site, where it is named, is https and not same-site with pane frames.
    for (const site of ['https://www.dotpane-usercontent.com', 'http://dotpane.com']) {
      const badSite = await boot({
        NODE_ENV: 'production',
        APP_ORIGIN: 'https://app.dotpane.com',
        USERCONTENT_ORIGIN: 'https://dotpane-usercontent.com',
        SITE_ORIGIN: site,
      });
      expect(badSite.code, site).not.toBe(0);
      expect(badSite.stderr, site).toContain('SITE_ORIGIN must be https');
      expect(badSite.stderr, site).not.toContain(site);
    }
    const withSite = await boot({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.dotpane.com',
      USERCONTENT_ORIGIN: 'https://dotpane-usercontent.com',
      SITE_ORIGIN: 'https://dotpane.com',
    });
    expect(withSite.stdout).toContain('runtime ready');
    expect(withSite.code).toBe(0);
  }, 150_000);

  it('a missing variable exits non-zero naming it', async () => {
    const missing = await boot({ NODE_ENV: 'production', APP_ORIGIN: 'https://app.dotpane.com' });
    expect(missing.code).not.toBe(0);
    expect(missing.stderr).toContain('USERCONTENT_ORIGIN is required');
  }, 30_000);
});
