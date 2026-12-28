// SEC-17 against the real server: a production build under `next start` (TC-HDR-004), `next dev`
// (TC-HDR-005), and the production bundles and CSP free of third parties and test hooks
// (TC-HDR-007). The build runs here (turbo, so workspace dependencies are built first).
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { buildRuntimeAssets } from '@dotpane/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCsp, sec17Csp } from './spec.ts';

const WEB = new URL('../..', import.meta.url).pathname;
const ROOT = join(WEB, '../..');
const NEXT_BIN = createRequire(join(WEB, 'package.json')).resolve('next/dist/bin/next');
const USERCONTENT = 'http://127.0.0.1:4100';
const SESSION = '__Host-dp_session=not-a-real-session';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === 'string') reject(new Error('no port'));
        else resolve(address.port);
      });
    });
  });
}

interface Server {
  url: string;
  process: ChildProcess;
  output: () => string;
}

async function startNext(mode: 'start' | 'dev'): Promise<Server> {
  const port = await freePort();
  const url = `http://127.0.0.1:${String(port)}`;
  let output = '';
  const child = spawn(process.execPath, [NEXT_BIN, mode, '--port', String(port)], {
    cwd: WEB,
    env: {
      PATH: process.env['PATH'],
      HOME: process.env['HOME'],
      NODE_ENV: mode === 'dev' ? 'development' : 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      APP_ORIGIN: url,
      USERCONTENT_ORIGIN: USERCONTENT,
      API_INTERNAL_URL: 'http://127.0.0.1:9',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d: Buffer) => (output += d.toString()));
  child.stderr.on('data', (d: Buffer) => (output += d.toString()));
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`next ${mode} exited:\n${output}`);
    try {
      await fetch(`${url}/sign-in`);
      return { url, process: child, output: () => output };
    } catch {
      if (Date.now() > deadline) throw new Error(`next ${mode} did not start:\n${output}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

function stop(server: Server | undefined): Promise<void> {
  const child = server?.process;
  if (child?.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => {
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function get(base: string, path: string, cookie?: string) {
  const res = await fetch(`${base}${path}`, {
    redirect: 'manual',
    headers: cookie === undefined ? {} : { cookie },
  });
  return { res, html: await res.text() };
}

const nonceOf = (csp: string | null) => /'nonce-([A-Za-z0-9_-]+)'/.exec(csp ?? '')?.[1] ?? '';

/** Every <script> tag in the page and whether it carries `nonce`. */
const scripts = (html: string) => html.match(/<script\b[^>]*>/g) ?? [];

let prod!: Server;
let dev: Server | undefined;

beforeAll(async () => {
  execFileSync('pnpm', ['turbo', 'run', 'build', '--filter=@dotpane/web...'], {
    cwd: ROOT,
    stdio: 'pipe',
  });
  prod = await startNext('start');
}, 300_000);

afterAll(async () => {
  await stop(prod);
  await stop(dev);
});

const PAGES: [string, string | undefined][] = [
  ['/sign-in', undefined],
  ['/sign-in?error=invite_required', undefined],
  ['/', SESSION],
  ['/account', SESSION],
  ['/account/details', SESSION],
  ['/account/plan', SESSION],
  ['/c/01930000-0000-7000-8000-000000000001', SESSION],
  ['/panes/01930000-0000-7000-8000-000000000001', SESSION],
  ['/panes', SESSION],
  ['/keys', SESSION],
  ['/keys?create=GITHUB_TOKEN', SESSION],
  ['/usage', SESSION],
  ['/no-such-page', SESSION],
];

describe('TC-HDR-004 web CSP in production (SEC-17)', () => {
  it.each(PAGES)(
    '%s: exact CSP, fresh nonce per request, every script carries it',
    async (path, cookie) => {
      const base = prod.url;
      const nonces: string[] = [];
      for (let i = 0; i < 2; i++) {
        const { res, html } = await get(base, path, cookie);
        expect([200, 404]).toContain(res.status);
        const csp = res.headers.get('content-security-policy');
        const nonce = nonceOf(csp);
        expect(nonce.length, 'nonce in CSP, ≥ 128 bits base64url').toBeGreaterThanOrEqual(22);
        expect(csp).toBe(sec17Csp(USERCONTENT, nonce));
        const tags = scripts(html);
        expect(tags.length).toBeGreaterThan(0);
        for (const tag of tags) expect(tag).toContain(`nonce="${nonce}"`);
        expect(res.headers.get('strict-transport-security')).toBe(
          'max-age=63072000; includeSubDomains',
        );
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
        expect(res.headers.get('x-powered-by')).toBeNull();
        nonces.push(nonce);
      }
      expect(nonces[0]).not.toBe(nonces[1]);
    },
  );

  it('signed-out page requests redirect to /sign-in, with the static headers', async () => {
    const { res } = await get(prod.url, '/account');
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location') ?? '', 'http://x').pathname).toBe('/sign-in');
    expect(res.headers.get('strict-transport-security')).not.toBeNull();
  });

  it('static assets carry HSTS and nosniff', async () => {
    const { html } = await get(prod.url, '/sign-in');
    const asset = /\/_next\/static\/[^"]+\.js/.exec(html)?.[0] ?? '';
    expect(asset).not.toBe('');
    const res = await fetch(`${prod.url}${asset}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('strict-transport-security')).not.toBeNull();
  });
});

