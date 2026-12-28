// JSON-LD nodes for the one graph each page carries (SITE-04). No ratings, no FAQ markup and
// no search action, by rule.
import { AUTHOR, OG_IMAGE, OPERATOR, SITE_URL, SUPPORT_EMAIL, canonical, isoDay } from './site.ts';

export type Node = Record<string, unknown>;

const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;

export function organization(): Node {
  return {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'Dotpane',
    url: `${SITE_URL}/`,
    logo: `${SITE_URL}/logo.png`,
    email: SUPPORT_EMAIL,
    description: `Dotpane is operated by ${OPERATOR}.`,
  };
}

export function website(): Node {
  return {
    '@type': 'WebSite',
    '@id': SITE_ID,
    name: 'Dotpane',
    url: `${SITE_URL}/`,
    publisher: { '@id': ORG_ID },
  };
}

/** The product with the Free, Pro, Max and Ultra offers (SITE.md §2, home page). Prices from §3. */
export function softwareApplication(): Node {
  return {
    '@type': 'SoftwareApplication',
    name: 'Dotpane',
    url: `${SITE_URL}/`,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web browser',
    description:
      'A dotted canvas for your own HTML, CSS and JS components that call your APIs while your keys stay on the server.',
    publisher: { '@id': ORG_ID },
    offers: [
      {
        '@type': 'Offer',
        name: 'Free',
        price: '0.00',
        priceCurrency: 'USD',
        url: canonical('/pricing'),
      },
      {
        '@type': 'Offer',
        name: 'Pro, monthly',
        price: '9.00',
        priceCurrency: 'USD',
        url: canonical('/pricing'),
      },
      {
        '@type': 'Offer',
        name: 'Pro, yearly',
        price: '90.00',
        priceCurrency: 'USD',
        url: canonical('/pricing'),
      },
      {
        '@type': 'Offer',
        name: 'Max, monthly',
        price: '19.00',
        priceCurrency: 'USD',
        url: canonical('/pricing'),
      },
      {
        '@type': 'Offer',
        name: 'Max, yearly',
        price: '190.00',
        priceCurrency: 'USD',
        url: canonical('/pricing'),
      },
      {
        '@type': 'Offer',
        name: 'Ultra, monthly',
        price: '39.00',
        priceCurrency: 'USD',
        url: canonical('/pricing'),
      },
      {
        '@type': 'Offer',
        name: 'Ultra, yearly',
        price: '390.00',
        priceCurrency: 'USD',
        url: canonical('/pricing'),
      },
    ],
  };
}

/** Breadcrumbs from the home page to this one. `trail` excludes Home. */
export function breadcrumbs(trail: { name: string; path: string }[]): Node {
  const items = [{ name: 'Home', path: '/' }, ...trail];
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: canonical(it.path),
    })),
  };
}

/** /panes (SITE-P14): the examples in page order. */
export function itemList(items: { name: string; path: string }[]): Node {
  return {
    '@type': 'ItemList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      url: canonical(it.path),
    })),
  };
}

/** /panes/<slug> (SITE-P15): one example pane's source. */
export function softwareSourceCode(p: { name: string; description: string; path: string }): Node {
  return {
    '@type': 'SoftwareSourceCode',
    name: p.name,
    description: p.description,
    url: canonical(p.path),
    programmingLanguage: ['HTML', 'CSS', 'JavaScript'],
    author: { '@id': ORG_ID },
  };
}

interface ArticleInput {
  path: string;
  title: string;
  description: string;
  published: Date;
  updated?: Date | undefined;
}

function article(type: 'TechArticle' | 'BlogPosting', a: ArticleInput): Node {
  return {
    '@type': type,
    headline: a.title,
    description: a.description,
    url: canonical(a.path),
    mainEntityOfPage: canonical(a.path),
    datePublished: isoDay(a.published),
    dateModified: isoDay(a.updated ?? a.published),
    image: `${SITE_URL}/${OG_IMAGE}`,
    author: { '@id': ORG_ID },
    publisher: organization(),
  };
}

/** A docs page: the product's own documentation, written by the organization. */
export const techArticle = (a: ArticleInput): Node => article('TechArticle', a);
/** A blog post: written by a person (AUTHOR), published by the organization. */
export const blogPosting = (a: ArticleInput): Node => ({
  ...article('BlogPosting', a),
  author: { '@type': 'Person', name: AUTHOR.name, url: AUTHOR.url },
});

export function blog(posts: { path: string; title: string }[]): Node {
  return {
    '@type': 'Blog',
    name: 'Dotpane blog',
    url: canonical('/blog'),
    publisher: organization(),
    blogPost: posts.map((p) => ({
      '@type': 'BlogPosting',
      headline: p.title,
      url: canonical(p.path),
    })),
  };
}

/** One graph per page, safe to place inside a <script> element. */
export function graph(nodes: Node[]): string {
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }).replace(
    /</g,
    '\\u003c',
  );
}
