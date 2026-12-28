// TC-GL-016: every Gallery pane runs. Each one is loaded into a fresh happy-dom window with a
// stand-in `dash`, the way the frame runtime loads it (html into #pane-root, css as a <style>,
// js as a module), and answered from its fixture file in fixtures/<slug>.json. The test fails
// if the code throws, calls a host its manifest doesn't list, writes a secret anywhere but a
// {{secrets.NAME}} placeholder, uses the browser's own network, or shows nothing.
import { isHostAllowed, isPublicSuffix } from '@dotpane/net-guard';
import {
  findBasicPlaceholders,
  findGooglePlaceholders,
  isGoogleApiHost,
  isGoogleScope,
  parseManifestText,
} from '@dotpane/shared';
import { Window as HappyWindow } from 'happy-dom';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { type GalleryPane, gallery, paneTemplates } from './index.ts';

const FIXTURES = new URL('../fixtures/', import.meta.url);

interface FixtureResponse {
  /** Every string here must appear in the request URL. */
  match: string[];
  method?: string;
  status?: number;
  headers?: Record<string, string>;
  json?: unknown;
  text?: string;
}

interface Fixture {
  props?: Record<string, unknown>;
  /** Stored values the pane finds in dash.storage on its first run. */
  storage?: Record<string, unknown>;
  responses?: FixtureResponse[];
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/**
 * Fixture files can name times relative to the test run, so they don't go stale:
 * "__AGO_5m__" (also s, h, d) is that long ago as an ISO time, "__IN_2d__" that far ahead,
 * and "__TODAY__" is today's date as YYYY-MM-DD. For APIs that send Unix seconds (Stripe),
 * the quoted string "__UNIX_AGO_5d__" (or "__UNIX_IN_2d__") becomes that time as a JSON number.
 */
function fixtureFor(slug: string, root: URL): Fixture {
  const file = new URL(`${slug}.json`, root);
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf8')
    .replace(
      /"__UNIX_(AGO|IN)_(\d+)([smhd])__"/gu,
      (_m, dir: string, n: string, unit: 's' | 'm' | 'h' | 'd') =>
        String(
          Math.floor((Date.now() + (dir === 'IN' ? 1 : -1) * Number(n) * UNIT_MS[unit]) / 1000),
        ),
    )
    .replace(
      /__(AGO|IN)_(\d+)([smhd])__/gu,
      (_m, dir: string, n: string, unit: 's' | 'm' | 'h' | 'd') =>
        new Date(Date.now() + (dir === 'IN' ? 1 : -1) * Number(n) * UNIT_MS[unit]).toISOString(),
    )
    .replaceAll('__TODAY__', new Date().toISOString().slice(0, 10));
  return JSON.parse(text) as Fixture;
}

function defaults(manifest: { props: Record<string, { default?: unknown }> }) {
  return Object.fromEntries(
    Object.entries(manifest.props)
      .filter(([, p]) => p.default !== undefined)
      .map(([k, p]) => [k, p.default]),
  );
}

const settle = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a run needs: a Gallery pane, or a template under its id. */
type Runnable = Pick<GalleryPane, 'slug' | 'files'>;

/**
 * LR-88: storage the way the frame host answers when the api is down: reads fail, and so do
 * saves over what didn't load. A pane must survive it (no uncaught error, which stops a pane).
 */
const storageDown = () => {
  const fail = (code: string) =>
    Promise.reject(Object.assign(new Error(`storage: ${code}`), { name: 'DashError', code }));
  return {
    get: () => fail('SERVICE_BUSY'),
    set: () => fail('STORAGE_NOT_LOADED'),
    remove: () => fail('STORAGE_NOT_LOADED'),
    keys: () => fail('SERVICE_BUSY'),
  };
};

async function run(
  pane: Runnable,
  fixtures: URL,
  options: { storageDown?: boolean; answerEvery?: number; clickLinks?: boolean } = {},
) {
  const parsed = parseManifestText(pane.files.manifest, { isPublicSuffix });
  if (!parsed.ok) throw new Error(`${pane.slug}: invalid manifest`);
  const manifest = parsed.value;
  const fixture = fixtureFor(pane.slug, fixtures);
  const errors: unknown[] = [];
  const calls: Call[] = [];
  const unanswered: string[] = [];
  const store = new Map<string, unknown>(Object.entries(fixture.storage ?? {}));

  const happy = new HappyWindow({
    url: 'https://uc.test/runtime/v1/b/frame.html',
    width: 480,
    height: 360,
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      disableJavaScriptFileLoading: true,
      navigator: { userAgent: 'dotpane-gallery-test' },
    },
  });
  const win = happy as unknown as Window & typeof globalThis;
  win.addEventListener('error', (e) => errors.push(e.error ?? e));
  win.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  // The browser's own network is closed to panes (connect-src 'none').
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'] as const)
    Object.defineProperty(win, name, {
      configurable: true,
      get() {
        errors.push(new Error(`${pane.slug} used ${name}; panes call out with dash.fetch`));
        return undefined;
      },
    });

