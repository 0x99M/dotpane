// The public Gallery (SITE-P20 /gallery, SITE-P21 /gallery/<slug>, the home page's Gallery
// section; OQ-99). Its data is src/data/gallery.json, made from the app's Gallery by
// scripts/gallery-sync.ts with a picture of each pane: what a pane shows and needs, never its
// code. Build time only.
import data from '../data/gallery.json' with { type: 'json' };
import { CATEGORIES, type Category } from './gallery-categories.ts';
import type { GalleryData, GalleryPair, GalleryVersion } from './gallery-types.ts';
import { APP_URL, DESCRIPTION_MAX, TITLE_MAX } from './site.ts';

export { CATEGORIES, type Category } from './gallery-categories.ts';
export type { GalleryPair, GalleryVersion } from './gallery-types.ts';

/** Every Gallery pane with its Max version, in the Gallery's order. */
export const GALLERY: readonly GalleryPair[] = (data as GalleryData).panes;

const bySlug = new Map(GALLERY.map((p) => [p.slug, p]));

export function galleryPane(slug: string): GalleryPair {
  const pane = bySlug.get(slug);
  if (pane === undefined) throw new Error(`gallery: no pane "${slug}"`);
  return pane;
}

export const galleryPath = (slug: string): string => `/gallery/${slug}`;
export const shotPath = (slug: string): string => `/gallery/${slug}.webp`;

/** Where "Use this pane" goes in live mode: the pane's page in the app's Gallery. */
export const appPanePath = (slug: string): string => `${APP_URL}/gallery/${slug}`;

/** Counts the site states, so no number on a page is typed by hand. */
export const COUNTS = {
  panes: GALLERY.length,
  /** Panes with a Max version. */
  withMax: GALLERY.filter((p) => p.max !== null).length,
  /** Panes that run with no key: no network, or a public service. */
  noKey: GALLERY.filter((p) => p.kind !== 'account').length,
  hosts: new Set(
    GALLERY.flatMap((p) => [p, ...(p.max === null ? [] : [p.max])]).flatMap((v) => v.hosts),
  ).size,
};

/** "More than 400": the count rounded down to a hundred, as the site words it elsewhere. */
export function moreThan(n: number): string {
  const floor = Math.floor(n / 100) * 100;
  return floor === n ? String(n) : `more than ${floor}`;
}

export interface Badge {
  label: string;
  /** For people using a screen reader, where the short label is not enough. */
  title: string;
  tone: 'lime' | 'tint' | 'blue' | 'plain';
}

/** What a pane needs, as one short badge. */
export function needBadge(v: GalleryVersion): Badge {
  if (v.kind === 'none')
    return { label: 'No setup', title: 'Runs in your browser and calls no service', tone: 'lime' };
  if (v.kind === 'public')
    return { label: 'No key', title: 'Uses a free public service, with no key', tone: 'tint' };
  if (v.freeKey)
    return {
      label: 'Free key',
      title: 'Needs your own key, which the service gives for free',
      tone: 'blue',
    };
  return { label: 'Your key', title: 'Uses your own account with the service', tone: 'plain' };
}

/** What the app says under Service (apps/web/src/features/gallery/service.tsx, OQ-98). */
export const SERVICE_TEXT: Record<'account' | 'public', string> = {
  account:
    'It uses your own account with the service it calls. That service’s plan, limits, charges and terms apply to you, and its calls count against your allowance there. If the service changes or stops its API, this pane can stop working.',
  public:
    'It uses a free public service, with no key. Dotpane doesn’t run it: its data, limits and terms are its own. If it slows down, limits Dotpane or stops, this pane shows older data or stops working.',
};

/**
 * LR-30 (OQ-114): the service a Gallery pane calls, for the panes whose name leaves it out. A
 * searcher types the service's name, so the page's title starts with it. Panes that call no
 * service (tools, games) have none.
 */
