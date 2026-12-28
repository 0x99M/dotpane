// Builds src/data/gallery.json from packages/gallery (SITE-P20, SITE-P21, OQ-99): what the site
// shows about each Gallery pane, without its code. Used by scripts/gallery-sync.ts, and by
// gallery.test.ts to check the committed data and pictures are current. Node only (reads files).
import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { categoryOf } from './gallery-categories.ts';
import type { GalleryData, GalleryPair, GalleryVersion } from './gallery-types.ts';

/** Bump when the rendering below changes, so every picture is made again. */
export const RENDER_VERSION = '2';
/** One grid column and one row in CSS pixels, and the gap between them, as on a canvas. */
export const COL = 96;
export const ROW = 64;
export const GAP = 12;

const REPO = new URL('../../../../', import.meta.url);
export const PANES = new URL('packages/gallery/panes/', REPO);
export const FIXTURES = new URL('packages/gallery/fixtures/', REPO);
export const DATA = new URL('../data/gallery.json', import.meta.url);
export const IMAGES = new URL('../../public/gallery/', import.meta.url);

const PANE_FILES = ['index.html', 'style.css', 'component.js', 'manifest.json', 'gallery.json'];

export interface Manifest {
  name: string;
  description: string;
  size: { default: [number, number] };
  props?: Record<string, { label?: string; default?: unknown }>;
  secrets?: Record<string, { label?: string }>;
  network?: string[];
}

interface Meta {
  order: number;
  plan?: 'pro' | 'max';
  extends?: string;
  summary: string;
  note?: string;
  /** LR-89: a teaching example the app's Gallery leaves out. */
  example?: true;
  tags: string[];
  refresh: string | null;
  steps: { head: string; text: string }[];
}

/**
 * A change detector, not a security hash (Node crypto is @dotpane/crypto's alone, TDD §3): two
 * 32-bit FNV-1a sums with different seeds over the bytes.
 */
class Fingerprint {
  private a = 0x811c9dc5;
  private b = 0x01000193 ^ 0x5bd1e995;
  update(data: string | Uint8Array): this {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    let { a, b } = this;
    for (const byte of bytes) {
      a = Math.imul(a ^ byte, 0x01000193);
      b = Math.imul(b ^ byte, 0x01000193) ^ (b >>> 15);
    }
    this.a = a;
    this.b = b;
    return this;
  }
  hex(): string {
    return [this.a, this.b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  }
}

/** What a pane's picture is made from: its files, its fixture and the renderer. */
export function shotHash(slug: string): string {
  const hash = new Fingerprint().update(`render ${RENDER_VERSION}\n`);
  for (const file of PANE_FILES) {
    hash.update(`${file}\n`);
    hash.update(readFileSync(new URL(`${slug}/${file}`, PANES)));
  }
  const fixture = new URL(`${slug}.json`, FIXTURES);
  hash.update('fixture\n');
  if (existsSync(fixture)) hash.update(readFileSync(fixture));
  return hash.hex();
}

export function readJson(url: URL): unknown {
  return JSON.parse(readFileSync(url, 'utf8'));
}

function version(slug: string): GalleryVersion {
  const manifest = readJson(new URL(`${slug}/manifest.json`, PANES)) as Manifest;
  const meta = readJson(new URL(`${slug}/gallery.json`, PANES)) as Meta;
  const secrets = Object.values(manifest.secrets ?? {});
  const hosts = manifest.network ?? [];
  const [cols, rows] = manifest.size.default;
  return {
    slug,
    name: manifest.name,
    description: manifest.description,
    summary: meta.summary,
    note: meta.note ?? null,
    example: meta.example === true,
    refresh: meta.refresh,
    steps: meta.steps,
    size: [cols, rows],
    hosts,
    keys: secrets.map((s) => s.label ?? 'A key'),
    settings: Object.values(manifest.props ?? {}).flatMap((p) =>
      p.label === undefined ? [] : [p.label],
    ),
    kind: secrets.length > 0 ? 'account' : hosts.length > 0 ? 'public' : 'none',
    freeKey: secrets.length > 0 && secrets.every((s) => /\bfree\b/i.test(s.label ?? '')),
    width: cols * COL + (cols - 1) * GAP,
    height: rows * ROW + (rows - 1) * GAP,
    shot: shotHash(slug),
  };
}

/**
 * The day the wording of the pane page itself last changed (LR-84). No pane's page is dated
 * earlier. Change it when src/pages/gallery/[slug].astro's own text changes; its list of related
 * panes is navigation and doesn't count.
 */
export const PAGE_TEXT_SINCE = '2026-11-22';

const versionText = (v: GalleryVersion) => [
  v.name,
  v.description,
  v.summary,
  v.note,
  v.example,
  v.refresh,
  v.steps,
  v.size,
  v.hosts,
  v.keys,
  v.settings,
];

/** What a visitor reads on a pane's own page; when it changes, so does the page's date. */
export function pageText(p: Omit<GalleryPair, 'updated'>): string {
  return JSON.stringify([versionText(p), p.category, p.max === null ? null : versionText(p.max)]);
}

/** The page's date: the previous one while its text is the same, else today. */
export function updatedOn(
  p: Omit<GalleryPair, 'updated'>,
  previous: GalleryPair | undefined,
  today: string,
): string {
  if (previous !== undefined && pageText(previous) === pageText(p)) return previous.updated;
  return today > PAGE_TEXT_SINCE ? today : PAGE_TEXT_SINCE;
}

/** The committed data, which `buildData` takes each page's date from. */
function committed(): Map<string, GalleryPair> {
  if (!existsSync(DATA)) return new Map();
  return new Map((readJson(DATA) as GalleryData).panes.map((p) => [p.slug, p]));
}

export function buildData(today = new Date().toISOString().slice(0, 10)): GalleryData {
  const previous = committed();
  const slugs = readdirSync(PANES, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const metas = new Map(
    slugs.map((s) => [s, readJson(new URL(`${s}/gallery.json`, PANES)) as Meta]),
  );
  const maxOf = new Map<string, string>();
  for (const [slug, meta] of metas)
    if (meta.plan === 'max' && meta.extends !== undefined) maxOf.set(meta.extends, slug);
  const pairs: GalleryPair[] = slugs
    .flatMap((slug) => {
      const meta = metas.get(slug);
      return meta === undefined || meta.plan === 'max' ? [] : [{ slug, meta }];
    })
    .map(({ slug, meta }) => {
      const pro = version(slug);
      const maxSlug = maxOf.get(slug);
      const pair = {
        ...pro,
        order: meta.order,
        tags: meta.tags,
        category: categoryOf(slug, meta.tags, pro.hosts.length > 0),
        max: maxSlug === undefined ? null : version(maxSlug),
      };
      return { ...pair, updated: updatedOn(pair, previous.get(slug), today) };
    })
    .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
  return { panes: pairs };
}