  const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;
  const opened: string[] = [];
  const dash = {
    openLink: (url: string) => {
      opened.push(url);
      return Promise.resolve(true);
    },
    props: Object.freeze({ ...defaults(manifest), ...fixture.props }),
    onProps: () => () => undefined,
    onResize: (cb: (size: object) => void) => {
      setTimeout(() => {
        cb({
          cols: manifest.size.default[0],
          rows: manifest.size.default[1],
          width: 480,
          height: 360,
        });
      }, 0);
      return () => undefined;
    },
    on: () => () => undefined,
    emit: (event: string, payload?: unknown) => {
      if (typeof event !== 'string' || event.length > 64) errors.push(new Error('bad emit'));
      json(payload);
    },
    theme: Object.freeze({}),
    log: () => undefined,
    refresh: (seconds: number, fn: () => unknown) => {
      if (!(seconds >= 15))
        errors.push(new Error(`${pane.slug}: dash.refresh(${String(seconds)})`));
      void Promise.resolve()
        .then(fn)
        .catch((e: unknown) => errors.push(e));
      return () => undefined;
    },
    storage:
      options.storageDown === true
        ? storageDown()
        : {
            get: (key: string) =>
              Promise.resolve(store.has(key) ? json(store.get(key)) : undefined),
            set: (key: string, value: unknown) => {
              store.set(key, json(value));
              return Promise.resolve();
            },
            remove: (key: string) => {
              store.delete(key);
              return Promise.resolve();
            },
            keys: () => Promise.resolve([...store.keys()]),
          },
    fetch: (
      url: string,
      init: {
        method?: string;
        headers?: Record<string, string>;
        body?: unknown;
        cache?: number;
      } = {},
    ) => {
      const method = init.method ?? 'GET';
      calls.push({ url, method, headers: init.headers ?? {}, body: init.body });
      if (options.answerEvery !== undefined)
        return Promise.resolve(response(options.answerEvery, {}, '{"message":"refused"}'));
      const found = (fixture.responses ?? []).find(
        (r) => r.match.every((m) => url.includes(m)) && (r.method ?? 'GET') === method,
      );
      if (found === undefined) {
        unanswered.push(`${method} ${url}`);
        return Promise.resolve(response(404, {}, '{"message":"no fixture"}'));
      }
      const text = found.text ?? JSON.stringify(found.json ?? null);
      return Promise.resolve(response(found.status ?? 200, found.headers ?? {}, text));
    },
  };
  Object.defineProperty(win, 'dash', { value: Object.freeze(dash), enumerable: true });

  const doc = win.document;
  doc.body.innerHTML = '<div id="pane-root"></div>';
  const style = doc.createElement('style');
  style.textContent = pane.files.css;
  doc.head.append(style);
  const root = doc.getElementById('pane-root');
  if (root === null) throw new Error('no root');
  root.innerHTML = pane.files.html;
  const script = doc.createElement('script');
  script.type = 'module';
  script.textContent = pane.files.js;
  doc.body.append(script);

