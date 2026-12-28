// The public Gallery's data (SITE-16, OQ-99): current with packages/gallery, no pane code, and
// what the pages make of it within SITE.md's limits.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CATEGORIES, categorize, categoryOf, isCategory } from './gallery-categories.ts';
import { GALLERY_ABOUT } from '../data/gallery-about.ts';
import {
  DATA,
  IMAGES,
  PAGE_TEXT_SINCE,
  PANES,
  buildData,
  pageText,
  updatedOn,
} from './gallery-source.ts';
import type { GalleryPair } from './gallery-types.ts';
import {
  COUNTS,
  GALLERY,
  GALLERY_FIRST,
  GALLERY_SERVICE,
  LANDING_MAX,
  LANDING_SETS,
  landingVersion,
  listedOrder,
  moreThan,
  needBadge,
  paneDescription,
  paneTitle,
  relatedPanes,
  relatedness,
} from './gallery.ts';
import { DESCRIPTION_MAX, TITLE_MAX } from './site.ts';

const committed = readFileSync(DATA, 'utf8');
const versions = GALLERY.flatMap((p) => (p.max === null ? [p] : [p, p.max]));

describe('TC-SITE-024 the Gallery data and pictures are current and hold no code', () => {
  it('gallery.json is what gallery:sync makes from packages/gallery now', () => {
    // A failure here means a pane, its fixture or the renderer changed without
    // `pnpm --filter @dotpane/site gallery:sync`: the picture or the text is out of date.
    expect(JSON.parse(committed)).toEqual(buildData());
  });

  it('every Gallery pane is on the site, Max versions with the pane they extend', () => {
    const slugs = readdirSync(PANES, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    expect(versions.map((v) => v.slug).sort()).toEqual(slugs);
    expect(GALLERY.every((p) => p.max !== null)).toBe(true);
  });

  it('every version has a WebP picture and there are no others', () => {
    for (const v of versions) {
      const file = new URL(`${v.slug}.webp`, IMAGES);
      expect(existsSync(file), v.slug).toBe(true);
      const head = readFileSync(file).subarray(0, 12);
      expect(head.subarray(0, 4).toString('latin1'), v.slug).toBe('RIFF');
      expect(head.subarray(8, 12).toString('latin1'), v.slug).toBe('WEBP');
    }
    expect(readdirSync(IMAGES).sort()).toEqual(versions.map((v) => `${v.slug}.webp`).sort());
  });

  it('no line of any pane’s html, css or js is in the data', () => {
    // Every string in the data long enough to hold a line of code, with code's punctuation.
    const strings: string[] = [];
    const collect = (x: unknown): void => {
      if (typeof x === 'string') {
        if (x.length >= 40 && /[;{}<>=]/.test(x)) strings.push(x);
      } else if (Array.isArray(x)) x.forEach(collect);
      else if (typeof x === 'object' && x !== null) Object.values(x).forEach(collect);
    };
    collect(JSON.parse(committed));
    // Code lines by their first 20 characters, so each string is scanned once.
    const byStart = new Map<string, string[]>();
    for (const v of versions)
      for (const file of ['index.html', 'style.css', 'component.js']) {
        const text = readFileSync(new URL(`${v.slug}/${file}`, PANES), 'utf8');
        for (const line of text.split('\n')) {
          const t = line.trim();
          // Long, code-shaped lines only: short ones ("});", "<div>") say nothing.
          if (t.length < 40 || !/[;{}<>=]/.test(t)) continue;
          const key = t.slice(0, 20);
          byStart.set(key, [...(byStart.get(key) ?? []), t]);
        }
      }
    const found: string[] = [];
    for (const s of strings)
      for (let i = 0; i + 40 <= s.length; i++)
        for (const t of byStart.get(s.slice(i, i + 20)) ?? [])
          if (s.startsWith(t, i)) found.push(t);
    expect(found).toEqual([]);
    const keys = new Set<string>();
    const walk = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (typeof x === 'object' && x !== null)
        for (const [k, v] of Object.entries(x)) {
          keys.add(k);
          walk(v);
        }
    };
    walk(JSON.parse(committed));
    for (const key of ['html', 'css', 'js', 'files', 'manifest', 'code'])
      expect(keys).not.toContain(key);
  });
});