export const GALLERY_SERVICE: Readonly<Record<string, string>> = {
  'sortable-table': 'GitHub',
  'github-pull-requests': 'GitHub',
  'github-repo-stats': 'GitHub',
  'github-issues': 'GitHub',
  'github-actions': 'GitHub',
  'github-releases': 'GitHub',
  'github-contributions': 'GitHub',
  'github-dependabot-alerts': 'GitHub',
  'github-milestones': 'GitHub',
  'github-gists': 'GitHub',
  'github-projects-board': 'GitHub',
  'github-code-scanning': 'GitHub',
  'github-traffic': 'GitHub',
  'github-discussions': 'GitHub',
  'pagerduty-oncall': 'PagerDuty',
  'buttondown-audience': 'Buttondown',
  'wikipedia-on-this-day': 'Wikipedia',
  'wikipedia-featured': 'Wikipedia',
  'wikipedia-pageviews': 'Wikipedia',
  'lastfm-now-playing': 'Last.fm',
  'tmdb-upcoming': 'TMDB',
  'gitlab-merge-requests': 'GitLab',
  'readwise-reader': 'Readwise',
  'london-transit': 'TfL',
  'hardcover-reading': 'Hardcover',
  'museum-art': 'The Met',
  'sonarcloud-quality': 'SonarQube Cloud',
  'rubygems-downloads': 'RubyGems',
  'pub-dev-downloads': 'pub.dev',
  'crates-downloads': 'crates.io',
  'deepl-translate': 'DeepL',
  'word-finder': 'Wordnik',
  'openalex-works': 'OpenAlex',
  'crossref-doi': 'Crossref',
  'co2-levels': 'NOAA',
  'climate-anomaly': 'NOAA',
  volcanoes: 'USGS',
  wildfires: 'NASA FIRMS',
  'electricity-maps': 'Electricity Maps',
  'sports-fixtures': 'TheSportsDB',
};

/** The <title> of a pane's page (SITE.md §2, SITE-P21), the service first when the name lacks it. */
export function paneTitle(p: GalleryPair): string {
  const service = GALLERY_SERVICE[p.slug];
  const name = service === undefined ? p.name : `${service}: ${p.name}`;
  const full = `${name} pane — Dotpane Gallery`;
  return full.length <= TITLE_MAX ? full : `${name} — Dotpane`.slice(0, TITLE_MAX);
}

/** The meta description of a pane's page: its summary and the longest ending that fits. */
export function paneDescription(p: GalleryPair): string {
  const endings =
    p.kind === 'none'
      ? [
          ' A ready-made Dotpane pane that runs in your browser, with no setup.',
          ' A ready-made Dotpane pane.',
        ]
      : p.kind === 'public'
        ? [' A ready-made Dotpane pane that needs no key.', ' A ready-made Dotpane pane.']
        : [' A ready-made Dotpane pane that uses your own key.', ' A ready-made Dotpane pane.'];
  for (const end of endings)
    if (p.summary.length + end.length <= DESCRIPTION_MAX) return p.summary + end;
  return p.summary.slice(0, DESCRIPTION_MAX);
}

/**
 * How near another pane is to `p`: panes that call the same service come first (they share a
 * host), then those with more tags in common, then those of the same category. 0 is unrelated.
 */
export function relatedness(p: GalleryPair, o: GalleryPair): number {
  const sameService = o.hosts.some((h) => p.hosts.includes(h));
  const tags = o.tags.filter((t) => p.tags.includes(t)).length;
  return (sameService ? 100 : 0) + tags * 10 + (o.category === p.category ? 5 : 0);
}

/** Up to `n` related panes, nearest first; among equals, nearest in the Gallery's order. */
export function relatedPanes(p: GalleryPair, n = 6): GalleryPair[] {
  return GALLERY.filter((o) => o.slug !== p.slug)
    .map((o) => ({ o, score: relatedness(p, o) }))
    .filter(({ score }) => score > 0)
    .sort(
      (a, b) => b.score - a.score || Math.abs(a.o.order - p.order) - Math.abs(b.o.order - p.order),
    )
    .slice(0, n)
    .map(({ o }) => o);
}

export function categoryCounts(): Record<Category, number> {
  const counts = Object.fromEntries(Object.keys(CATEGORIES).map((c) => [c, 0])) as Record<
    Category,
    number
  >;
  for (const p of GALLERY) counts[p.category] += 1;
  return counts;
}

/**
 * The home page's wall of panes: a hand-picked set per chip, laid out on a 12-column grid at
 * each pane's own size. A slug ending in "-max" is that pane's Max version.
 */
