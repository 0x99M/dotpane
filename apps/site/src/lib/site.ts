// Facts every page shares: the address, the build mode, the navigation and the fixed page
// metadata from docs/SITE.md §2. Read at build time only; nothing here reaches the browser.

export const SITE_URL = 'https://dotpane.com';
export const APP_URL = 'https://app.dotpane.com';
export const SUPPORT_EMAIL = 'support@dotpane.com';
/**
 * The link preview card, in `public/`. Its name carries a number because X, LinkedIn, Slack and the
 * like keep a link's picture by the picture's address, some for a week: a new picture under the
 * old name is not fetched again (OQ-140). When the card is redrawn, give the file the next number
 * here and nowhere else.
 */
export const OG_IMAGE = 'og-2.png';
/**
 * Who writes the blog (owner, 2026-11-27): a person's name on each post and in its BlogPosting
 * data, since search engines' AI answers favour pages that say who wrote them. The same name and
 * address as on the owner's other site, Clipmer.
 */
export const AUTHOR = { name: '0x99M', url: 'https://github.com/0x99M' } as const;
export const SECURITY_EMAIL = 'security@dotpane.com';
export const OPERATOR = '0x99M';

export type SiteMode = 'coming-soon' | 'live' | 'closed';

/** SITE.md §1: `SITE_MODE` picks the release. Unset means coming-soon; anything else fails the build. */
export function parseMode(raw: string | undefined): SiteMode {
  if (raw === undefined || raw === '' || raw === 'coming-soon') return 'coming-soon';
  if (raw === 'live' || raw === 'closed') return raw;
  throw new Error(`SITE_MODE must be "coming-soon", "live" or "closed", got "${raw}"`);
}

export const MODE: SiteMode = parseMode(process.env['SITE_MODE']);
export const LIVE = MODE === 'live';
/**
 * OQ-169: the app is off and the site stays. Nothing links to the app, nothing is sold, every page
 * says so above its header, and the buttons that led to the app lead to the source code.
 */
export const CLOSED = MODE === 'closed';
/** The example panes and the changelog are published: from the opening on, the closed site too. */
export const OPENED = MODE !== 'coming-soon';

/** The day the app was switched off. */
export const CLOSED_ON = '2026-12-28';
export const SOURCE_URL = 'https://github.com/0x99M/dotpane';
/** A Gallery pane's own folder in the repository: its manifest, HTML, CSS and JS. */
export const paneSourceUrl = (slug: string): string =>
  `${SOURCE_URL}/tree/main/packages/gallery/panes/${slug}`;

/** Addresses held back until the app opens (SITE.md §2, "Coming soon: no"). */
export const UNPUBLISHED = ['/panes', '/changelog'];

/**
 * The payment pages (SITE.md §2, SITE-P17 and SITE-P19): published in both modes, because
 * invited app users can subscribe before the public launch, but noindex, without SiteNav and
 * SiteFooter, and in coming-soon mode linked from no other page. They are the only pages that
 * may link to the app in coming-soon mode (SITE-08).
 */
export const PAYMENT_PAGES = {
  '/checkout': { title: 'Checkout — Dotpane' },
  '/thank-you': { title: 'You’re subscribed — Dotpane' },
  '/pay': { title: 'Complete your payment' },
} as const;

export type PaymentPath = keyof typeof PAYMENT_PAGES;

export function isPaymentPage(address: string): address is PaymentPath {
  return Object.hasOwn(PAYMENT_PAGES, address);
}

/**
 * The pages that load Paddle.js when the build has the Paddle variables (SITE-07): the
 * checkout and the shared payment page (SITE-17). src/server/static.ts keeps the same list.
 */
export const PADDLE_PAGES: readonly string[] = CLOSED ? ['/pay'] : ['/checkout', '/pay'];

/**
 * OQ-169: addresses that sold a plan. In closed mode each says that nothing is for sale, and is
 * noindex. `/pay` is not one of them: Paddle's emails use it for the operator's other products.
 */
export const SOLD_HERE: readonly string[] = ['/pricing', '/checkout', '/thank-you'];

/** Where the app's Billing section is (Account page of apps/web). */
/** Settings, Plan and billing: where a plan is chosen, changed and cancelled. */
export const APP_ACCOUNT_URL = `${APP_URL}/account/plan`;

/** The public canvas (FR-21): a page of the app anyone can open, with or without an account. */
export const WALL_URL = `${APP_URL}/wall`;

/**
 * OQ-147: the wall window, the page of the app the landing page shows in place of its demo once
 * enough panes are public. The app decides that and says so in one message. The address, the
 * message's type and the heights the page accepts are the app's (WALL_WINDOW in packages/shared);
 * TC-SITE-037 keeps them equal, since the site's build takes nothing from that package.
 */
export const WALL_WINDOW_FRAME = {
  src: `${APP_URL}/wall/window`,
  origin: APP_URL,
  message: 'dotpane:wall-window',
  minHeight: 160,
  maxHeight: 1600,
} as const;

export function isUnpublished(address: string): boolean {
  return UNPUBLISHED.some((p) => address === p || address.startsWith(`${p}/`));
}