describe('TC-SITE-025 Gallery pages, badges and categories', () => {
  it('every pane page has a title and description within SITE-03', () => {
    for (const p of GALLERY) {
      expect(paneTitle(p).length, p.slug).toBeLessThanOrEqual(TITLE_MAX);
      expect(paneDescription(p).length, p.slug).toBeLessThanOrEqual(DESCRIPTION_MAX);
      expect(paneDescription(p).startsWith(p.summary), p.slug).toBe(true);
    }
  });

  it('a pane whose name leaves out its service is titled with the service first (LR-30)', () => {
    const slugs = new Set(GALLERY.map((p) => p.slug));
    for (const [slug, service] of Object.entries(GALLERY_SERVICE)) {
      expect(slugs.has(slug), slug).toBe(true);
      const pane = GALLERY.find((p) => p.slug === slug);
      expect(pane?.name.toLowerCase().includes(service.toLowerCase()), slug).toBe(false);
      expect(pane?.hosts.length, slug).toBeGreaterThan(0);
      expect(pane && paneTitle(pane).startsWith(`${service}: `), slug).toBe(true);
    }
    const issues = GALLERY.find((p) => p.slug === 'github-issues');
    expect(issues && paneTitle(issues)).toBe('GitHub: My issues pane — Dotpane Gallery');
    // A pane whose name has its service keeps its title.
    const stripe = GALLERY.find((p) => p.slug === 'stripe-balance');
    expect(stripe && paneTitle(stripe)).toBe('Stripe balance pane — Dotpane Gallery');
  });

  it('every pane has a category, and categories follow tags then overrides', () => {
    for (const p of GALLERY) expect(isCategory(p.category), p.slug).toBe(true);
    expect(categorize(['games', 'github'], true)).toBe('fun');
    expect(categorize(['github', 'devops'], true)).toBe('dev');
    expect(categorize(['tools', 'developer'], false)).toBe('tools');
    expect(categorize(['devops'], false)).toBe('ops');
    expect(categorize(['nothing-known'], true)).toBe('tools');
    expect(categoryOf('notion-database', ['devops'], true)).toBe('work');
    // Every category has panes, so no chip is empty.
    for (const c of Object.keys(CATEGORIES))
      expect(
        GALLERY.some((p) => p.category === c),
        c,
      ).toBe(true);
  });

  it('badges say what a pane needs', () => {
    const base = GALLERY[0];
    if (base === undefined) throw new Error('empty gallery');
    expect(needBadge({ ...base, kind: 'none', freeKey: false }).label).toBe('No setup');
    expect(needBadge({ ...base, kind: 'public', freeKey: false }).label).toBe('No key');
    expect(needBadge({ ...base, kind: 'account', freeKey: true }).label).toBe('Free key');
    expect(needBadge({ ...base, kind: 'account', freeKey: false }).label).toBe('Your key');
  });

  it('counts are taken from the data', () => {
    expect(COUNTS.panes).toBe(GALLERY.length);
    expect(COUNTS.noKey).toBe(GALLERY.filter((p) => p.kind !== 'account').length);
    expect(moreThan(417)).toBe('more than 400');
    expect(moreThan(400)).toBe('400');
  });

  it('the home page’s sets and examples name real panes', () => {
    for (const set of LANDING_SETS)
      for (const slug of set.slugs) expect(() => landingVersion(slug), slug).not.toThrow();
    for (const s of LANDING_MAX)
      expect(GALLERY.find((p) => p.slug === s.slug)?.max, s.slug).not.toBeNull();
    // LandingGallery.astro's CSS names each set's id.
    const css = readFileSync(
      new URL('../components/landing/LandingGallery.astro', import.meta.url),
      'utf8',
    );
    for (const set of LANDING_SETS)
      expect(css).toContain(`#lg-${set.id}:checked) .lg-set-${set.id}`);
    for (const s of LANDING_MAX) expect(css).toContain(`#lgm-${s.id}:checked) .lg-spot-${s.id}`);
  });

  it('/gallery lists every pane once, the chosen ones first and placeholder-API panes last', () => {
    const listed = listedOrder();
    expect(new Set(listed.map((p) => p.slug)).size).toBe(GALLERY.length);
    expect(listed.slice(0, GALLERY_FIRST.length).map((p) => p.slug)).toEqual([...GALLERY_FIRST]);
    expect(listed.at(-1)?.hosts.some((h) => h.endsWith('example.com'))).toBe(true);
  });

  it('related panes are six others, the same service first, each sharing a host, a tag or the category', () => {
    const shares = (p: GalleryPair, r: GalleryPair) =>
      r.hosts.some((h) => p.hosts.includes(h)) ||
      r.tags.some((t) => p.tags.includes(t)) ||
      r.category === p.category;
    for (const p of GALLERY) {
      const related = relatedPanes(p);
      expect(related).toHaveLength(6);
      expect(new Set(related.map((r) => r.slug)).size).toBe(6);
      for (const r of related) {
        expect(r.slug).not.toBe(p.slug);
        expect(shares(p, r)).toBe(true);
      }
      const scores = related.map((r) => relatedness(p, r));
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    }
    // Every other pane that calls the same service, up to six, comes before anything else.
    const byPane = (slug: string) => GALLERY.find((p) => p.slug === slug);
    const stripe = byPane('stripe-balance');
    expect(stripe).toBeDefined();
    if (stripe === undefined) return;
    expect(
      relatedPanes(stripe)
        .slice(0, 3)
        .map((r) => r.slug)
        .sort(),
    ).toEqual(['stripe-invoices', 'stripe-payments', 'stripe-subscriptions']);
    const tv = byPane('tv-schedule');
    expect(tv === undefined ? undefined : relatedPanes(tv)[0]?.slug).toBe('anime-season');
  });
});

