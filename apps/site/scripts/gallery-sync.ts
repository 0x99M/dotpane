// `pnpm --filter @dotpane/site gallery:sync [--all]`: the public Gallery's data and pictures
// (SITE-P20, SITE-P21, OQ-99), from the app's Gallery in packages/gallery.
//
// For each Gallery pane it writes what the site shows into src/data/gallery.json (name,
// summary, steps, hosts, the labels of its secrets and settings) and a picture of the pane,
// public/gallery/<slug>.webp. The picture is the pane's own code, run in Chromium with its
// fixture file (packages/gallery/fixtures) answering dash.fetch, so it shows sample data and no
// real account. The code itself never leaves this script: neither file holds html, css or js.
//
// A pane is rendered again only when its files, its fixture or this renderer changed (`shot`
// is a hash of them; gallery.test.ts fails when one is out of date). `--all` renders every pane.
import { chromium, type Browser } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

import {
  DATA,
  FIXTURES,
  IMAGES,
  PANES,
  buildData,
  readJson,
  type Manifest,
} from '../src/lib/gallery-source.ts';
import type { GalleryData, GalleryVersion } from '../src/lib/gallery-types.ts';

const SCALE = 2;
const QUALITY = 0.82;
const SETTLE_MS = 1500;
const WORKERS = 6;

// ---- rendering --------------------------------------------------------------------------

const UNIT = { s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 } as const;

/** The fixture as TC-GL-016 reads it: relative times become times around now. */
function fixture(slug: string): Record<string, unknown> {
  const url = new URL(`${slug}.json`, FIXTURES);
  if (!existsSync(url)) return {};
  const ms = (dir: string, n: string, u: keyof typeof UNIT) =>
    Date.now() + (dir === 'IN' ? 1 : -1) * Number(n) * UNIT[u];
  const text = readFileSync(url, 'utf8')
    .replace(
      /"__UNIX_(AGO|IN)_(\d+)([smhd])__"/g,
      (_m, d: string, n: string, u: keyof typeof UNIT) => String(Math.floor(ms(d, n, u) / 1000)),
    )
    .replace(/__(AGO|IN)_(\d+)([smhd])__/g, (_m, d: string, n: string, u: keyof typeof UNIT) =>
      new Date(ms(d, n, u)).toISOString(),
    )
    .replaceAll('__TODAY__', new Date().toISOString().slice(0, 10));
  return JSON.parse(text) as Record<string, unknown>;
}

