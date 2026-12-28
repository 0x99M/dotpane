import { describe, expect, it } from 'vitest';

import { PADDLE_SCRIPT } from '../lib/paddle.ts';
import { canonical, isPaymentPage, MORE_FROM, SOURCE_URL, type SiteMode } from '../lib/site.ts';
import {
  addressOf,
  checkBuild,
  internalTarget,
  isArticle,
  isUnpublished,
  mayHaveScript,
  THEME_SCRIPT,
  type BuiltFile,
} from './metadata.ts';

const TODAY = '2026-11-11';
const FOOTER = `<footer>${[
  '/terms',
  '/privacy',
  '/refund',
  '/acceptable-use',
  '/pricing',
  '/contact',
]
  .map((h) => `<a href="${h}">x</a>`)
  .join('')}${MORE_FROM.map(
  (a) =>
    `<a href="${a.href}" target="_blank" rel="noopener">${a.name} <span class="visually-hidden">(opens in a new tab)</span></a>`,
).join('')}</footer>`;
const LD =
  '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization"}]}</script>';

/** OQ-152: the theme script, as every page but the payment pages loads it. */
const THEME = '<script src="/_assets/theme.Ab3_x-9.js"></script>';

interface PageOpts {
  /** Whether the page loads the theme script; by default, every page but the payment pages. */
  theme?: boolean;
  head?: string;
  main?: string;
  body?: string;
  noindex?: boolean;
  title?: string;
  description?: string;
  ld?: string;
  canonical?: string;
  footer?: string;
}

function page(address: string, o: PageOpts = {}): string {
  const noindex = o.noindex ?? false;
  const head = [
    `<title>${o.title ?? 'A page — Dotpane'}</title>`,
    noindex
      ? '<meta name="robots" content="noindex">'
      : `<link rel="canonical" href="${o.canonical ?? canonical(address)}">`,
    noindex ? '' : `<meta name="description" content="${o.description ?? 'A description.'}">`,
    '<meta property="og:image" content="https://dotpane.com/og.png">',
    noindex ? '' : (o.ld ?? LD),
    // OQ-152: every page but the payment pages loads the theme script in its head.
    (o.theme ?? !isPaymentPage(address)) ? THEME : '',
    o.head ?? '',
  ].join('');
  const main =
    o.main ??
    (isArticle(address)
      ? '<h1>T</h1><time datetime="2026-11-11">11 November 2026</time>'
      : '<h1>T</h1>');
  return `<!doctype html><html><head>${head}</head><body><main id="main">${main}</main>${o.body ?? ''}${o.footer ?? FOOTER}</body></html>`;
}

const FIXED = [
  '/',
  '/pricing',
  '/contact',
  '/terms',
  '/privacy',
  '/refund',
  '/acceptable-use',
  '/blog',
];

function site(overrides: Record<string, string> = {}, extra: BuiltFile[] = []): BuiltFile[] {
  const pages: Record<string, string> = {};
  for (const a of FIXED) pages[a] = page(a);
  pages['/blog/a-post'] = page('/blog/a-post');
  pages['/404'] = page('/404', { noindex: true, title: 'Page not found — Dotpane' });
  // The payment pages: noindex, no SiteFooter, and allowed to link to the app.
  pages['/checkout'] = page('/checkout', {
    noindex: true,
    footer: '',
    main: '<h1>Dotpane Pro</h1><a href="/terms">Terms</a><a href="https://app.dotpane.com/account">Open Account</a>',
  });
  pages['/thank-you'] = page('/thank-you', {
    noindex: true,
    footer: '',
    main: '<h1>You’re on Pro.</h1><a href="https://app.dotpane.com">Open Dotpane</a>',
  });
  pages['/pay'] = page('/pay', { noindex: true, footer: '', main: '<h1>Your order</h1>' });
  Object.assign(pages, overrides);
  const files: BuiltFile[] = Object.entries(pages).map(([a, html]) => ({
    file: a === '/' ? 'index.html' : `${a.slice(1)}.html`,
    content: html,
  }));
  const indexable = Object.entries(pages)
    .filter(([, html]) => !html.includes('noindex'))
    .map(([a]) => a);
  files.push({
    file: 'sitemap.xml',
    content: `<urlset>${indexable.map((a) => `<url><loc>${canonical(a)}</loc><lastmod>${TODAY}</lastmod></url>`).join('')}</urlset>`,
  });
  files.push({
    file: 'robots.txt',
    content:
      'Sitemap: https://dotpane.com/sitemap.xml\nSitemap: https://dotpane.com/blog/rss.xml\n',
  });
  files.push({
    file: 'blog/rss.xml',
    content:
      '<rss><channel><link>https://dotpane.com/blog</link><item><link>https://dotpane.com/blog/a-post</link></item></channel></rss>',
  });
  files.push(
    { file: 'og.png', content: '' },
    { file: '_assets/a.css', content: '' },
    { file: '_assets/theme.Ab3_x-9.js', content: '' },
  );
  return [...files, ...extra];
}