describe('TC-SITE-025 each Gallery page has its own date and its own notes (SITE-05)', () => {
  const day = /^\d{4}-\d{2}-\d{2}$/u;
  const today = new Date().toISOString().slice(0, 10);

  it('a page keeps its date while its text is the same, and is dated today when it changes', () => {
    const p = GALLERY[0];
    expect(p).toBeDefined();
    if (p === undefined) return;
    const pair: Omit<GalleryPair, 'updated'> & { updated?: string } = { ...p };
    delete pair.updated;
    expect(updatedOn(pair, p, '2027-01-05')).toBe(p.updated);
    const changed = { ...pair, summary: `${pair.summary} More.` };
    expect(pageText(changed)).not.toBe(pageText(pair));
    expect(updatedOn(changed, p, '2027-01-05')).toBe('2027-01-05');
    expect(updatedOn(pair, undefined, '2027-01-05')).toBe('2027-01-05');
    // A new date is never before the template's own wording.
    expect(updatedOn(pair, undefined, '2026-11-01')).toBe(PAGE_TEXT_SINCE);
    // The related list and the picture are not the page's text.
    expect(pageText({ ...pair, shot: 'x', order: 999, tags: ['other'] })).toBe(pageText(pair));
    for (const g of GALLERY) {
      expect(g.updated).toMatch(day);
      expect(g.updated >= PAGE_TEXT_SINCE && g.updated <= today).toBe(true);
    }
  });

  it('notes on a service belong to a real pane, are short, dated and sourced', () => {
    for (const [slug, a] of Object.entries(GALLERY_ABOUT)) {
      expect(GALLERY.some((p) => p.slug === slug)).toBe(true);
      expect(a.updated).toMatch(day);
      expect(a.updated >= PAGE_TEXT_SINCE && a.updated <= today).toBe(true);
      expect(a.heading.length).toBeGreaterThan(0);
      expect(a.heading.length).toBeLessThanOrEqual(80);
      expect(a.paragraphs.length).toBeGreaterThan(0);
      expect(a.paragraphs.length).toBeLessThanOrEqual(3);
      for (const t of a.paragraphs) {
        expect(t.length).toBeLessThanOrEqual(600);
        expect(t).not.toMatch(/[<>{}`]/u);
      }
      expect(a.sources.length).toBeGreaterThan(0);
      for (const src of a.sources) {
        expect(src.href).toMatch(/^https:\/\//u);
        expect(src.read).toMatch(day);
        expect(src.read <= a.updated).toBe(true);
      }
    }
  });
});
