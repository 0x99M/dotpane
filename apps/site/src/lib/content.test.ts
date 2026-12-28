import { describe, expect, it } from 'vitest';

import {
  groupDocs,
  neighbours,
  orderDocs,
  readingMinutes,
  resolveRelated,
  unlinkUnpublished,
  type DocsItem,
} from './content.ts';
import { escapeXml, laterDay, sitemapXml } from './xml.ts';

const doc = (path: string, group: DocsItem['group'], order: number): DocsItem => ({
  path,
  label: path.slice(6),
  group,
  order,
  code: false,
});

describe('docs order', () => {
  const items = [
    doc('/docs/limits', 'Reference', 2),
    doc('/docs/fetch', 'SDK', 1),
    doc('/docs/quickstart', 'Start', 1),
    doc('/docs/manifest', 'Reference', 1),
  ];

  it('sorts by group, then order', () => {
    expect(orderDocs(items).map((i) => i.path)).toEqual([
      '/docs/quickstart',
      '/docs/fetch',
      '/docs/manifest',
      '/docs/limits',
    ]);
  });

  it('lists only groups that have written pages (SITE-13)', () => {
    const groups = groupDocs([doc('/docs/fetch', 'SDK', 1)]);
    expect(groups).toEqual([{ title: 'SDK', pages: [doc('/docs/fetch', 'SDK', 1)] }]);
  });

  it('finds previous and next', () => {
    const { previous, next } = neighbours(items, '/docs/fetch');
    expect(previous?.path).toBe('/docs/quickstart');
    expect(next?.path).toBe('/docs/manifest');
    expect(neighbours(items, '/docs/quickstart').previous).toBeUndefined();
    expect(() => neighbours(items, '/docs/nope')).toThrow(/not a docs page/);
  });
});

describe('"Keep reading" (SITE-11)', () => {
  const published = [{ path: '/docs/dash-fetch', title: 'dash.fetch', text: 'Reference' }];

  it('resolves fixed pages and published pages', () => {
    const out = resolveRelated('/blog/a', ['/docs/dash-fetch', '/security'], published);
    expect(out.map((l) => l.path)).toEqual(['/docs/dash-fetch', '/security']);
    expect(out[1]?.title).toBe('How Dotpane keeps your API keys out of the browser');
  });

  it('fails on an address that is not published', () => {
    expect(() => resolveRelated('/blog/a', ['/blog/unwritten'], published)).toThrow(
      /not a published page/,
    );
    expect(() => resolveRelated('/blog/a', ['/404'], published)).toThrow(/not a published page/);
  });

  it('fails on a link to the page itself', () => {
    expect(() => resolveRelated('/docs/dash-fetch', ['/docs/dash-fetch'], published)).toThrow(
      /itself/,
    );
  });

  it('leaves out the pages held back until the app opens in coming-soon mode (SITE-08)', () => {
    const related = ['/panes', '/docs/dash-fetch', '/changelog'];
    expect(resolveRelated('/blog/a', related, published, 'live').map((l) => l.path)).toEqual(
      related,
    );
    expect(resolveRelated('/blog/a', related, published, 'coming-soon').map((l) => l.path)).toEqual(
      ['/docs/dash-fetch'],
    );
  });
});

describe('links in Markdown to unpublished pages (SITE-08)', () => {
  const html =
    '<p>See the <a href="/panes/clock">Clock <code>example</code></a>, the ' +
    '<a href="/changelog#2026-12">changelog</a>, <a href="/panes">all examples</a>, ' +
    '<a href="/docs/keys">Keys</a> and <a href="/panesx">another</a>.</p>';

  it('turns them into plain text in coming-soon mode and keeps every other link', () => {
    expect(unlinkUnpublished(html, 'coming-soon')).toBe(
      '<p>See the Clock <code>example</code>, the changelog, all examples, ' +
        '<a href="/docs/keys">Keys</a> and <a href="/panesx">another</a>.</p>',
    );
  });

  it('changes nothing in live mode', () => {
    expect(unlinkUnpublished(html, 'live')).toBe(html);
  });
});

describe('reading time', () => {
  it('is at least one minute and rounds at 220 words a minute', () => {
    expect(readingMinutes('')).toBe(1);
    expect(readingMinutes(Array(660).fill('word').join(' '))).toBe(3);
    expect(readingMinutes('<div class="x"></div> - - word')).toBe(1);
  });
});

describe('xml', () => {
  it('escapes markup characters', () => {
    expect(escapeXml(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
  });

  it('writes a sitemap in the order given', () => {
    const xml = sitemapXml([
      { loc: 'https://dotpane.com/', lastmod: '2026-11-11' },
      { loc: 'https://dotpane.com/a?b&c', lastmod: '2026-11-10' },
    ]);
    expect(xml).toContain(
      '<url><loc>https://dotpane.com/</loc><lastmod>2026-11-11</lastmod></url>',
    );
    expect(xml).toContain('<loc>https://dotpane.com/a?b&amp;c</loc>');
    expect(xml.indexOf('dotpane.com/<')).toBeLessThan(xml.indexOf('/a?'));
  });

  it('picks the later day', () => {
    expect(laterDay('2026-11-11', '2026-11-12')).toBe('2026-11-12');
    expect(laterDay('2026-11-12', '')).toBe('2026-11-12');
  });
});
