import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { WALL_WINDOW } from '../../../../packages/shared/src/constants.ts';
import {
  APP_URL,
  CLOSED_ON,
  CLOSED_PAGES,
  DESCRIPTION_MAX,
  PAGES,
  PAYMENT_PAGES,
  SOURCE_URL,
  TITLE_MAX,
  WALL_WINDOW_FRAME,
  canonical,
  footerColumns,
  MORE_FROM,
  formatDate,
  headerLinks,
  isoDay,
  paneSourceUrl,
  parseMode,
} from './site.ts';

const SITE_MD = readFileSync(new URL('../../../../docs/SITE.md', import.meta.url), 'utf8');

/** SITE.md §2 rows: address → [title, description], with the "(58)" counts removed. */
function specRows(): Map<string, [string, string]> {
  const rows = new Map<string, [string, string]>();
  for (const line of SITE_MD.split('\n')) {
    const m = /^\| SITE-P\d\d \| `([^`]+)` \|[^|]*\|[^|]*\| ([^|]*) \| ([^|]*) \|/.exec(line);
    if (m === null) continue;
    const strip = (s: string | undefined) => (s ?? '').replace(/ \(\d+\)$/, '').trim();
    rows.set(m[1] ?? '', [strip(m[2]), strip(m[3])]);
  }
  return rows;
}

describe('SITE_MODE', () => {
  it('TC-SITE-017 defaults to coming-soon and refuses anything but the three modes', () => {
    expect(parseMode(undefined)).toBe('coming-soon');
    expect(parseMode('')).toBe('coming-soon');
    expect(parseMode('coming-soon')).toBe('coming-soon');
    expect(parseMode('live')).toBe('live');
    expect(parseMode('closed')).toBe('closed');
    expect(() => parseMode('Live')).toThrow(/SITE_MODE/);
  });

  it('TC-SITE-017 coming-soon navigation has no app and no held-back pages; live adds them', () => {
    const soon = [
      ...headerLinks('coming-soon'),
      ...footerColumns('coming-soon').flatMap((c) => c.links),
    ];
    expect(soon.map((l) => l.href)).not.toContain(APP_URL);
    expect(soon.filter((l) => l.href.startsWith(APP_URL))).toEqual([]);
    expect(soon.map((l) => l.href).filter((h) => /\/(panes|changelog|checkout)/.test(h))).toEqual(
      [],
    );
    const live = [...headerLinks('live'), ...footerColumns('live').flatMap((c) => c.links)].map(
      (l) => l.href,
    );
    expect(live).toEqual(expect.arrayContaining(['/panes', '/changelog', APP_URL]));
    // OQ-147: the header's "Public canvas" goes to the wall, a page of the app, after Gallery.
    expect(headerLinks('live').map((l) => l.label)).toEqual([
      'Gallery',
      'Public canvas',
      'Pricing',
      'Docs',
      'Examples',
      'Blog',
      'Security',
    ]);
    expect(headerLinks('live')[1]?.href).toBe('https://app.dotpane.com/wall');
  });

  it('TC-SITE-042 the closed site’s navigation has no app and no prices, and leads to the code (OQ-169)', () => {
    const hrefs = [
      ...headerLinks('closed'),
      ...footerColumns('closed').flatMap((c) => c.links),
    ].map((l) => l.href);
    expect(hrefs.filter((h) => h.startsWith(APP_URL) || h === '/pricing')).toEqual([]);
    expect(hrefs).toEqual(
      expect.arrayContaining(['/panes', '/changelog', '/privacy', '/refund', SOURCE_URL]),
    );
    expect(paneSourceUrl('weather')).toBe(`${SOURCE_URL}/tree/main/packages/gallery/panes/weather`);
    for (const [path, meta] of Object.entries(CLOSED_PAGES)) {
      expect(meta.updated, path).toBe(CLOSED_ON);
      expect((meta.description ?? '').length, path).toBeLessThanOrEqual(DESCRIPTION_MAX);
    }
  });

  it('TC-SITE-037 the wall window’s address, message and heights are the app’s (OQ-147)', () => {
    expect(WALL_WINDOW_FRAME).toEqual({
      src: `${APP_URL}${WALL_WINDOW.path}`,
      origin: APP_URL,
      message: WALL_WINDOW.message,
      minHeight: WALL_WINDOW.minHeight,
      maxHeight: WALL_WINDOW.maxHeight,
    });
  });

  it('TC-SITE-013 the footer always has the policies, pricing and contact', () => {
    for (const mode of ['coming-soon', 'live'] as const) {
      const hrefs = footerColumns(mode).flatMap((c) => c.links.map((l) => l.href));
      expect(hrefs).toEqual(
        expect.arrayContaining([
          '/terms',
          '/privacy',
          '/refund',
          '/acceptable-use',
          '/pricing',
          '/contact',
        ]),
      );
    }
  });
});

describe('More from 0x99M (OQ-162)', () => {
  it('TC-SITE-040 lists the four other apps, by name, with no Dotpane and no tracking', () => {
    expect(MORE_FROM.map((a) => [a.name, a.href])).toEqual([
      ['Shadowkit', 'https://shadowkit.app'],
      ['Clipmer', 'https://clipmer.app'],
      ['ShadowWidget', 'https://shadowwidget.com'],
      ['0x99M', 'https://www.0x99m.com/portfolio'],
    ]);
    for (const a of MORE_FROM) {
      expect(new URL(a.href).search).toBe('');
      expect(a.href).not.toMatch(/dotpane/i);
    }
  });
});

describe('page metadata', () => {
  it('TC-SITE-003 every fixed page’s title and description are SITE.md §2’s, within the limits', () => {
    const spec = specRows();
    // 22 pages (SITE-P22 /pay added 2026-11-20); the not-found row has no address of its own.
    expect(spec.size).toBe(21);
    expect(PAGES['/404'].title).toBe('Page not found — Dotpane');
    for (const [path, meta] of Object.entries(PAGES)) {
      expect(meta.title.length, path).toBeLessThanOrEqual(TITLE_MAX);
      expect(meta.description.length, path).toBeLessThanOrEqual(DESCRIPTION_MAX);
    }
    for (const [path, meta] of Object.entries(PAGES).filter(([p]) => p !== '/404')) {
      const row = spec.get(path);
      expect(row, `SITE.md §2 has no row for ${path}`).toBeDefined();
      expect([meta.title, meta.description]).toEqual(row);
    }
  });

  it('TC-SITE-003 the payment pages’ titles are SITE.md §2’s', () => {
    const spec = specRows();
    for (const [path, meta] of Object.entries(PAYMENT_PAGES)) {
      expect(spec.get(path), path).toEqual([meta.title, '—']);
      expect(meta.title.length).toBeLessThanOrEqual(TITLE_MAX);
    }
  });

  it('canonical addresses are absolute and have no trailing slash', () => {
    expect(canonical('/')).toBe('https://dotpane.com/');
    expect(canonical('/pricing/')).toBe('https://dotpane.com/pricing');
    expect(canonical('/docs/dash-fetch')).toBe('https://dotpane.com/docs/dash-fetch');
    expect(() => canonical('pricing')).toThrow();
  });

  it('formats dates the way the design shows them', () => {
    const d = new Date('2026-11-11T00:00:00Z');
    expect(formatDate(d)).toBe('11 November 2026');
    expect(isoDay(d)).toBe('2026-11-11');
  });
});
