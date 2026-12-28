// `check:metadata` (docs/SITE.md §7): rules over the built output, as pure functions so they
// are unit-tested on small fixtures (metadata.test.ts) and run on `dist/` by
// scripts/check-metadata.ts. Each error names the requirement it breaks.
import { Window } from 'happy-dom';

import {
  APP_URL,
  DESCRIPTION_MAX,
  SITE_URL,
  TITLE_MAX,
  canonical,
  isPaymentPage,
  isUnpublished,
  MORE_FROM,
  PADDLE_PAGES,
  SOLD_HERE,
  SOURCE_URL,
  PAYMENT_PAGES,
  type SiteMode,
  WALL_WINDOW_FRAME,
} from '../lib/site.ts';
import { PADDLE_SCRIPT } from '../lib/paddle.ts';

export { isUnpublished, UNPUBLISHED } from '../lib/site.ts';

export interface BuiltFile {
  /** Path inside the build directory, with forward slashes: `pricing.html`, `_assets/a.css`. */
  file: string;
  content: string;
}

/**
 * OQ-152: the one script every page loads, whatever the page: the theme script, a file of this
 * site (src/scripts/theme.js), in the <head> so the theme is set before anything is painted.
 * The payment pages stay light and do not load it.
 */
export const THEME_SCRIPT = /^\/_assets\/theme\.[A-Za-z0-9_-]+\.js$/;

/** Pages allowed to ship JavaScript of their own, besides the theme script (SITE.md §5). */
export function mayHaveScript(address: string, mode: SiteMode): boolean {
  if (address === '/' || address === '/pricing' || address === '/gallery') return true;
  if (address.startsWith('/docs/')) return true;
  if (address.startsWith('/blog/') && address !== '/blog/rss.xml') return true;
  if (PADDLE_PAGES.includes(address)) return true;
  if (mode !== 'coming-soon' && address.startsWith('/panes')) return true;
  return false;
}

export interface BuildOptions {
  /** The build had the PADDLE_* variables (src/lib/paddle.ts), so the Paddle pages load Paddle.js. */
  paddle: boolean;
  /** Addresses the server redirects, old to new (`MOVED` in src/server/static.ts). */
  moved?: Readonly<Record<string, string>>;
}

/** The footer links every page carries (SITE-12). */
export const FOOTER_REQUIRED = [
  '/terms',
  '/privacy',
  '/refund',
  '/acceptable-use',
  '/pricing',
  '/contact',
];

/** JSON-LD the site never publishes (SITE-04). */
const FORBIDDEN_LD =
  /"(?:aggregateRating|review|potentialAction)"|"@type":"(?:FAQPage|AggregateRating|Review|SearchAction|Rating)"/;

/** `index.html` → `/`, `docs/dash-fetch.html` → `/docs/dash-fetch`, `robots.txt` → `/robots.txt`. */
export function addressOf(file: string): string {
  if (file === 'index.html') return '/';
  return '/' + file.replace(/\.html$/, '');
}

interface Page {
  address: string;
  doc: Document;
  noindex: boolean;
}

/**
 * What the checks need of a page once its own checks are done. Each parsed page is closed as soon
 * as it is checked: holding all ~500 documents at once ran out of memory (2026-12-08).
 */
interface Seen {
  noindex: boolean;
  ids: ReadonlySet<string>;
  /** Its newest <time datetime> day, for the sitemap's lastmod. */
  newest: string | undefined;
}

/** A page's document, and the way to let it go: a window's memory is freed only when closed. */
function parse(html: string): { doc: Document; close: () => Promise<void> } {
  const window = new Window();
  const doc = new window.DOMParser().parseFromString(html, 'text/html') as unknown as Document;
  return { doc, close: () => window.happyDOM.close() };
}

const attr = (el: Element | null, name: string): string | null => el?.getAttribute(name) ?? null;

/** Splits an href into the site address and fragment, or undefined if it is not this site's. */
export function internalTarget(href: string): { address: string; hash: string } | undefined {
  let url: URL;
  try {
    url = new URL(href, `${SITE_URL}/`);
  } catch {
    return undefined;
  }
  if (url.origin !== SITE_URL) return undefined;
  return { address: decodeURIComponent(url.pathname), hash: decodeURIComponent(url.hash.slice(1)) };
}

