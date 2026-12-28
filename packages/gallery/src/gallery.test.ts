// TC-GL-001, TC-GL-002, TC-GL-031: every Gallery pane is a pane the editor would accept, its Gallery data
// is complete, and the panes the public site also shows are the same code.
import { isPublicSuffix } from '@dotpane/net-guard';
import {
  checkCodeSize,
  findBasicPlaceholders,
  findGooglePlaceholders,
  parseManifestText,
} from '@dotpane/shared';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import {
  gallery,
  galleryIndex,
  galleryPane,
  loadGallery,
  loadTemplates,
  paneTemplates,
  readGalleryCode,
} from './index.ts';

const SITE_EXAMPLES = new URL('../../../apps/site/src/content/panes/', import.meta.url);

describe('the Gallery', () => {
  it('TC-GL-001 every pane loads with a manifest the api accepts and fits the limits', () => {
    const panes = gallery();
    expect(panes.length).toBeGreaterThanOrEqual(11);
    expect(new Set(panes.map((p) => p.slug)).size).toBe(panes.length);
    expect(new Set(panes.map((p) => p.order)).size).toBe(panes.length);
    for (const pane of panes) {
      const parsed = parseManifestText(pane.files.manifest, { isPublicSuffix });
      expect(parsed.ok ? [] : parsed.errors, pane.slug).toEqual([]);
      expect(checkCodeSize(pane.files), pane.slug).toEqual([]);
      expect(pane.files.html.trim(), pane.slug).not.toBe('');
      expect(pane.files.js.trim(), pane.slug).not.toBe('');
      if (!parsed.ok) continue;
      // A pane that calls out says how often, and one that never does says nothing.
      expect(pane.refresh === null, pane.slug).toBe(parsed.value.network.length === 0);
      // Secrets are written as placeholders; a literal key would be a bug in the gallery. A slot
      // may instead be one half of a Basic placeholder (FR-07.9), or the key file a Google token
      // is made with (FR-07.10).
      const basic = new Set([
        ...findBasicPlaceholders(pane.files.js).flatMap((p) => [p.user, p.password]),
        ...findGooglePlaceholders(pane.files.js).map((p) => p.slot),
      ]);
      const unused = Object.keys(parsed.value.secrets).filter(
        (slot) => !basic.has(slot) && !pane.files.js.includes(`{{secrets.${slot}}}`),
      );
      expect(unused, pane.slug).toEqual([]);
    }
  });

  it('TC-GL-017 a Max pane extends a Pro pane, and only Max panes extend one (OQ-88)', () => {
    const plans = new Map(gallery().map((p) => [p.slug, p.plan]));
    const pro = gallery().filter((p) => p.plan === 'pro');
    const max = gallery().filter((p) => p.plan === 'max');
    expect(pro.filter((p) => p.extends !== undefined).map((p) => p.slug)).toEqual([]);
    expect(max.length).toBeGreaterThan(0);
    // Each Max pane names a Pro pane: what it extends, and that pane's plan.
    expect(max.map((p) => [p.slug, plans.get(p.extends ?? '')])).toEqual(
      max.map((p) => [p.slug, 'pro']),
    );
    // Pro is the default when gallery.json says nothing.
    expect(galleryPane('clock')?.plan).toBe('pro');
  });

  it('TC-GL-001 the index is the gallery without its code, and the code reads back the same', () => {
    expect(galleryIndex().map((p) => p.slug)).toEqual(gallery().map((p) => p.slug));
    for (const pane of gallery()) {
      const entry = galleryIndex().find((p) => p.slug === pane.slug);
      expect(entry?.manifest, pane.slug).toBe(pane.files.manifest);
      expect(Object.keys(entry ?? {}), pane.slug).not.toContain('files');
      const { html, css, js } = pane.files;
      expect(readGalleryCode(pane.slug), pane.slug).toEqual({ html, css, js });
    }
    expect(() => readGalleryCode('../secrets')).toThrow(/not a valid slug/);
  });

  it('TC-GL-001 galleryPane finds a pane by slug, and nothing else', () => {
    expect(galleryPane('clock')?.files.manifest).toContain('"Clock"');
    expect(galleryPane('nope')).toBeUndefined();
    expect(galleryPane('__proto__')).toBeUndefined();
  });

  it('TC-GL-002 a pane the site also shows has the same four files as the site', () => {
    let shared = 0;
    for (const pane of gallery()) {
      const site = new URL(`${pane.slug}/`, SITE_EXAMPLES);
      let html: string;
      try {
        html = readFileSync(new URL('index.html', site), 'utf8');
      } catch {
        continue; // not on the site
      }
      shared += 1;
      expect(pane.files.html, pane.slug).toBe(html);
      expect(pane.files.css, pane.slug).toBe(readFileSync(new URL('style.css', site), 'utf8'));
      expect(pane.files.js, pane.slug).toBe(readFileSync(new URL('component.js', site), 'utf8'));
      expect(pane.files.manifest, pane.slug).toBe(
        readFileSync(new URL('manifest.json', site), 'utf8'),
      );
    }
    expect(shared).toBe(8);
  });
});