/** Where the header's "Docs" goes: the first docs page in reading order. */
export const DOCS_HOME = '/docs/quickstart';

export type Section = '' | 'gallery' | 'pricing' | 'docs' | 'panes' | 'blog' | 'security';

export interface NavLink {
  section: Section;
  label: string;
  href: string;
}

/**
 * Header links (SiteNav). Examples and the public canvas appear only once the app is open
 * (SITE.md §1): the public canvas is a page of the app, and SITE-08 keeps app links out before.
 */
export function headerLinks(mode: SiteMode): NavLink[] {
  return [
    { section: 'gallery', label: 'Gallery', href: '/gallery' },
    ...(mode === 'live' ? [{ section: '' as const, label: 'Public canvas', href: WALL_URL }] : []),
    ...(mode === 'closed'
      ? []
      : [{ section: 'pricing' as const, label: 'Pricing', href: '/pricing' }]),
    { section: 'docs', label: 'Docs', href: DOCS_HOME },
    ...(mode === 'coming-soon'
      ? []
      : [{ section: 'panes' as const, label: 'Examples', href: '/panes' }]),
    { section: 'blog', label: 'Blog', href: '/blog' },
    { section: 'security', label: 'Security', href: '/security' },
  ];
}

export interface FooterColumn {
  title: string;
  links: { label: string; href: string }[];
}

/** Footer columns (SiteFooter). The policies, pricing and contact are always here (SITE-12). */
export function footerColumns(mode: SiteMode): FooterColumn[] {
  const live = mode === 'live';
  const opened = mode !== 'coming-soon';
  return [
    {
      title: 'Product',
      links: [
        { label: 'Gallery', href: '/gallery' },
        ...(mode === 'closed' ? [] : [{ label: 'Pricing', href: '/pricing' }]),
        { label: 'Security', href: '/security' },
        ...(opened ? [{ label: 'Changelog', href: '/changelog' }] : []),
      ],
    },
    {
      title: 'Build',
      links: [
        { label: 'Docs', href: DOCS_HOME },
        ...(opened ? [{ label: 'Example panes', href: '/panes' }] : []),
        { label: 'Blog', href: '/blog' },
      ],
    },
    {
      title: 'Company',
      links: [
        { label: 'Contact', href: '/contact' },
        ...(live ? [{ label: 'Sign in', href: APP_URL }] : []),
        ...(mode === 'closed' ? [{ label: 'Source code', href: SOURCE_URL }] : []),
      ],
    },
    {
      title: 'Legal',
      links: [
        { label: 'Terms', href: '/terms' },
        { label: 'Privacy', href: '/privacy' },
        { label: 'Refunds', href: '/refund' },
        { label: 'Acceptable use', href: '/acceptable-use' },
      ],
    },
  ];
}

/** A product of the operator's, in the footer's "More from 0x99M" row (OQ-162). */
export interface SiblingApp {
  name: string;
  line: string;
  href: string;
}

/**
 * OQ-162: the operator's other apps, the same row as on their sites; Dotpane leaves itself out.
 * Each opens in a new tab (the owner's ask), so SiteFooter marks it for screen readers too.
 */
export const MORE_FROM: readonly SiblingApp[] = [
  { name: 'Shadowkit', line: 'habits, money and notes on Android', href: 'https://shadowkit.app' },
  { name: 'Clipmer', line: 'clipboard history for Linux', href: 'https://clipmer.app' },
  {
    name: 'ShadowWidget',
    line: 'your own Android widgets',
    href: 'https://shadowwidget.com',
  },
  { name: OPERATOR, line: 'all apps, built solo', href: 'https://www.0x99m.com/portfolio' },
];

export interface PageMeta {
  title: string;
  description: string;
  /** When the page's visible text last changed: the sitemap's lastmod (SITE-05). */
  updated?: string;
}

/** The day the fixed pages' text was written. Change a page's own date when its text changes. */
const FIRST_RELEASE = '2026-11-11';

/**
 * SITE.md §2: titles and descriptions of the fixed pages, verbatim. Docs pages and posts take
 * theirs from front matter. `site.test.ts` compares this table with SITE.md.
 */
