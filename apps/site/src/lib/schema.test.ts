import { describe, expect, it } from 'vitest';

import {
  blog,
  blogPosting,
  breadcrumbs,
  graph,
  organization,
  softwareApplication,
  techArticle,
  website,
} from './schema.ts';

describe('JSON-LD', () => {
  it('TC-SITE-004 builds one graph with no rating, FAQ or search action', () => {
    const text = graph([organization(), website(), softwareApplication()]);
    const data = JSON.parse(text) as { '@context': string; '@graph': { '@type': string }[] };
    expect(data['@context']).toBe('https://schema.org');
    expect(data['@graph'].map((n) => n['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
    ]);
    expect(text).not.toMatch(/aggregateRating|review|potentialAction|FAQPage|SearchAction/);
  });

  it('TC-SITE-004 offers Free, Pro, Max and Ultra at the prices in SITE.md §3', () => {
    const app = softwareApplication() as { offers: { price: string; priceCurrency: string }[] };
    expect(app.offers.map((o) => [o.price, o.priceCurrency])).toEqual([
      ['0.00', 'USD'],
      ['9.00', 'USD'],
      ['90.00', 'USD'],
      ['19.00', 'USD'],
      ['190.00', 'USD'],
      ['39.00', 'USD'],
      ['390.00', 'USD'],
    ]);
  });

  it('cannot be closed early by text inside it', () => {
    const text = graph([{ '@type': 'Thing', name: '</script><script>alert(1)</script>' }]);
    expect(text).not.toContain('<');
    expect((JSON.parse(text) as { '@graph': { name: string }[] })['@graph'][0]?.name).toContain(
      '</script>',
    );
  });

  it('numbers breadcrumbs from Home', () => {
    const crumbs = breadcrumbs([{ name: 'Pricing', path: '/pricing' }]) as {
      itemListElement: { position: number; item: string }[];
    };
    expect(crumbs.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://dotpane.com/' },
      { '@type': 'ListItem', position: 2, name: 'Pricing', item: 'https://dotpane.com/pricing' },
    ]);
  });

  it('dates articles by day, falling back to the published date', () => {
    const input = {
      path: '/docs/dash-fetch',
      title: 't',
      description: 'd',
      published: new Date('2026-11-11T00:00:00Z'),
    };
    expect(techArticle(input)).toMatchObject({
      '@type': 'TechArticle',
      datePublished: '2026-11-11',
      dateModified: '2026-11-11',
      url: 'https://dotpane.com/docs/dash-fetch',
    });
    expect(
      blogPosting({ ...input, path: '/blog/x', updated: new Date('2026-12-01T00:00:00Z') }),
    ).toMatchObject({
      '@type': 'BlogPosting',
      // The dates are the post's own; a byline doesn't move them.
      datePublished: '2026-11-11',
      dateModified: '2026-12-01',
      // A post is written by a person and published by the organization.
      author: { '@type': 'Person', name: '0x99M', url: 'https://github.com/0x99M' },
      publisher: { '@type': 'Organization' },
    });
    // The docs stay the organization's own.
    expect(techArticle(input)['author']).toEqual({ '@id': 'https://dotpane.com/#organization' });
    expect(blog([{ path: '/blog/x', title: 'X' }])).toMatchObject({
      '@type': 'Blog',
      blogPost: [{ headline: 'X', url: 'https://dotpane.com/blog/x' }],
    });
  });
});