const run = (files: BuiltFile[], mode: SiteMode = 'coming-soon', paddle = false) =>
  checkBuild(files, mode, TODAY, { paddle });

describe('check:metadata helpers', () => {
  it('maps build files to addresses', () => {
    expect(addressOf('index.html')).toBe('/');
    expect(addressOf('docs/dash-fetch.html')).toBe('/docs/dash-fetch');
    expect(addressOf('robots.txt')).toBe('/robots.txt');
  });

  it('recognises the site’s own links only', () => {
    expect(internalTarget('/pricing#faq')).toEqual({ address: '/pricing', hash: 'faq' });
    expect(internalTarget('https://dotpane.com/terms')).toEqual({ address: '/terms', hash: '' });
    expect(internalTarget('https://example.com/x')).toBeUndefined();
    expect(internalTarget('http://[bad')).toBeUndefined();
  });

  it('TC-SITE-018 allows JavaScript only on the pages SITE.md §5 names', () => {
    expect(mayHaveScript('/', 'coming-soon')).toBe(true);
    expect(mayHaveScript('/pricing', 'coming-soon')).toBe(true);
    expect(mayHaveScript('/docs/dash-fetch', 'coming-soon')).toBe(true);
    expect(mayHaveScript('/blog/a-post', 'coming-soon')).toBe(true);
    expect(mayHaveScript('/blog', 'coming-soon')).toBe(false);
    expect(mayHaveScript('/security', 'coming-soon')).toBe(false);
    // The checkout is published in both modes since the Paddle integration (SITE.md §2).
    expect(mayHaveScript('/checkout', 'coming-soon')).toBe(true);
    expect(mayHaveScript('/checkout', 'live')).toBe(true);
    expect(mayHaveScript('/thank-you', 'coming-soon')).toBe(false);
    expect(mayHaveScript('/panes', 'coming-soon')).toBe(false);
    expect(mayHaveScript('/panes', 'live')).toBe(true);
    // The Gallery's search and filters; its pane pages switch versions with CSS alone.
    expect(mayHaveScript('/gallery', 'coming-soon')).toBe(true);
    expect(mayHaveScript('/gallery/stripe-balance', 'coming-soon')).toBe(false);
  });

  it('knows the held-back addresses', () => {
    expect(isUnpublished('/panes/live-requests-chart')).toBe(true);
    expect(isUnpublished('/changelog')).toBe(true);
    expect(isUnpublished('/pricing')).toBe(false);
    expect(isUnpublished('/checkout')).toBe(false);
    expect(isUnpublished('/thank-you')).toBe(false);
  });
});