const FIXED_PAGES = {
  '/': {
    updated: '2026-11-27',
    title: 'Dotpane: a canvas for your own HTML, CSS and JS components',
    description:
      'Write small HTML, CSS and JS panes or pick from 400+ ready-made ones, put them on a dotted grid and let them call your APIs. Your keys stay on the server.',
  },
  '/pricing': {
    updated: '2026-12-01',
    title: 'Pricing: Free, Pro, Max and Ultra plans — Dotpane',
    description:
      'Start on Dotpane Free with no card and write your own panes. Pro is $9 a month for more room, Max $19 adds AI agents, and Ultra $39 lets you sell panes.',
  },
  '/security': {
    updated: '2026-11-24',
    title: 'How Dotpane keeps your API keys out of the browser',
    description:
      'Your API keys are encrypted with AES-256-GCM, panes run in a sandboxed frame on a separate domain, and a key is only ever sent to the hosts you allow.',
  },
  '/blog': {
    updated: FIRST_RELEASE,
    title: 'Blog: dashboards, API keys and sandboxing — Dotpane',
    description:
      'Guides for people who build their own dashboards: hiding API keys, fixing CORS errors, sandboxing untrusted code, and panes worth copying.',
  },
  '/contact': {
    updated: '2026-11-24',
    title: 'Contact Dotpane: support, billing and security reports',
    description:
      'Email Dotpane for help with panes and accounts, for billing and refunds, or to report a security problem. We reply to every email within one week.',
  },
  '/terms': {
    updated: '2026-12-01',
    title: 'Terms of Service — Dotpane',
    description:
      'The terms for using Dotpane: your account, the Free, Pro, Max and Ultra plans, payment through Paddle, refunds, the Marketplace and acceptable use.',
  },
  '/privacy': {
    updated: '2026-12-01',
    title: 'Privacy Policy — Dotpane',
    description:
      'What Dotpane stores, why, who else handles it and how to have it deleted. No analytics scripts and no advertising cookies.',
  },
  '/refund': {
    updated: '2026-11-24',
    title: 'Refund Policy — Dotpane',
    description:
      'Payments for a Dotpane plan can be refunded for 14 days. Email support with your order number and Paddle returns the money in 5 to 10 business days.',
  },
  '/acceptable-use': {
    updated: '2026-11-17',
    title: 'Acceptable Use Policy — Dotpane',
    description:
      'What Dotpane may and may not be used for. It runs your own panes with your own keys; it is not a general-purpose proxy, VPN or scraper.',
  },
  '/gallery': {
    updated: '2026-11-27',
    title: 'The Gallery: 400+ ready-made dashboard panes — Dotpane',
    description:
      'Ready-made panes for GitHub, Stripe, Cloudflare, weather, transit and 200 more services, plus tools and games. Add one to your canvas with your own key.',
  },
  '/proxy': {
    updated: '2026-11-22',
    title: 'Dotpane-Proxy: the user agent in your API logs — Dotpane',
    description:
      'Dotpane-Proxy calls APIs for Dotpane users’ own panes, with their own keys, to hosts they chose. What it sends, its limits and how to block it.',
  },
  // Held back in coming-soon mode (UNPUBLISHED); the sitemap leaves them out in coming-soon mode.
  '/panes': {
    updated: '2026-11-27',
    title: 'Example panes with source code — Dotpane',
    description:
      'Charts, tables, timers and small tools written as Dotpane panes. Each example runs on the page and shows its HTML, CSS, JS and manifest.',
  },
  '/changelog': {
    title: 'Changelog: what changed in Dotpane',
    description:
      'Every Dotpane release, newest first: what was added, what changed and what was fixed.',
  },
  '/404': { title: 'Page not found — Dotpane', description: '' },
} as const satisfies Record<string, PageMeta>;

export type FixedPath = keyof typeof FIXED_PAGES;

/**
 * OQ-169: what differs once the app is off (SITE.md §1, "closed"): descriptions that offered the
 * app, and the date of every page whose own text changed that day.
 */
export const CLOSED_PAGES: Partial<Record<FixedPath, { description?: string; updated: string }>> = {
  '/': {
    updated: CLOSED_ON,
    description:
      'Dotpane was a canvas for small HTML, CSS and JS panes that called your APIs with the keys kept on a server. The app has closed. Its code is on GitHub.',
  },
  '/pricing': {
    updated: CLOSED_ON,
    description: 'The Dotpane app has closed and no plan is sold. Its code is on GitHub.',
  },
  '/contact': {
    updated: CLOSED_ON,
    description:
      'The Dotpane app has closed. Email us about a past payment, about the data in an old account, or to report a security problem.',
  },
  '/terms': { updated: CLOSED_ON },
  '/privacy': { updated: CLOSED_ON },
  '/refund': { updated: CLOSED_ON },
  '/acceptable-use': { updated: CLOSED_ON },
  '/gallery': {
    updated: CLOSED_ON,
    description:
      'Pictures and code of 400+ dashboard panes for GitHub, Stripe, Cloudflare, weather, transit and 200 more services, plus tools and games.',
  },
};

type FixedMeta<P extends FixedPath> = PageMeta &
  ((typeof FIXED_PAGES)[P] extends { updated: string } ? { updated: string } : unknown);

export const PAGES = Object.fromEntries(
  Object.entries(FIXED_PAGES).map(([path, meta]) => [
    path,
    CLOSED ? { ...meta, ...CLOSED_PAGES[path as FixedPath] } : meta,
  ]),
) as { readonly [P in FixedPath]: FixedMeta<P> };

/** SITE-03 limits. */
export const TITLE_MAX = 63;
export const DESCRIPTION_MAX = 158;

/** The absolute canonical address of a path (SITE-02): no trailing slash except the root. */
export function canonical(path: string): string {
  if (!path.startsWith('/')) throw new Error(`path must start with "/": ${path}`);
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return clean === '/' ? `${SITE_URL}/` : `${SITE_URL}${clean}`;
}

/** A design date like 2026-11-11 shown as "11 November 2026". */
export function formatDate(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** YYYY-MM-DD in UTC, for <time datetime> and sitemap lastmod. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