function checkPage(
  page: Page,
  mode: SiteMode,
  today: string,
  options: BuildOptions,
  errors: string[],
): void {
  const { address, doc, noindex } = page;
  const at = (msg: string) => errors.push(`${address}: ${msg}`);

  const title = doc.querySelector('title')?.textContent.trim() ?? '';
  if (title === '') at('SITE-03 no <title>');
  if (title.length > TITLE_MAX)
    at(`SITE-03 title is ${title.length} characters (max ${TITLE_MAX})`);

  const h1s = doc.querySelectorAll('h1').length;
  if (h1s !== 1) at(`SITE-02 has ${h1s} h1 elements (want 1)`);
  if (doc.querySelectorAll('main#main').length !== 1) at('has no single <main id="main">');

  const ogImage = attr(doc.querySelector('meta[property="og:image"]'), 'content') ?? '';
  if (!ogImage.startsWith(`${SITE_URL}/`)) at('SITE-02 og:image missing or not on the site');

  const canon = attr(doc.querySelector('link[rel="canonical"]'), 'href');
  const ld = doc.querySelectorAll('script[type="application/ld+json"]');
  if (noindex) {
    if (canon !== null) at('a noindex page has a canonical link');
  } else {
    const description = attr(doc.querySelector('meta[name="description"]'), 'content') ?? '';
    if (description === '') at('SITE-03 no meta description');
    if (description.length > DESCRIPTION_MAX)
      at(`SITE-03 description is ${description.length} characters (max ${DESCRIPTION_MAX})`);
    if (canon !== canonical(address))
      at(`SITE-02 canonical is ${String(canon)}, want ${canonical(address)}`);
    if (ld.length !== 1) at(`SITE-04 has ${ld.length} JSON-LD scripts (want 1)`);
  }
  for (const script of ld) {
    const text = script.textContent;
    try {
      const data = JSON.parse(text) as { '@graph'?: unknown };
      if (!Array.isArray(data['@graph']) || data['@graph'].length === 0)
        at('SITE-04 JSON-LD has no @graph');
    } catch {
      at('SITE-04 JSON-LD does not parse');
    }
    if (FORBIDDEN_LD.test(text.replace(/\s+/g, '')))
      at('SITE-04 JSON-LD has a rating, review, FAQ or search action');
  }

  const footerLinks = new Set(
    [...doc.querySelectorAll('footer a[href]')].map(
      (a) => internalTarget(attr(a, 'href') ?? '')?.address,
    ),
  );
  // The payment pages have no SiteFooter (SITE.md §2); every other page has the full set.
  if (!isPaymentPage(address))
    for (const need of FOOTER_REQUIRED.filter((a) => mode !== 'closed' || a !== '/pricing'))
      if (!footerLinks.has(need)) at(`SITE-12 footer has no link to ${need}`);

  // OQ-162: the operator's other apps in every footer, and any link that opens a new tab says
  // so to a screen reader and gives the new page no hold on this one.
  if (!isPaymentPage(address)) {
    const footerHrefs = new Set(
      [...doc.querySelectorAll('footer a[href]')].map((a) => attr(a, 'href')),
    );
    for (const app of MORE_FROM)
      if (!footerHrefs.has(app.href)) at(`OQ-162 footer has no link to ${app.href}`);
  }
  for (const a of doc.querySelectorAll('a[target="_blank"]')) {
    const href = attr(a, 'href') ?? '';
    if (!(attr(a, 'rel') ?? '').split(/\s+/).includes('noopener'))
      at(`OQ-162 ${href} opens a new tab without rel="noopener"`);
    const told = [...a.querySelectorAll('.visually-hidden')].some(
      (s) => s.textContent.trim() === '(opens in a new tab)',
    );
    if (!told) at(`OQ-162 ${href} opens a new tab without saying so`);
  }

  // OQ-152: the theme script, once, in the head, on every page but the payment pages.
  const isTheme = (s: Element) => THEME_SCRIPT.test(attr(s, 'src') ?? '');
  const themeScripts = [...doc.querySelectorAll('script[src]')].filter(isTheme);
  const themeInHead = [...doc.querySelectorAll('head > script[src]')].filter(
    (s) => isTheme(s) && attr(s, 'type') === null && attr(s, 'async') === null,
  );
  if (isPaymentPage(address)) {
    if (themeScripts.length > 0) at('OQ-152 a payment page loads the theme script');
  } else if (themeScripts.length !== 1 || themeInHead.length !== 1)
    at('OQ-152 the page does not load the theme script once, in its head');

  const scripts = [...doc.querySelectorAll('script[src], script[type="module"]')].filter(
    (s) => !isTheme(s),
  );
  if (scripts.length > 0 && !mayHaveScript(address, mode))
    at('SITE.md §5 this page may not ship JavaScript');
  // Paddle.js is a classic script and the only third-party one, on the Paddle pages only
  // (SITE-07: /checkout and /pay).
  const paddle = doc.querySelectorAll(`script[src="${PADDLE_SCRIPT}"]`);
  const classic = [
    ...doc.querySelectorAll('script:not([type]), script[type="text/javascript"]'),
  ].filter((s) => !isTheme(s));
  const paddlePage = PADDLE_PAGES.includes(address);
  if (classic.length > (paddlePage ? paddle.length : 0))
    at('has a classic <script>; only module scripts from files are allowed');
  if (paddlePage) {
    if (options.paddle && paddle.length !== 1)
      at(`SITE-07 the build has Paddle but ${address} does not load Paddle.js once`);
    if (!options.paddle && paddle.length > 0)
      at(`SITE-07 ${address} loads Paddle.js but the build has no Paddle variables`);
    const slot = doc.querySelector(address === '/pay' ? '[data-pay]' : '[data-checkout]');
    if (options.paddle && slot === null) at(`the build has Paddle but ${address} has no checkout`);
    if (!options.paddle && slot !== null)
      at(`${address} has a checkout but the build has no Paddle variables`);
  }
  if (isPaymentPage(address) && !noindex) at('SITE-08 a payment page is not noindex');
  if (
    doc.querySelector('[onclick], [onload], [onerror], [onchange], [oninput], [onsubmit]') !== null
  )
    at('has an inline event handler');

  // SITE-14: no screenshots of the app on the home page. The Gallery section's pictures of
  // panes (public/gallery/, made from the shipped Gallery panes, OQ-99) are the exception.
  if (
    address === '/' &&
    [...doc.querySelectorAll('img[src], source[srcset]')].some((img) => {
      const src = attr(img, 'src') ?? attr(img, 'srcset') ?? '';
      return (
        /\.(png|jpe?g|webp|avif)(\?|$)/i.test(src) && !/^\/gallery\/[a-z0-9-]+\.webp$/.test(src)
      );
    })
  )
    at(
      'SITE-14 the home page shows a raster image; use the live demo until the app has this design',
    );

  if (isArticle(address) && doc.querySelector('main time[datetime]') === null)
    at('SITE-11 has no published <time datetime>');
  const newest = newestDate(doc);
  if (newest !== undefined && newest > today) at(`SITE-13 shows a date in the future (${newest})`);
}