  // Real time, not waitUntilComplete: clocks and timers schedule themselves forever.
  await settle(300);
  const text = root.textContent.replace(/\s+/gu, ' ').trim();
  const visuals = root.querySelectorAll(
    'svg, canvas, img, input, button, [style*="background"]',
  ).length;
  // LR-90: what a click on the pane's first web link and first file link does.
  const clicked = { link: false, fileLink: false, fileShown: false };
  if (options.clickLinks === true) {
    const link = root.querySelector('a[href^="https://"]:not([download])');
    if (link !== null) {
      clicked.link = true;
      link.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    const file = root.querySelector('a[download][href^="data:"]');
    if (file !== null) {
      clicked.fileLink = true;
      file.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
      clicked.fileShown = doc.querySelector('[role="dialog"] textarea') !== null;
    }
    await settle(20);
  }
  await happy.happyDOM.abort();
  await happy.happyDOM.close();
  return { manifest, errors, calls, unanswered, text, visuals, fixture, opened, clicked };
}

/** The checks every pane runs through: no errors, something on screen, only its own hosts. */
async function expectRuns(pane: Runnable, fixtures: URL) {
  const { manifest, errors, calls, unanswered, text, visuals, fixture } = await run(pane, fixtures);
  expect(errors.map(String), 'errors while running').toEqual([]);
  // Something is on screen: words, or a drawing or control.
  expect(text.length + visuals, 'an empty pane').toBeGreaterThan(0);
  // Values that went wrong on the way to the screen.
  expect(text, 'undefined, NaN or [object Object] on screen').not.toMatch(
    /\bundefined\b|\bNaN\b|\[object Object\]/u,
  );
  const slots = Object.keys(manifest.secrets);
  for (const call of calls) {
    const host = new URL(call.url).hostname;
    expect(isHostAllowed(host, manifest.network), `${call.url} is not in network`).toBe(true);
    expect(new URL(call.url).protocol, call.url).toBe('https:');
    // Placeholders name declared slots only.
    const all = [
      call.url,
      ...Object.values(call.headers),
      typeof call.body === 'string' ? call.body : '',
    ];
    for (const part of all) {
      for (const m of part.matchAll(/\{\{secrets\.([A-Z][A-Z0-9_]*)\}\}/gu))
        expect(slots, `${call.url} uses an undeclared slot`).toContain(m[1]);
      for (const p of findBasicPlaceholders(part))
        expect(slots, `${call.url} uses an undeclared slot`).toEqual(
          expect.arrayContaining([p.user, p.password]),
        );
    }
    // FR-07.10: a Google token placeholder goes in a header, names a declared slot and a scope
    // Dotpane asks for, and is sent to a googleapis.com host.
    expect(findGooglePlaceholders(call.url), `${call.url} has a Google placeholder`).toEqual([]);
    for (const value of Object.values(call.headers))
      for (const p of findGooglePlaceholders(value)) {
        expect(slots, `${call.url} uses an undeclared slot`).toContain(p.slot);
        expect(isGoogleScope(p.scope), `${p.scope} is not a scope Dotpane asks for`).toBe(true);
        expect(isGoogleApiHost(host), `${host} is not a Google API host`).toBe(true);
      }
  }
  // TC-GL-025 (LR-64): a key the pane puts in the address or the body is marked so in its
  // manifest (`in`),
  // so the app can ask its owner first; a key only ever in a header has no mark.
  const outside = new Map<string, 'url' | 'body'>();
  for (const call of calls) {
    for (const m of call.url.matchAll(/\{\{secrets\.([A-Z][A-Z0-9_]*)\}\}/gu))
      outside.set(m[1] ?? '', 'url');
    if (typeof call.body === 'string')
      for (const m of call.body.matchAll(/\{\{secrets\.([A-Z][A-Z0-9_]*)\}\}/gu))
        if (!outside.has(m[1] ?? '')) outside.set(m[1] ?? '', 'body');
  }
  const marked = Object.fromEntries(
    Object.entries(manifest.secrets).flatMap(([slot, def]) =>
      def.in === undefined ? [] : [[slot, def.in]],
    ),
  );
  // A slot a run doesn't reach may be marked too (a third calendar nobody set up).
  expect(marked, 'secret slots marked `in` (LR-64)').toMatchObject(Object.fromEntries(outside));
  for (const [slot, where] of Object.entries(marked))
    expect(pane.files.js, `${slot} is marked \`in: ${where}\` but never used`).toContain(
      `{{secrets.${slot}}}`,
    );
  // A pane that calls out does so on its first run, and the fixture answers every call.
  const callsOut = manifest.network.length > 0;
  expect(callsOut && calls.length === 0, 'no dash.fetch on the first run').toBe(false);
  expect(callsOut && (fixture.responses?.length ?? 0) === 0, 'no fixture responses').toBe(false);
  expect(unanswered, 'calls the fixture does not answer').toEqual([]);
}

describe.concurrent('every Gallery pane runs (TC-GL-016)', () => {
  for (const pane of gallery())
    it(`${pane.slug} runs`, async () => {
      await expectRuns(pane, FIXTURES);
    });
});

describe.concurrent(
  'TC-STO-009 every Gallery pane that keeps data survives storage being down (LR-88)',
  () => {
    for (const pane of gallery().filter((p) => p.files.js.includes('dash.storage')))
      it(`${pane.slug} survives`, async () => {
        const { errors } = await run(pane, FIXTURES, { storageDown: true });
        expect(errors.map(String), 'errors while running with storage down').toEqual([]);
      });
  },
);

describe.concurrent('TC-GL-023 the first network panes say why a call failed (LR-89)', () => {
  const first = [
    'sortable-table',
    'stripe-balance',
    'github-pull-requests',
    'paddle-revenue',
    'traffic-by-source',
  ];
  for (const slug of first)
    it(`${slug} shows a refused key`, async () => {
      const pane = gallery().find((p) => p.slug === slug);
      if (pane === undefined) throw new Error(`no pane ${slug}`);
      const { errors, text } = await run(pane, FIXTURES, { answerEvery: 401 });
      expect(errors.map(String)).toEqual([]);
      expect(text).toMatch(/answered 401 — check the (key|token)/u);
    });
});

describe.concurrent('TC-GL-024 links and files in Gallery panes go through the app (LR-90)', () => {
  const uses = (p: GalleryPane, s: string) => p.files.js.includes(s) || p.files.html.includes(s);
  for (const pane of gallery().filter((p) => uses(p, '_blank') || uses(p, 'download')))
    it(`${pane.slug} opens links with dash.openLink and shows files to copy`, async () => {
      const { errors, opened, clicked } = await run(pane, FIXTURES, { clickLinks: true });
      expect(errors.map(String)).toEqual([]);
      // A click on a web link reaches dash.openLink; a file link shows its text.
      expect(opened, 'the link went to dash.openLink').toHaveLength(clicked.link ? 1 : 0);
      expect(clicked.fileShown, 'a file link shows its text').toBe(clicked.fileLink);
    });
});

describe.concurrent('every pane template runs (TC-MCP-014)', () => {
  const fixtures = new URL('templates/', FIXTURES);
  for (const template of paneTemplates())
    it(`${template.id} runs`, async () => {
      await expectRuns({ slug: template.id, files: template.files }, fixtures);
    });
});

function response(status: number, headers: Record<string, string>, body: string) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers,
    fromCache: false,
    text: () => Promise.resolve(body),
    json: () => Promise.resolve(JSON.parse(body) as unknown),
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(body).buffer),
  };
}