// A soft gradient for any image a pane shows: pictures from the internet stay out of the render.
const PICTURE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#e3f7a8"/><stop offset="0.55" stop-color="#cfd9f7"/><stop offset="1" stop-color="#d9ccff"/>
</linearGradient></defs><rect width="400" height="300" fill="url(#g)"/></svg>`;

async function render(browser: Browser, v: GalleryVersion): Promise<Buffer> {
  const read = (file: string) => readFileSync(new URL(`${v.slug}/${file}`, PANES), 'utf8');
  const manifest = JSON.parse(read('manifest.json')) as Manifest;
  const fx = fixture(v.slug);
  const props = {
    ...Object.fromEntries(
      Object.entries(manifest.props ?? {})
        .filter(([, p]) => p.default !== undefined)
        .map(([k, p]) => [k, p.default]),
    ),
    ...(fx['props'] as Record<string, unknown> | undefined),
  };
  const page = await browser.newPage({
    viewport: { width: v.width, height: v.height },
    deviceScaleFactor: SCALE,
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;height:100%}body{background:#fff;font-family:system-ui,sans-serif}#pane-root{height:100%}
</style><style>${read('style.css')}</style></head><body><div id="pane-root">${read('index.html')}</div></body></html>`;
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url === 'https://pane.test/')
        return route.fulfill({ contentType: 'text/html', body: html });
      if (route.request().resourceType() === 'image')
        return route.fulfill({ contentType: 'image/svg+xml', body: PICTURE_SVG });
      return route.abort();
    });
    await page.addInitScript(
      ([props, fx, size]) => {
        const f = fx as {
          storage?: Record<string, unknown>;
          responses?: Record<string, unknown>[];
        };
        const store = new Map(Object.entries(f.storage ?? {}));
        const clone = (x: unknown): unknown =>
          x === undefined ? undefined : JSON.parse(JSON.stringify(x));
        const respond = (status: number, headers: Record<string, string>, body: string) => ({
          ok: status >= 200 && status < 300,
          status,
          statusText: '',
          headers,
          fromCache: false,
          text: () => Promise.resolve(body),
          json: () => Promise.resolve(JSON.parse(body) as unknown),
          arrayBuffer: () => Promise.resolve(new TextEncoder().encode(body).buffer),
        });
        const [cols, rows, width, height] = size;
        Object.defineProperty(window, 'dash', {
          value: Object.freeze({
            props: Object.freeze(props),
            onProps: () => () => undefined,
            onResize: (cb: (s: object) => void) => {
              setTimeout(() => {
                cb({ cols, rows, width, height });
              }, 0);
              return () => undefined;
            },
            on: () => () => undefined,
            emit: () => undefined,
            theme: Object.freeze({}),
            log: () => undefined,
            refresh: (_s: number, fn: () => unknown) => {
              void Promise.resolve()
                .then(fn)
                .catch(() => undefined);
              return () => undefined;
            },
            storage: {
              get: (k: string) => Promise.resolve(store.has(k) ? clone(store.get(k)) : undefined),
              set: (k: string, x: unknown) => {
                store.set(k, clone(x));
                return Promise.resolve();
              },
              remove: (k: string) => {
                store.delete(k);
                return Promise.resolve();
              },
              keys: () => Promise.resolve([...store.keys()]),
            },
            fetch: (url: string, init: { method?: string } = {}) => {
              const method = init.method ?? 'GET';
              const r = (f.responses ?? []).find(
                (x) =>
                  (x['match'] as string[]).every((m) => url.includes(m)) &&
                  ((x['method'] as string | undefined) ?? 'GET') === method,
              );
              if (r === undefined)
                return Promise.resolve(respond(404, {}, '{"message":"no fixture"}'));
              const body = (r['text'] as string | undefined) ?? JSON.stringify(r['json'] ?? null);
              return Promise.resolve(
                respond(
                  (r['status'] as number | undefined) ?? 200,
                  (r['headers'] as Record<string, string> | undefined) ?? {},
                  body,
                ),
              );
            },
          }),
        });
      },
      [props, fx, [v.size[0], v.size[1], v.width, v.height]] as const,
    );
    await page.goto('https://pane.test/');
    await page.addScriptTag({ type: 'module', content: read('component.js') });
    await page.waitForTimeout(SETTLE_MS);
    if (errors.length > 0) throw new Error(errors.join('; '));
    const png = await page.screenshot({ type: 'png' });
    // Chromium encodes WebP itself, so no image library is needed.
    const webp = await page.evaluate(
      async ([b64, quality]) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d')?.drawImage(img, 0, 0);
        return canvas.toDataURL('image/webp', quality);
      },
      [png.toString('base64'), QUALITY] as const,
    );
    return Buffer.from(webp.replace(/^data:image\/webp;base64,/, ''), 'base64');
  } finally {
    await page.close();
  }
}

async function main(): Promise<void> {
  const all = process.argv.includes('--all');
  const data = buildData();
  const versions = data.panes.flatMap((p) => (p.max === null ? [p] : [p, p.max]));
  const old = existsSync(DATA) ? (readJson(DATA) as GalleryData) : { panes: [] };
  const oldShot = new Map(
    old.panes.flatMap((p) => (p.max === null ? [p] : [p, p.max])).map((v) => [v.slug, v.shot]),
  );
  mkdirSync(IMAGES, { recursive: true });
  const image = (slug: string) => new URL(`${slug}.webp`, IMAGES);
  const todo = versions.filter(
    (v) => all || oldShot.get(v.slug) !== v.shot || !existsSync(image(v.slug)),
  );

  const failed: string[] = [];
  if (todo.length > 0) {
    const browser = await chromium.launch();
    let next = 0;
    let done = 0;
    const worker = async () => {
      for (let v = todo[next++]; v !== undefined; v = todo[next++]) {
        try {
          writeFileSync(image(v.slug), await render(browser, v));
        } catch (e) {
          failed.push(`${v.slug}: ${e instanceof Error ? e.message : String(e)}`);
        }
        done += 1;
        if (done % 50 === 0) console.log(`  ${done}/${todo.length}`);
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));
    await browser.close();
  }

  // Pictures of panes that are gone.
  const keep = new Set(versions.map((v) => `${v.slug}.webp`));
  for (const file of readdirSync(IMAGES)) if (!keep.has(file)) rmSync(new URL(file, IMAGES));

  if (failed.length > 0) {
    for (const f of failed) console.error(`error: ${f}`);
    console.error(`gallery:sync: ${failed.length} panes did not render; gallery.json not written`);
    process.exit(1);
  }
  writeFileSync(DATA, `${JSON.stringify(data, null, 2)}\n`);
  console.log(
    `gallery:sync: ${data.panes.length} panes, ${versions.length} pictures, ${todo.length} rendered`,
  );
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) await main();