describe('TC-HDR-005 development relaxes connect-src only (SEC-17)', () => {
  it('next dev: same directives as production except connect-src', async () => {
    dev = await startNext('dev');
    const { res: devRes, html } = await get(dev.url, '/sign-in');
    const { res: prodRes } = await get(prod.url, '/sign-in');
    const devCsp = parseCsp(devRes.headers.get('content-security-policy') ?? '');
    const prodCsp = parseCsp(prodRes.headers.get('content-security-policy') ?? '');
    expect(devCsp.map(([name]) => name)).toEqual(prodCsp.map(([name]) => name));
    const differing = devCsp
      .filter(([name, value], i) => {
        const other = prodCsp[i]?.[1] ?? '';
        // the nonce differs per request by design
        return name === 'script-src'
          ? value.replace(/'nonce-[^']+'/, '') !== other.replace(/'nonce-[^']+'/, '')
          : value !== other;
      })
      .map(([name]) => name);
    expect(differing).toEqual(['connect-src']);
    const nonce = nonceOf(devRes.headers.get('content-security-policy'));
    for (const tag of scripts(html)) expect(tag).toContain(`nonce="${nonce}"`);
  }, 120_000);
});

describe('TC-HDR-007 no third-party origins or test hooks in production', () => {
  const TEST_HOOKS = ['__dpTestEvents', 'NEXT_PUBLIC_DP_TEST', 'EGRESS_TEST_'];
  const ANALYTICS =
    /googletagmanager\.com|google-analytics\.com|segment\.(?:io|com)|mixpanel|posthog|amplitude\.com|hotjar|plausible\.io|_vercel\/insights|@vercel\/analytics/i;

  function files(dir: string, pattern: RegExp): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return files(path, pattern);
      return pattern.test(e.name) ? [path] : [];
    });
  }

  it('the production CSP names no host but the usercontent origin', async () => {
    const { res } = await get(prod.url, '/sign-in');
    const sources = parseCsp(res.headers.get('content-security-policy') ?? '').flatMap(
      ([, value]) => value.split(' '),
    );
    const hosts = sources.filter(
      (s) => !/^'[^']+'$/.test(s) && !['data:', 'blob:', 'https:'].includes(s),
    );
    expect([...new Set(hosts)]).toEqual([USERCONTENT]);
  });

  it('web (client and server), sdk and usercontent bundles have no test hooks or analytics', async () => {
    const bundles: [string, string][] = [
      ...files(join(WEB, '.next/static'), /\.js$/),
      ...files(join(WEB, '.next/server'), /\.js$/),
      ...files(join(ROOT, 'apps/usercontent/src'), /^(?!.*\.test\.ts$).*\.ts$/),
    ].map((path) => [path, readFileSync(path, 'utf8')]);
    const runtime = await buildRuntimeAssets();
    bundles.push(['sdk.js', runtime.sdkJs], ['frame.html', runtime.frameHtml]);
    expect(bundles.length).toBeGreaterThan(10);
    const found = bundles.flatMap(([path, text]) => [
      ...TEST_HOOKS.filter((hook) => text.includes(hook)).map((hook) => `${path}: ${hook}`),
      ...(ANALYTICS.test(text) ? [`${path}: analytics`] : []),
    ]);
    expect(found).toEqual([]);
  });
});