export const LANDING_SETS: readonly { id: string; label: string; slugs: readonly string[] }[] = [
  {
    id: 'featured',
    label: 'Featured',
    slugs: [
      'weather-max',
      'sudoku',
      'github-contributions',
      'plausible-realtime',
      'fred-indicator',
      'vercel-deployments',
      'reversi',
      'hacker-news',
    ],
  },
  {
    id: 'dev',
    label: 'Developer',
    slugs: [
      'github-actions',
      'sentry-issues',
      'vercel-deployments',
      'github-pull-requests-max',
      'linear-issues',
      'npm-downloads',
    ],
  },
  {
    id: 'ops',
    label: 'Ops and cloud',
    slugs: [
      'uptime-robot-max',
      'cloudflare-traffic',
      'railway-services',
      'datadog-monitors',
      'service-status',
      'fly-machines',
    ],
  },
  {
    id: 'business',
    label: 'Business and money',
    slugs: [
      'stripe-balance-max',
      'stripe-balance',
      'crypto-prices',
      'fred-indicator',
      'plausible-realtime',
      'mortgage-affordability',
    ],
  },
  {
    id: 'work',
    label: 'Productivity',
    slugs: [
      'todoist-today',
      'linear-issues',
      'habit-tracker',
      'month-calendar',
      'focus-timer',
      'eisenhower-matrix',
    ],
  },
  {
    id: 'world',
    label: 'World and science',
    slugs: [
      'weather-max',
      'air-quality',
      'earthquakes',
      'london-transit',
      'uk-carbon-intensity',
      'moon-phase',
    ],
  },
  {
    id: 'fun',
    label: 'Media and games',
    slugs: ['sudoku', 'reversi', 'game-of-life', 'f1-standings', 'football-table', 'chess-puzzle'],
  },
];

/** A slug on the wall, as the version it names. */
export function landingVersion(slug: string): {
  pair: GalleryPair;
  version: GalleryVersion;
  max: boolean;
} {
  const max = slug.endsWith('-max') && !bySlug.has(slug);
  const pair = galleryPane(max ? slug.slice(0, -'-max'.length) : slug);
  const version = max ? pair.max : pair;
  if (version === null) throw new Error(`gallery: "${slug}" has no Max version`);
  return { pair, version, max };
}

/** The home page's Pro and Max side by side. */
export const LANDING_MAX = [
  {
    id: 'stripe',
    label: 'Stripe',
    slug: 'stripe-balance',
    adds: [
      'Net money in per day, for up to 30 days',
      'Where the fees went, by type',
      'The next payout and the recent ones',
    ],
  },
  {
    id: 'weather',
    label: 'Weather',
    slug: 'weather',
    adds: [
      'Five days ahead instead of today',
      'Several places side by side',
      'A temperature and rain-chance chart',
    ],
  },
  {
    id: 'uptime',
    label: 'Uptime',
    slug: 'uptime-robot',
    adds: ['Uptime ratios for each monitor', 'A response-time chart', 'Recent down events'],
  },
  {
    id: 'github',
    label: 'GitHub',
    slug: 'github-pull-requests',
    adds: [
      'Several repositories at once',
      'What waits on you, and your own',
      'Checks and reviews on each one',
    ],
  },
] as const;

/** The panes /gallery opens with, before the rest in the Gallery's order. */
export const GALLERY_FIRST = [
  'stripe-balance',
  'weather',
  'github-actions',
  'sudoku',
  'uptime-robot',
  'crypto-prices',
  'github-contributions',
  'habit-tracker',
  'earthquakes',
  'todoist-today',
  'cloudflare-traffic',
  'f1-standings',
] as const;

/**
 * /gallery's order: GALLERY_FIRST, then the Gallery's order, with panes made for a placeholder
 * API (api.example.com, the app's first examples) last.
 */
export function listedOrder(): GalleryPair[] {
  const first = new Map<string, number>(GALLERY_FIRST.map((s, i) => [s, i]));
  const rank = (p: GalleryPair) =>
    first.has(p.slug) ? 0 : p.hosts.some((h) => h.endsWith('example.com')) ? 2 : 1;
  return [...GALLERY].sort(
    (a, b) =>
      rank(a) - rank(b) || (first.get(a.slug) ?? 0) - (first.get(b.slug) ?? 0) || a.order - b.order,
  );
}