/**
 * TC-GL-031 (OQ-167): the panes' ink fills follow the theme. A fill written as the fixed ink colour
 * stays near-black on the app's dark surface, so it is written `var(--dash-text, #1a1c1f)`, with
 * its text `var(--dash-surface, #fff)`. These rules keep the fixed ink on purpose: a pane dark in
 * any theme, a game piece or "black" side, an ink mark on a fixed light colour (pale lime, a white
 * die), a card whose text stays light, a badge whose colour is set per line.
 */
const KEPT_DARK: Readonly<Record<string, readonly string[]>> = {
  'anime-season-max': ['.new'],
  'bill-splitter': ['.result'],
  checkers: ['.pc.p2', '.cpu::before'],
  'checkers-max': ['.pc.p2'],
  'chess-com-rating-max': ['.side.black'],
  'chmod-calculator-max': ['.cmds li'],
  'chore-rotation': ['.who.p2'],
  'cleaning-schedule': ['li.late .done-btn, li.today .done-btn'],
  'cleaning-schedule-max': ['li.late .done-btn, li.today .done-btn'],
  'clockify-today-max': ['#toggle'],
  'color-palette-max': [".lock[aria-pressed='true']"],
  'compound-interest': ['.hero'],
  'compound-interest-max': ['.cards > div:first-child'],
  'cricket-scores-max': ['.summary'],
  'db-departures': ['.badge'],
  'db-departures-max': ['.badge'],
  'deploy-log': ['.pane'],
  'deploy-log-max': ['.pane'],
  'dice-roller': ['.pips i.on'],
  'discount-calculator': ['.hero'],
  'discount-calculator-max': ['.cards > div:first-child'],
  'dots-and-boxes': ['.line.p2::before', '.box.p2', '.cpu::before'],
  'dots-and-boxes-max': ['.line.p2::before', '.box.p2', '.p2::before'],
  'envelope-budget': ['.bar span'],
  'fire-calculator': ['.hero'],
  'four-in-a-row': ['.hole.p2', '.cpu::before'],
  'four-in-a-row-max': ['.hole.p2'],
  'fuel-log': ['.hero'],
  'fuel-log-max': ['.cards > div:first-child'],
  gomoku: ['.pt.p2::after', '.cpu::before'],
  'gomoku-max': ['.pt.p2::after'],
  'hardcover-reading-max': ['.track i'],
  'league-table-maker-max': ['.form i.L'],
  'lichess-rating-max': ['.dot.black'],
  'loan-calculator': ['.result'],
  'loan-calculator-max': ['.cards div:first-child'],
  mancala: ['.score .cpu::before'],
  'mancala-max': ['.log .who.cpu'],
  'market-news-max': ['.count:not(:empty)'],
  'mine-grid-max': ['.chip'],
  'mortgage-affordability': ['.hero'],
  'mortgage-affordability-max': ['.cards > div:first-child'],
  'net-worth-tracker': ['.hero'],
  'net-worth-tracker-max': ['.cards > div:first-child'],
  'npm-latest-versions': ['.new'],
  'ns-trains': ['.badge'],
  'ns-trains-max': ['.badge'],
  'photo-frame': ['.pane'],
  'photo-frame-max': ['.pane'],
  'plant-watering': ['li.late .water, li.today .water'],
  'plant-watering-max': ['li.late .water, li.today .water'],
  'pocket-synth': ['.pane'],
  'pocket-synth-max': ['.pane', '.keys .black'],
  'pubmed-search-max': ['.count'],
  reversi: ['.disc.p2', '.cpu::before'],
  'reversi-max': ['.disc.p2', '.cpu::before, .moves .who.p2::before'],
  'salary-converter': ['.out li.from'],
  'salary-converter-max': ['.cards > div:first-child'],
  'savings-goals': ['.hero'],
  'savings-goals-max': ['.cards > div:first-child'],
  'sports-fixtures': ['.next'],
  'swiss-departures': ['.badge'],
  'swiss-departures-max': ['.badge'],
  'sydney-departures': ['.badge'],
  'sydney-departures-max': ['.badge'],
  'tournament-bracket': ['.hero'],
  'tournament-bracket-max': ['.hero'],
  'trip-budget': ['.hero'],
  'trip-budget-max': ['.cards > div:first-child'],
  'uk-carbon-intensity': ['.index.high, .index.very-high'],
  'uk-carbon-intensity-max': ['.index.high, .index.very-high'],
  'unit-price-compare': ['.hero'],
  'unit-price-compare-max': ['.pick.on', '.tag'],
};