/** Docs pages and blog posts: the pages with a published date (SITE-11). */
export function isArticle(address: string): boolean {
  return (
    address.startsWith('/docs/') || (address.startsWith('/blog/') && address !== '/blog/rss.xml')
  );
}

/** The newest YYYY-MM-DD in a page's <time datetime> elements, if any. */
function newestDate(doc: Document): string | undefined {
  const days = [...doc.querySelectorAll('main time[datetime]')]
    .map((t) => (attr(t, 'datetime') ?? '').slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return days.at(-1);
}

function xmlValues(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g'))].map((m) =>
    (m[1] ?? '').trim(),
  );
}

/** Every rule of SITE.md §7 over a whole build. Returns the errors; empty means it passes. */
/** LR-84: words a live page must not carry (the opening is over then). */
export const NOT_OPEN_PHRASES: readonly string[] = [
  'not open to the public',
  'not open yet',
  'invite-only for now',
  'invite-only right now',
  'opens soon',
  'must be the address with the invite',
];

export async function checkBuild(
  files: BuiltFile[],
  mode: SiteMode,
  today: string,
  options: BuildOptions = { paddle: false },
): Promise<string[]> {
  const errors: string[] = [];
  const byFile = new Map(files.map((f) => [f.file, f.content]));
  const html = files.filter((f) => f.file.endsWith('.html'));
  const addresses = new Set(html.map((f) => addressOf(f.file)));
  const isNoindex = (doc: Document) =>
    (attr(doc.querySelector('meta[name="robots"]'), 'content') ?? '').includes('noindex');

  for (const address of Object.keys(PAYMENT_PAGES))
    if (!addresses.has(address)) errors.push(`SITE-08 ${address} was not built`);
  // A redirect must lead to a page, and a page built at an old address would never be seen.
  for (const [from, to] of Object.entries(options.moved ?? {})) {
    if (!addresses.has(to)) errors.push(`${from}: moved to ${to}, which was not built`);
    if (addresses.has(from)) errors.push(`${from}: built, though the server sends it to ${to}`);
  }
  const notFound = byFile.get('404.html');
  if (notFound === undefined) errors.push('SITE-08 no 404.html');
  else {
    const { doc, close } = parse(notFound);
    if (!isNoindex(doc)) errors.push('/404: SITE-08 the not-found page is not noindex');
    await close();
  }

  /** Does a site address resolve to something in the build? */
  const exists = (address: string): boolean => {
    if (address === '/') return addresses.has('/');
    if (address === '/404' || address === '/index') return false;
    if (addresses.has(address)) return true;
    return byFile.has(address.replace(/^\//, ''));
  };

  const pages = new Map<string, Seen>();
  /** Links to an id on another page, checked once every page has been seen. */
  const toIds: { from: string; address: string; hash: string }[] = [];
  for (const f of html) {
    const { doc, close } = parse(f.content);
    const page: Page = { address: addressOf(f.file), doc, noindex: isNoindex(doc) };
    pages.set(page.address, {
      noindex: page.noindex,
      ids: new Set([...doc.querySelectorAll('[id]')].map((el) => el.id)),
      newest: newestDate(doc),
    });
    checkPage(page, mode, today, options, errors);
    const at = (msg: string) => errors.push(`${page.address}: ${msg}`);
    if (mode === 'coming-soon' && isUnpublished(page.address))
      at('SITE-08 an unpublished page was built');
    // LR-84: a live site never says the app isn't open yet.
    if (mode === 'live') {
      const text = (page.doc.querySelector('main')?.textContent ?? '').toLowerCase();
      for (const phrase of NOT_OPEN_PHRASES)
        if (text.includes(phrase)) at(`LR-84 a live page says "${phrase}"`);
    }

    // OQ-169: once the app is off, every page with a header says so and leads to the code, and no
    // page offers an account or a plan.
    if (mode === 'closed') {
      if (!isPaymentPage(page.address)) {
        const notice = page.doc.querySelector('[data-closed-notice]');
        if (notice?.querySelector(`a[href="${SOURCE_URL}"]`) == null)
          at('OQ-169 the page does not say that the app has closed');
      }
      for (const a of page.doc.querySelectorAll('a, button'))
        if (
          /^(start free|sign in|use this pane|open dotpane|see pricing)/i.test(a.textContent.trim())
        )
          at(`OQ-169 the closed site offers "${a.textContent.trim()}"`);
      const noindex = page.doc.querySelector('meta[name="robots"][content="noindex"]') !== null;
      if (SOLD_HERE.includes(page.address) && !noindex)
        at('OQ-169 a page that sold a plan is indexable');
    }

    // OQ-147: the wall window, the one thing a page takes from another host besides Paddle, is
    // on the live home page only, and names the app's page exactly (SITE-07, SITE-08).
    for (const el of page.doc.querySelectorAll('[data-wall-window]')) {
      if (mode !== 'live' || page.address !== '/')
        at('SITE-08 the wall window is outside the live home page');
      if (attr(el, 'data-src') !== WALL_WINDOW_FRAME.src || el.children.length > 0)
        at('SITE-07 the wall window frames something other than the app’s wall window');
    }

    for (const el of page.doc.querySelectorAll(
      'a[href], link[href], script[src], img[src], source[src], iframe[src]',
    )) {
      const isLink = el.tagName === 'A';
      const ref = attr(el, 'href') ?? attr(el, 'src') ?? '';
      if (ref.startsWith('mailto:') && isLink) continue;
      if (isLink && ref.startsWith('#')) {
        const id = ref.slice(1);
        if (id !== '' && page.doc.getElementById(id) === null) at(`links to missing #${id}`);
        continue;
      }
      if (ref.startsWith(APP_URL)) {
        // Only the payment pages, which nothing links to, may send a reader to the app.
        if (
          mode === 'closed' ||
          (mode === 'coming-soon' && !(isLink && isPaymentPage(page.address)))
        )
          at(`SITE-08 links to the app (${ref})`);
        continue;
      }
      const target = internalTarget(ref);
      if (target === undefined) {
        const paddleJs = el.tagName === 'SCRIPT' && ref === PADDLE_SCRIPT;
        if (paddleJs && !PADDLE_PAGES.includes(page.address))
          at(`SITE-07 loads ${ref} outside the Paddle pages`);
        if (!isLink && !paddleJs && !ref.startsWith('data:'))
          at(`SITE-07 loads ${ref} from another host`);
        if (/^javascript:/i.test(ref)) at('has a javascript: link');
        continue;
      }
      if (mode === 'coming-soon' && isUnpublished(target.address)) {
        at(`SITE-08 links to unpublished ${target.address}`);
        continue;
      }
      if (
        mode === 'coming-soon' &&
        isLink &&
        isPaymentPage(target.address) &&
        target.address !== page.address
      ) {
        at(`SITE-08 links to ${target.address}, which nothing links to in coming-soon mode`);
        continue;
      }
      if (!exists(target.address)) {
        at(`links to ${target.address}, which is not in the build`);
        continue;
      }
      if (target.hash !== '')
        toIds.push({ from: page.address, address: target.address, hash: target.hash });
    }
    await close();
  }
  for (const { from, address, hash } of toIds) {
    const dest = pages.get(address);
    if (dest !== undefined && !dest.ids.has(hash))
      errors.push(`${from}: links to ${address}#${hash}, which has no such id`);
  }

  // Sitemap (SITE-05): exactly the indexable pages, lastmod a day that matches the page's dates.
  const sitemap = byFile.get('sitemap.xml');
  if (sitemap === undefined) errors.push('SITE-05 no sitemap.xml');
  else {
    const locs = xmlValues(sitemap, 'loc');
    const lastmods = xmlValues(sitemap, 'lastmod');
    if (lastmods.length !== locs.length) errors.push('SITE-05 every sitemap entry needs a lastmod');
    const indexable = [...pages.entries()]
      .filter(([, p]) => !p.noindex)
      .map(([address]) => canonical(address));
    for (const url of indexable)
      if (!locs.includes(url)) errors.push(`SITE-05 sitemap is missing ${url}`);
    locs.forEach((loc, i) => {
      const address = loc.startsWith(SITE_URL) ? loc.slice(SITE_URL.length) || '/' : loc;
      const page = pages.get(address);
      if (page === undefined) errors.push(`SITE-05 sitemap lists ${loc}, which is not a page`);
      else if (page.noindex) errors.push(`SITE-05 sitemap lists noindex ${loc}`);
      const lastmod = lastmods[i] ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(lastmod))
        errors.push(`SITE-05 lastmod of ${loc} is not a day: ${lastmod}`);
      // An article's lastmod is its own newest date; a listing may be newer than what it shows.
      const shown = page?.newest;
      if (shown !== undefined && (isArticle(address) ? shown !== lastmod : shown > lastmod))
        errors.push(`SITE-05 lastmod of ${loc} is ${lastmod} but the page shows ${shown}`);
    });
    if (new Set(locs).size !== locs.length) errors.push('SITE-05 sitemap lists a page twice');
  }

  const robots = byFile.get('robots.txt') ?? '';
  if (!robots.includes(`Sitemap: ${SITE_URL}/sitemap.xml`))
    errors.push('SITE-05 robots.txt does not name the sitemap');
  if (!robots.includes(`${SITE_URL}/blog/rss.xml`))
    errors.push('SITE-05 robots.txt does not name the feed');

  const rss = byFile.get('blog/rss.xml');
  if (rss === undefined) errors.push('SITE-05 no blog/rss.xml');
  else {
    for (const link of xmlValues(rss, 'link')) {
      const target = internalTarget(link);
      if (target === undefined || !exists(target.address))
        errors.push(`/blog/rss.xml: links to ${link}, which is not in the build`);
    }
  }

  return errors;
}