describe('check:metadata on a build', () => {
  it('passes a correct build', async () => {
    expect(await run(site())).toEqual([]);
  });

  it('TC-SITE-006 a moved address must lead to a built page, and must not be built itself', async () => {
    const moved = { '/old': '/pricing' };
    expect(await checkBuild(site(), 'coming-soon', TODAY, { paddle: false, moved })).toEqual([]);
    expect(
      await checkBuild(site(), 'coming-soon', TODAY, { paddle: false, moved: { '/old': '/gone' } }),
    ).toEqual(['/old: moved to /gone, which was not built']);
    expect(
      await checkBuild(site(), 'coming-soon', TODAY, {
        paddle: false,
        moved: { '/contact': '/pricing' },
      }),
    ).toContain('/contact: built, though the server sends it to /pricing');
  });

  it('TC-SITE-035 a live page that says the app isn’t open fails; coming soon it may (LR-84)', async () => {
    const text = '<h1>Pricing</h1><p>Dotpane is not open to the public yet.</p>';
    const files = site({ '/pricing': page('/pricing', { main: text }) });
    expect((await run(files, 'live')).filter((e) => e.includes('LR-84'))).toEqual([
      '/pricing: LR-84 a live page says "not open to the public"',
    ]);
    expect((await run(files, 'coming-soon')).filter((e) => e.includes('LR-84'))).toEqual([]);
  });

  it('TC-SITE-002 needs one h1, one main and the page’s own canonical', async () => {
    const errors = await run(
      site({
        '/pricing': page('/pricing', { main: '<h1>a</h1><h1>b</h1>' }),
        '/contact': page('/contact', { canonical: 'https://dotpane.com/contact/' }),
        '/terms': page('/terms').replace('<main id="main">', '<main>'),
      }),
    );
    expect(errors).toContain('/pricing: SITE-02 has 2 h1 elements (want 1)');
    expect(errors).toContain(
      '/contact: SITE-02 canonical is https://dotpane.com/contact/, want https://dotpane.com/contact',
    );
    expect(errors).toContain('/terms: has no single <main id="main">');
  });

  it('TC-SITE-002 needs an og:image on the site, and no canonical on noindex pages', async () => {
    const errors = await run(
      site({
        '/pricing': page('/pricing').replace(
          'https://dotpane.com/og.png',
          'https://cdn.example/og.png',
        ),
        '/404': page('/404', { noindex: true }).replace(
          '</head>',
          '<link rel="canonical" href="https://dotpane.com/404"></head>',
        ),
      }),
    );
    expect(errors).toContain('/pricing: SITE-02 og:image missing or not on the site');
    expect(errors).toContain('/404: a noindex page has a canonical link');
  });

  it('TC-SITE-003 enforces title and description presence and length', async () => {
    const errors = await run(
      site({
        '/pricing': page('/pricing', { title: 'x'.repeat(64) }),
        '/contact': page('/contact', { description: 'y'.repeat(159) }),
        '/terms': page('/terms', { description: '' }),
        '/privacy': page('/privacy', { title: '' }),
      }),
    );
    expect(errors).toContain('/pricing: SITE-03 title is 64 characters (max 63)');
    expect(errors).toContain('/contact: SITE-03 description is 159 characters (max 158)');
    expect(errors).toContain('/terms: SITE-03 no meta description');
    expect(errors).toContain('/privacy: SITE-03 no <title>');
  });

  it('TC-SITE-004 wants exactly one JSON-LD graph without ratings, FAQ or search', async () => {
    const errors = await run(
      site({
        '/pricing': page('/pricing', { ld: '' }),
        '/contact': page('/contact', { ld: LD + LD }),
        '/terms': page('/terms', {
          ld: '<script type="application/ld+json">{"@graph":[{"@type": "FAQPage"}]}</script>',
        }),
        '/privacy': page('/privacy', {
          ld: '<script type="application/ld+json">{not json</script>',
        }),
        '/refund': page('/refund', {
          ld: '<script type="application/ld+json">{"@graph":[]}</script>',
        }),
        '/': page('/', {
          ld: '<script type="application/ld+json">{"@graph":[{"@type":"SoftwareApplication","aggregateRating":{}}]}</script>',
        }),
      }),
    );
    expect(errors).toContain('/pricing: SITE-04 has 0 JSON-LD scripts (want 1)');
    expect(errors).toContain('/contact: SITE-04 has 2 JSON-LD scripts (want 1)');
    expect(errors).toContain('/terms: SITE-04 JSON-LD has a rating, review, FAQ or search action');
    expect(errors).toContain('/privacy: SITE-04 JSON-LD does not parse');
    expect(errors).toContain('/refund: SITE-04 JSON-LD has no @graph');
    expect(errors).toContain('/: SITE-04 JSON-LD has a rating, review, FAQ or search action');
  });

  it('TC-SITE-005 compares the sitemap with the indexable pages', async () => {
    const files = site().map((f) =>
      f.file === 'sitemap.xml'
        ? {
            ...f,
            content:
              '<urlset><url><loc>https://dotpane.com/</loc><lastmod>2026-11-11</lastmod></url>' +
              '<url><loc>https://dotpane.com/404</loc><lastmod>2026-11-11</lastmod></url>' +
              '<url><loc>https://dotpane.com/gone</loc><lastmod>soon</lastmod></url>' +
              '<url><loc>https://dotpane.com/</loc></url></urlset>',
          }
        : f,
    );
    const errors = await run(files);
    expect(errors).toContain('SITE-05 sitemap is missing https://dotpane.com/pricing');
    expect(errors).toContain('SITE-05 sitemap lists noindex https://dotpane.com/404');
    expect(errors).toContain('SITE-05 sitemap lists https://dotpane.com/gone, which is not a page');
    expect(errors).toContain('SITE-05 lastmod of https://dotpane.com/gone is not a day: soon');
    expect(errors).toContain('SITE-05 every sitemap entry needs a lastmod');
    expect(errors).toContain('SITE-05 sitemap lists a page twice');
  });

  it('TC-SITE-005 ties lastmod to the dates a page shows', async () => {
    const files = site({
      '/blog/a-post': page('/blog/a-post', {
        main: '<h1>T</h1><time datetime="2026-11-01">1</time>',
      }),
      '/blog': page('/blog', { main: '<h1>T</h1><time datetime="2026-11-01">1</time>' }),
    });
    const errors = await run(files);
    expect(errors).toContain(
      'SITE-05 lastmod of https://dotpane.com/blog/a-post is 2026-11-11 but the page shows 2026-11-01',
    );
    // A listing may be newer than the newest date it shows.
    expect(errors.some((e) => e.includes('https://dotpane.com/blog '))).toBe(false);
  });

  it('TC-SITE-005 needs robots.txt to name the sitemap and the feed, and the feed to link real posts', async () => {
    const files = site()
      .filter((f) => f.file !== 'sitemap.xml')
      .map((f) =>
        f.file === 'robots.txt'
          ? { ...f, content: 'User-agent: *\n' }
          : f.file === 'blog/rss.xml'
            ? {
                ...f,
                content: '<rss><item><link>https://dotpane.com/blog/missing</link></item></rss>',
              }
            : f,
      );
    const errors = await run(files);
    expect(errors).toContain('SITE-05 no sitemap.xml');
    expect(errors).toContain('SITE-05 robots.txt does not name the sitemap');
    expect(errors).toContain('SITE-05 robots.txt does not name the feed');
    expect(errors).toContain(
      '/blog/rss.xml: links to https://dotpane.com/blog/missing, which is not in the build',
    );
    expect(await run(site().filter((f) => f.file !== 'blog/rss.xml'))).toContain(
      'SITE-05 no blog/rss.xml',
    );
  });

  it('TC-SITE-007 refuses resources from other hosts', async () => {
    const errors = await run(
      site({
        '/': page('/', {
          head: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope"><link rel="stylesheet" href="/_assets/a.css">',
          body: '<img src="data:image/gif;base64,R0lGOD">',
        }),
        '/pricing': page('/pricing', {
          body: '<script type="module" src="https://cdn.example/x.js"></script>',
        }),
      }),
    );
    expect(errors).toContain(
      '/: SITE-07 loads https://fonts.googleapis.com/css2?family=Manrope from another host',
    );
    expect(errors).toContain('/pricing: SITE-07 loads https://cdn.example/x.js from another host');
    expect(errors.filter((e) => e.startsWith('/: '))).toHaveLength(1);
  });

  it('TC-SITE-008 in coming-soon mode refuses app links, unpublished links and unpublished pages', async () => {
    const files = site({
      '/': page('/', {
        main: '<h1>T</h1><a href="https://app.dotpane.com/">Sign in</a><a href="/panes">Panes</a>',
      }),
      '/changelog': page('/changelog'),
    });
    const errors = await run(files);
    expect(errors).toContain('/: SITE-08 links to the app (https://app.dotpane.com/)');
    expect(errors).toContain('/: SITE-08 links to unpublished /panes');
    expect(errors).toContain('/changelog: SITE-08 an unpublished page was built');
    // The same links are fine once the app is open, as long as the pages exist.
    const live = await run(files, 'live');
    expect(live).toContain('/: links to /panes, which is not in the build');
    expect(live.some((e) => e.includes('app.dotpane.com'))).toBe(false);
  });

  it('TC-SITE-042 a closed site says so on every page, offers nothing and never links to the app (OQ-169)', async () => {
    const notice = `<aside data-closed-notice><a href="${SOURCE_URL}">Its code is on GitHub</a></aside>`;
    const footer = FOOTER.replace('<a href="/pricing">x</a>', '');
    const closed = (a: string, o: PageOpts = {}) => page(a, { body: notice, footer, ...o });
    const sold = (a: string) => page(a, { noindex: true, footer: '' });
    const build = (overrides: Record<string, string> = {}) =>
      site({
        ...Object.fromEntries([...FIXED, '/blog/a-post'].map((a) => [a, closed(a)])),
        '/404': closed('/404', { noindex: true, title: 'Page not found — Dotpane' }),
        '/pricing': closed('/pricing', { noindex: true }),
        '/checkout': sold('/checkout'),
        '/thank-you': sold('/thank-you'),
        ...overrides,
      });
    expect(await run(build(), 'closed')).toEqual([]);
    expect(await run(build({ '/terms': closed('/terms', { body: '' }) }), 'closed')).toContain(
      '/terms: OQ-169 the page does not say that the app has closed',
    );
    const main = '<h1>T</h1><a href="https://app.dotpane.com/">Start free</a>';
    const offers = await run(build({ '/': closed('/', { main }) }), 'closed');
    expect(offers).toContain('/: SITE-08 links to the app (https://app.dotpane.com/)');
    expect(offers).toContain('/: OQ-169 the closed site offers "Start free"');
    // Not the payment pages either: there is no app to go back to.
    const back = page('/thank-you', { noindex: true, footer: '', main });
    expect(await run(build({ '/thank-you': back }), 'closed')).toContain(
      '/thank-you: SITE-08 links to the app (https://app.dotpane.com/)',
    );
    expect(await run(build({ '/pricing': closed('/pricing') }), 'closed')).toContain(
      '/pricing: OQ-169 a page that sold a plan is indexable',
    );
  });

  it('TC-SITE-037 the wall window is on the live home page only, and names the app’s page exactly (OQ-147)', async () => {
    const box = (src: string, inner = '') =>
      `<h1>T</h1><div data-wall-window data-src="${src}">${inner}</div>`;
    const good = box('https://app.dotpane.com/wall/window');
    const home = (main: string) => site({ '/': page('/', { main }) });
    expect(await run(home(good), 'live')).toEqual([]);
    // Before the app is open the site takes nothing from it.
    expect(await run(home(good))).toContain(
      '/: SITE-08 the wall window is outside the live home page',
    );
    // On another page it has no place, live or not (only the home page's CSP allows the frame).
    expect(await run(site({ '/pricing': page('/pricing', { main: good }) }), 'live')).toContain(
      '/pricing: SITE-08 the wall window is outside the live home page',
    );
    // Another address of the app, another host, or a frame already written into the HTML.
    for (const bad of [
      box('https://app.dotpane.com/wall'),
      box('https://app.dotpane.com/wall/window?x=1'),
      box('https://evil.example/wall/window'),
      box('https://app.dotpane.com/wall/window', '<iframe></iframe>'),
    ])
      expect(await run(home(bad), 'live')).toContain(
        '/: SITE-07 the wall window frames something other than the app’s wall window',
      );
  });

  it('TC-SITE-020 the payment pages: built, noindex, unlinked, and the only app links in coming-soon', async () => {
    const missing = site().filter((f) => f.file !== 'thank-you.html');
    expect(await run(missing)).toContain('SITE-08 /thank-you was not built');
    const indexed = site({
      '/checkout': page('/checkout', { footer: '', main: '<h1>Dotpane Pro</h1>' }),
    });
    expect(await run(indexed)).toContain('/checkout: SITE-08 a payment page is not noindex');
    const linked = site({
      '/pricing': page('/pricing', { main: '<h1>T</h1><a href="/checkout">Subscribe now</a>' }),
    });
    expect(await run(linked)).toContain(
      '/pricing: SITE-08 links to /checkout, which nothing links to in coming-soon mode',
    );
    // Live mode's pricing page links the checkout (SITE.md §1).
    expect(await run(linked, 'live')).toEqual([]);
    // The app-link exception is for links on those two pages only, not for resources on them.
    const loads = site({
      '/thank-you': page('/thank-you', {
        noindex: true,
        footer: '',
        main: '<h1>T</h1><img src="https://app.dotpane.com/x.png" alt="">',
      }),
    });
    expect(await run(loads)).toContain(
      '/thank-you: SITE-08 links to the app (https://app.dotpane.com/x.png)',
    );
    // Every other page still needs the footer; the payment pages do not.
    expect((await run(site())).some((e) => e.includes('SITE-12'))).toBe(false);
  });

  it('TC-SITE-022 Paddle.js is on /checkout and /pay exactly when the build has Paddle', async () => {
    const tag = `<script src="${PADDLE_SCRIPT}"></script>`;
    const slot = '<div data-checkout data-paddle-token="test_x"></div>';
    const paySlot = '<div data-pay data-paddle-token="test_x"></div>';
    const payPage = page('/pay', {
      noindex: true,
      footer: '',
      head: `${tag}<script type="module" src="/_assets/a.js"></script>`,
      main: `<h1>Your order</h1>${paySlot}`,
    });
    const withPaddle = site(
      {
        '/checkout': page('/checkout', {
          noindex: true,
          footer: '',
          head: `${tag}<script type="module" src="/_assets/a.js"></script>`,
          main: `<h1>Dotpane Pro</h1>${slot}`,
        }),
        '/pay': payPage,
      },
      [{ file: '_assets/a.js', content: '' }],
    );
    expect(await run(withPaddle, 'coming-soon', true)).toEqual([]);
    expect(await run(withPaddle, 'coming-soon', false)).toEqual(
      expect.arrayContaining([
        '/checkout: SITE-07 /checkout loads Paddle.js but the build has no Paddle variables',
        '/checkout: /checkout has a checkout but the build has no Paddle variables',
        '/pay: SITE-07 /pay loads Paddle.js but the build has no Paddle variables',
        '/pay: /pay has a checkout but the build has no Paddle variables',
      ]),
    );
    expect(await run(site(), 'coming-soon', true)).toEqual(
      expect.arrayContaining([
        '/checkout: SITE-07 the build has Paddle but /checkout does not load Paddle.js once',
        '/checkout: the build has Paddle but /checkout has no checkout',
        '/pay: SITE-07 the build has Paddle but /pay does not load Paddle.js once',
        '/pay: the build has Paddle but /pay has no checkout',
      ]),
    );
    // /pay needs its own slot: the checkout's does not count there.
    const wrongSlot = await run(
      site({
        '/pay': page('/pay', { noindex: true, footer: '', head: tag, main: `<h1>T</h1>${slot}` }),
      }),
      'coming-soon',
      true,
    );
    expect(wrongSlot).toContain('/pay: the build has Paddle but /pay has no checkout');
    const elsewhere = await run(
      site({ '/pricing': page('/pricing', { head: tag }) }),
      'coming-soon',
      true,
    );
    expect(elsewhere).toContain(
      `/pricing: SITE-07 loads ${PADDLE_SCRIPT} outside the Paddle pages`,
    );
    expect(elsewhere).toContain(
      '/pricing: has a classic <script>; only module scripts from files are allowed',
    );
    // Any other classic or foreign script on /checkout is still refused.
    const extra = await run(
      site({
        '/checkout': page('/checkout', {
          noindex: true,
          footer: '',
          head: `${tag}<script src="https://cdn.example/x.js"></script>`,
          main: `<h1>Dotpane Pro</h1>${slot}`,
        }),
      }),
      'coming-soon',
      true,
    );
    expect(extra).toContain('/checkout: SITE-07 loads https://cdn.example/x.js from another host');
    expect(extra).toContain(
      '/checkout: has a classic <script>; only module scripts from files are allowed',
    );
  });

  it('TC-SITE-008 needs a noindex 404 page', async () => {
    expect(await run(site().filter((f) => f.file !== '404.html'))).toContain('SITE-08 no 404.html');
    expect(await run(site({ '/404': page('/404') }))).toContain(
      '/404: SITE-08 the not-found page is not noindex',
    );
  });

  it('finds broken internal links and fragments', async () => {
    const errors = await run(
      site({
        '/': page('/', {
          main: '<h1 id="top">T</h1><a href="#top">ok</a><a href="#nope">x</a><a href="/missing">x</a><a href="/pricing#faq">x</a><a href="/404">x</a><a href="javascript:alert(1)">x</a><a href="mailto:support@dotpane.com">m</a><a href="/og.png">i</a>',
        }),
      }),
    );
    expect(errors).toContain('/: links to missing #nope');
    expect(errors).toContain('/: links to /missing, which is not in the build');
    expect(errors).toContain('/: links to /pricing#faq, which has no such id');
    expect(errors).toContain('/: links to /404, which is not in the build');
    expect(errors).toContain('/: has a javascript: link');
    expect(errors.filter((e) => e.startsWith('/: '))).toHaveLength(5);
  });

  it('TC-SITE-012 needs a published date on docs pages and posts', async () => {
    const errors = await run(
      site({ '/blog/a-post': page('/blog/a-post', { main: '<h1>T</h1>' }) }),
    );
    expect(errors).toContain('/blog/a-post: SITE-11 has no published <time datetime>');
  });

  it('TC-SITE-013 needs the policies, pricing and contact in every footer', async () => {
    const errors = await run(
      site({ '/pricing': page('/pricing', { footer: '<footer><a href="/terms">t</a></footer>' }) }),
    );
    expect(errors).toContain('/pricing: SITE-12 footer has no link to /privacy');
    expect(errors).toContain('/pricing: SITE-12 footer has no link to /contact');
  });

  it('TC-SITE-040 needs the other apps in every footer, each marked as opening a new tab', async () => {
    expect((await run(site())).some((e) => e.includes('OQ-162'))).toBe(false);
    const errors = await run(
      site({
        '/pricing': page('/pricing', {
          footer: FOOTER.replace(
            '<a href="https://clipmer.app" target="_blank" rel="noopener">Clipmer <span class="visually-hidden">(opens in a new tab)</span></a>',
            '',
          ),
        }),
        '/contact': page('/contact', {
          main: '<h1>T</h1><a href="https://example.com/a" target="_blank">a</a><a href="https://example.com/b" target="_blank" rel="noopener">b</a>',
        }),
      }),
    );
    expect(errors).toContain('/pricing: OQ-162 footer has no link to https://clipmer.app');
    expect(errors).toContain(
      '/contact: OQ-162 https://example.com/a opens a new tab without rel="noopener"',
    );
    expect(errors).toContain(
      '/contact: OQ-162 https://example.com/a opens a new tab without saying so',
    );
    expect(errors).toContain(
      '/contact: OQ-162 https://example.com/b opens a new tab without saying so',
    );
    expect(errors.filter((e) => e.includes('OQ-162'))).toHaveLength(4);
  });

  it('TC-SITE-014 refuses dates in the future', async () => {
    const errors = await run(
      site({
        '/blog/a-post': page('/blog/a-post', {
          main: '<h1>T</h1><time datetime="2027-01-12">x</time>',
        }),
      }),
    );
    expect(errors).toContain('/blog/a-post: SITE-13 shows a date in the future (2027-01-12)');
  });

  it('TC-SITE-015 refuses raster images on the home page', async () => {
    const errors = await run(
      site({ '/': page('/', { main: '<h1>T</h1><img src="/og.png" alt="">' }) }),
    );
    expect(errors).toContain(
      '/: SITE-14 the home page shows a raster image; use the live demo until the app has this design',
    );
  });

  it('TC-SITE-015 allows the Gallery section’s pane pictures on the home page, and only those', async () => {
    const SITE14 =
      '/: SITE-14 the home page shows a raster image; use the live demo until the app has this design';
    const home = async (img: string) =>
      (await run(site({ '/': page('/', { main: `<h1>T</h1>${img}` }) }))).filter((e) =>
        e.startsWith('/: SITE-14'),
      );
    expect(await home('<img src="/gallery/stripe-balance.webp" alt="">')).toEqual([]);
    expect(await home('<img src="/gallery/stripe-balance.png" alt="">')).toEqual([SITE14]);
    expect(await home('<img src="/gallery/../og.webp" alt="">')).toEqual([SITE14]);
    expect(await home('<img src="/app-screenshot.webp" alt="">')).toEqual([SITE14]);
  });

  it('TC-SITE-018 the theme script is on every page once, in the head, and on no payment page (OQ-152)', async () => {
    // The fixture pages carry it: a build that has it everywhere passes, with no page allowed a
    // script of its own counted as having one.
    expect(await run(site())).toEqual([]);
    expect(THEME_SCRIPT.test('/_assets/theme.Ab3_x-9.js')).toBe(true);
    for (const other of [
      '/theme.js',
      '/_assets/theme.js',
      '/_assets/a.js',
      'https://x.example/_assets/theme.a.js',
    ])
      expect(THEME_SCRIPT.test(other), other).toBe(false);
    const missing = 'OQ-152 the page does not load the theme script once, in its head';
    const errors = await run(
      site({
        // Left out; in the body; twice; deferred (it would run after the first paint).
        '/contact': page('/contact', { theme: false }),
        '/terms': page('/terms', { theme: false, body: THEME }),
        '/privacy': page('/privacy', { head: THEME }),
        '/refund': page('/refund', {
          theme: false,
          head: '<script type="module" src="/_assets/theme.Ab3_x-9.js"></script>',
        }),
        // A payment page stays light and has no switch.
        '/thank-you': page('/thank-you', {
          noindex: true,
          footer: '',
          theme: true,
          main: '<h1>You’re on Pro.</h1>',
        }),
      }),
    );
    for (const address of ['/contact', '/terms', '/privacy', '/refund'])
      expect(errors, address).toContain(`${address}: ${missing}`);
    expect(errors).toContain('/thank-you: OQ-152 a payment page loads the theme script');
    // It is the only classic script a page may have, and it is not "a script of the page's own".
    expect(errors.some((e) => e.startsWith('/acceptable-use:'))).toBe(false);
  });

  it('TC-SITE-018 refuses scripts on pages without interactive parts, classic scripts and inline handlers', async () => {
    const errors = await run(
      site({
        '/contact': page('/contact', {
          body: '<script type="module" src="/_assets/a.css"></script>',
        }),
        '/terms': page('/terms', { body: '<script>alert(1)</script>' }),
        '/privacy': page('/privacy', { main: '<h1 onclick="x()">T</h1>' }),
      }),
    );
    expect(errors).toContain('/contact: SITE.md §5 this page may not ship JavaScript');
    expect(errors).toContain(
      '/terms: has a classic <script>; only module scripts from files are allowed',
    );
    expect(errors).toContain('/privacy: has an inline event handler');
  });
});