/** The selectors of `css`'s rules that paint a background of the fixed ink colour. */
function fixedInkRules(css: string): string[] {
  const rules: string[] = [];
  for (const [, selector = '', body = ''] of css.matchAll(/([^{}]*)\{([^{}]*)\}/g))
    if (/(^|[;{\s])background(-color)?:\s*#1a1c1f\s*;/m.test(body))
      rules.push(
        selector
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .split(/\s+/)
          .join(' ')
          .trim(),
      );
  return rules;
}

describe('the Gallery in dark mode', () => {
  it('TC-GL-031 an ink fill follows the theme, except where it is kept on purpose (OQ-167)', () => {
    const found = Object.fromEntries(
      gallery()
        .map((p) => [p.slug, fixedInkRules(p.files.css)] as const)
        .filter(([, rules]) => rules.length > 0),
    );
    expect(found).toEqual(KEPT_DARK);
  });

  it('TC-GL-031 fixedInkRules finds a fixed fill and not a themed one', () => {
    expect(
      fixedInkRules(
        '.a {\n  background: #1a1c1f;\n}\n/* note */ .b:hover {\n  background-color: #1a1c1f;\n}\n.c {\n  background: var(--dash-text, #1a1c1f);\n}\n.d {\n  color: #1a1c1f;\n}\n',
      ),
    ).toEqual(['.a', '.b:hover']);
  });
});

describe('loadGallery', () => {
  let dir = '';
  afterEach(() => {
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
  });

  function write(slug: string, meta: object) {
    const pane = join(dir, slug);
    mkdirSync(pane, { recursive: true });
    for (const file of ['index.html', 'style.css', 'component.js'])
      writeFileSync(join(pane, file), 'x');
    writeFileSync(join(pane, 'manifest.json'), '{"name":"x"}');
    writeFileSync(join(pane, 'gallery.json'), JSON.stringify(meta));
  }
  const meta = (order: number) => ({
    order,
    summary: 'A pane.',
    tags: ['fun'],
    refresh: null,
    steps: [{ head: 'Do.', text: 'It does.' }],
  });
  const root = () => pathToFileURL(`${dir}/`);

  it('TC-GL-001 sorts by order and skips stray files', () => {
    dir = mkdtempSync(join(tmpdir(), 'dp-gallery-'));
    write('b', meta(1));
    write('a', meta(2));
    writeFileSync(join(dir, 'README'), 'not a pane');
    expect(loadGallery(root()).map((p) => p.slug)).toEqual(['b', 'a']);
  });

  it('TC-GL-001 refuses a bad slug or bad gallery.json instead of serving part of it', () => {
    dir = mkdtempSync(join(tmpdir(), 'dp-gallery-'));
    write('Bad_Slug', meta(1));
    expect(() => loadGallery(root())).toThrow(/not a valid slug/);
    rmSync(join(dir, 'Bad_Slug'), { recursive: true });
    write('ok', { ...meta(1), tags: ['Has Space'] });
    expect(() => loadGallery(root())).toThrow(/ok\/gallery\.json/);
  });
});

describe('pane templates for agents (FR-14.7)', () => {
  it('TC-MCP-014 every template is a valid pane, uses its slots, and they cover the main kinds', () => {
    const templates = paneTemplates();
    expect(templates.map((t) => t.id)).toEqual([
      'one-number',
      'list',
      'table',
      'chart',
      'api-key',
      'basic-auth',
      'saved-state',
      'notify',
    ]);
    expect(new Set(templates.map((t) => t.order)).size).toBe(templates.length);
    for (const t of templates) {
      const parsed = parseManifestText(t.files.manifest, { isPublicSuffix });
      expect(parsed.ok ? [] : parsed.errors, t.id).toEqual([]);
      expect(checkCodeSize(t.files), t.id).toEqual([]);
      if (!parsed.ok) continue;
      const basic = new Set(findBasicPlaceholders(t.files.js).flatMap((p) => [p.user, p.password]));
      const unused = Object.keys(parsed.value.secrets).filter(
        (slot) => !basic.has(slot) && !t.files.js.includes(`{{secrets.${slot}}}`),
      );
      expect(unused, t.id).toEqual([]);
      // A template teaches by its comments: each says what it is a template for.
      expect(t.files.js.startsWith('// Template: '), t.id).toBe(true);
    }
  });

  it('TC-MCP-014 a malformed template.json or id stops the load', () => {
    const root = mkdtempSync(join(tmpdir(), 'dp-templates-'));
    try {
      const dir = join(root, 'Bad_Id');
      mkdirSync(dir);
      expect(() => loadTemplates(pathToFileURL(`${root}/`))).toThrow('not a valid id');
      rmSync(dir, { recursive: true });
      mkdirSync(join(root, 'ok'));
      writeFileSync(join(root, 'ok', 'template.json'), '{"order":1,"name":"x"}');
      expect(() => loadTemplates(pathToFileURL(`${root}/`))).toThrow('template.json');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
