// TEST-PLAN §3.24: the built site in a real browser. Every published page comes from the
// sitemap, plus the noindex payment pages and the not-found page, so a new page is covered
// without editing this file.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';

import { UNPUBLISHED, checkBuild, type BuiltFile } from '../src/checks/metadata.ts';
import { PADDLE } from '../src/lib/paddle.ts';
import {
  APP_URL,
  LIVE,
  OPENED,
  PAYMENT_PAGES,
  SITE_URL,
  WALL_WINDOW_FRAME,
  parseMode,
} from '../src/lib/site.ts';

/**
 * OQ-147: the live home page frames one page of the app, the wall window. No test may reach the
 * real app, so every context answers that host itself: with `page` (HTML to serve as the wall
 * window), or with an empty page, which never says there is a wall, as the app does with too
 * few public panes.
 */
async function standInForTheApp(context: BrowserContext, page = '<!doctype html><title>-</title>') {
  await context.route(`${APP_URL}/**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page }),
  );
}
const test = base.extend({
  context: async ({ context }, use) => {
    await standInForTheApp(context);
    await use(context);
  },
});

const DIST = new URL('../dist/', import.meta.url).pathname;
const sitemap = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
/**
 * The Gallery's pane pages (SITE-P21) are one template over 417 panes, so the browser runs a
 * sample of them: each kind of pane, a long name, a note, and the first and last. TC-SITE-019's
 * check:metadata still reads every one of them.
 */
const GALLERY_SAMPLE = new Set([
  'stripe-balance',
  'earthquakes',
  'sudoku',
  'f1-standings',
  'lemon-squeezy-subscriptions',
  'weather',
]);
const inSample = (path: string): boolean => {
  const m = /^\/gallery\/([a-z0-9-]+)$/.exec(path);
  return m === null || GALLERY_SAMPLE.has(m[1] ?? '');
};
const PAGES = [
  ...[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => (m[1] ?? '').slice(SITE_URL.length) || '/')
    .filter(inSample),
  ...Object.keys(PAYMENT_PAGES),
  '/no-such-page',
];

/** Paddle's hosts, which /checkout alone may reach, and only in a build with Paddle (SITE-07). */
const paddleHost = (url: string) => /^https:\/\/([a-z0-9-]+\.)*paddle\.com\//.test(url);
const WIDTHS = [390, 820, 1440];

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Pause the home-page demo with its own Pause button, as a visitor would, and let running
 * transitions end, so axe reads a still frame. Mid-fade text measured against a half-faded
 * card is not what a visitor reads, and made TC-SITE-010 fail on some runs.
 */
async function settle(page: Page): Promise<void> {
  for (const demo of await page.locator('[data-demo][data-demo-state="playing"]').all())
    await demo.locator('[data-toggle]').click();
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

test('TC-SITE-019 check:metadata passes on this build', async () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
    );
  const files: BuiltFile[] = walk(DIST).map((path) => {
    const file = relative(DIST, path).split(sep).join('/');
    return { file, content: /\.(html|xml|txt)$/.test(file) ? readFileSync(path, 'utf8') : '' };
  });
  const errors = await checkBuild(
    files,
    parseMode(process.env['SITE_MODE']),
    new Date().toISOString().slice(0, 10),
    { paddle: PADDLE !== undefined },
  );
  expect(errors).toEqual([]);
});

test('TC-SITE-036 the Gallery index doesn’t jump when its script arrives late on a phone (LR-31)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // A slow connection: the page's own scripts arrive two seconds after the HTML.
  await page.route('**/_assets/*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __shift: number };
    w.__shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[])
        if (!entry.hadRecentInput) w.__shift += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto('/gallery');
  // The script has run: the search shows and the list is paged.
  await expect(page.getByRole('searchbox', { name: 'Search the Gallery' })).toBeVisible();
  await expect(page.locator('[data-gallery-card]:visible')).toHaveCount(48);
  await page.waitForTimeout(300);
  const shift = await page.evaluate(() => (window as unknown as { __shift: number }).__shift);
  // Under 0.1 is "good" for Core Web Vitals; the page scored 0.257 before.
  expect(shift).toBeLessThan(0.1);
});

test('TC-SITE-026 the Gallery’s search, filters and paging, and a pane page’s Max tab', async ({
  page,
}) => {
  await page.goto('/gallery');
  const cards = page.locator('[data-gallery-card]:visible');
  const count = page.locator('[data-gallery-count]');
  await expect(cards).toHaveCount(48);
  await page.getByRole('button', { name: /^Show 48 more$/ }).click();
  await expect(cards).toHaveCount(96);

  await page.getByRole('searchbox', { name: 'Search the Gallery' }).fill('stripe balance');
  await expect(cards.first()).toContainText('Stripe balance');
  await expect(page).toHaveURL(/\?q=stripe\+balance$/);

  await page.getByRole('searchbox', { name: 'Search the Gallery' }).fill('');
  await page.getByRole('button', { name: /^Media and games/ }).click();
  await expect(page.getByRole('button', { name: /^Media and games/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  for (const kind of await page
    .locator('[data-gallery-card]:visible')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-cat'))))
    expect(kind).toBe('fun');

  await page.getByRole('button', { name: /^All/ }).click();
  await page.getByLabel('Needs no key').check();
  for (const kind of await page
    .locator('[data-gallery-card]:visible')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-kind'))))
    expect(kind).not.toBe('account');

  await page.getByRole('searchbox', { name: 'Search the Gallery' }).fill('zzzz-nothing');
  await expect(cards).toHaveCount(0);
  await expect(page.getByText('No pane matches.')).toBeVisible();
  await expect(count).toHaveText('0 of 0 panes shown');

  await page.goto('/gallery/stripe-balance');
  await expect(page.locator('h1')).toHaveText('Stripe balance');
  await expect(page.getByRole('img', { name: /^Stripe balance pane/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Stripe cash flow pane/ })).toBeHidden();
  await page.locator('label.gp-tab-max').click();
  await expect(page.getByRole('img', { name: /^Stripe cash flow pane/ })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Stripe balance pane/ })).toBeHidden();
  await expect(page.getByText('Balance and Payouts read access')).toBeVisible();
});

test('TC-SITE-026 the home page’s Gallery chips switch the wall of panes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const visible = page.locator('.lg-set:visible .lg-tile');
  await expect(visible.first().locator('img')).toHaveAttribute('src', '/gallery/weather-max.webp');
  await page.locator('label[for="lg-fun"]').click();
  await expect(visible.first().locator('img')).toHaveAttribute('src', '/gallery/sudoku.webp');
  await page.locator('label[for="lgm-weather"]').click();
  await expect(page.locator('.lg-spot:visible img').first()).toHaveAttribute(
    'src',
    '/gallery/weather.webp',
  );
});

/** A stand-in for the app's wall window: it posts `messages` to the page around it, then waits. */
const wallWindow = (messages: unknown[]) => `<!doctype html>
<title>The public canvas</title><body style="margin:0;background:#dfe7c8">
<h1>The public canvas</h1><a href="/wall" target="_top">See the whole wall</a>
<script>
  const messages = ${JSON.stringify(messages)};
  messages.forEach((m, i) => setTimeout(() => parent.postMessage(m, '*'), 50 * (i + 1)));
</script>`;
const SAYS = { type: WALL_WINDOW_FRAME.message, show: true, height: 620 };

test('TC-SITE-037 the wall window takes the demo’s place once the app says a wall is there (OQ-147)', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const box = page.locator('[data-wall-window]');
  const demo = page.locator('[data-demo]');
  if (!LIVE) {
    // Before the app is open the page has no window and asks nothing of the app (SITE-08).
    const asked: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(APP_URL)) asked.push(r.url());
    });
    await open(page, '/');
    await expect(box).toHaveCount(0);
    await expect(demo).toBeVisible();
    expect(asked).toEqual([]);
    return;
  }
  await context.unroute(`${APP_URL}/**`);
  await standInForTheApp(context, wallWindow([SAYS, { ...SAYS, height: 700 }]));
  await open(page, '/');
  await expect(box).toHaveAttribute('data-wall-window', 'shown');
  await expect(box).toBeVisible();
  await expect(demo).toBeHidden();
  const frame = box.locator('iframe');
  await expect(frame).toHaveAttribute('src', WALL_WINDOW_FRAME.src);
  await expect(frame).toHaveAttribute('title', 'Today’s public canvas, from the Dotpane app');
  await expect(frame).toHaveAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-top-navigation-by-user-activation',
  );
  // The height is the one the app's page asked for, the later one.
  await expect.poll(() => frame.evaluate((f) => f.getBoundingClientRect().height)).toBe(700);
  await expect(page.frameLocator('[data-wall-window] iframe').locator('h1')).toHaveText(
    'The public canvas',
  );
  // Nothing sideways, at a phone's width too.
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `sideways scroll at ${String(width)}px`,
    ).toBe(true);
  }
  // A click in the window takes the whole tab to the public canvas.
  await page.frameLocator('[data-wall-window] iframe').getByRole('link').click();
  await page.waitForURL(`${APP_URL}/wall`);
});

test('TC-SITE-037 the demo stays unless the app’s own page in that frame says so, in so many words (OQ-147)', async ({
  page,
  context,
}) => {
  const box = page.locator('[data-wall-window]');
  const demo = page.locator('[data-demo]');
  if (!LIVE) {
    // No window to speak to before the app is open; the test above holds that.
    await open(page, '/');
    await expect(box).toHaveCount(0);
    return;
  }
  const stays = async (messages: unknown[]) => {
    await context.unroute(`${APP_URL}/**`);
    await standInForTheApp(context, wallWindow(messages));
    await open(page, '/');
    await expect(box.locator('iframe')).toHaveCount(1);
    await page.waitForTimeout(400);
    await expect(box).not.toHaveAttribute('data-wall-window', 'shown');
    await expect(box).toBeHidden();
    await expect(demo).toBeVisible();
  };
  // Too few panes; another message; a height that is no height, or outside what the page accepts.
  await stays([{ ...SAYS, show: false }]);
  await stays([{ ...SAYS, type: 'something-else' }, 'show', null, 42]);
  await stays([
    { ...SAYS, show: 'true' },
    { ...SAYS, show: 1 },
  ]);
  await stays([
    { ...SAYS, height: '620' },
    { ...SAYS, height: 20 },
    { ...SAYS, height: 99_999 },
    { ...SAYS, height: null },
    { type: SAYS.type, show: true },
  ]);
  // The right words from the wrong place: this page itself says them, not the app's page in the
  // frame. (No other frame can: the page's CSP allows a frame from the app alone.)
  await stays([]);
  await page.evaluate((says) => {
    window.postMessage(says, '*');
  }, SAYS);
  await page.waitForTimeout(400);
  await expect(box).not.toHaveAttribute('data-wall-window', 'shown');
  await expect(demo).toBeVisible();
});

/** The page's ground colour, as the browser paints it. */
const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const LIGHT_GROUND = 'rgb(236, 238, 241)';
const DARK_GROUND = 'rgb(17, 19, 22)';
/**
 * Before any of the page's own scripts: note what `data-theme` is at the moment the <body>
 * starts, which is before anything can be painted. A page that set its theme later would show
 * the other theme first.
 */
async function watchTheme(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __themeAtBody?: string };
    new MutationObserver((_records, observer) => {
      if (document.querySelector('body') === null) return;
      w.__themeAtBody = document.documentElement.getAttribute('data-theme') ?? 'light';
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
}
const themeAtBody = (page: Page) =>
  page.evaluate(() => (window as unknown as { __themeAtBody?: string }).__themeAtBody);
const stored = (page: Page) => page.evaluate(() => window.localStorage.getItem('dp.theme'));
async function choose(page: Page, label: string): Promise<void> {
  await page.locator('header details[data-theme-menu] > summary').click();
  await page
    .locator('header details[data-theme-menu]')
    .getByRole('button', { name: label })
    .click();
}

test('TC-SITE-038 the theme switch: light unless chosen, each choice kept, set before the first paint, and no cookie (OQ-152)', async ({
  page,
  context,
}) => {
  await watchTheme(context);
  await page.setViewportSize({ width: 1440, height: 900 });
  // A first visit: light, with nothing kept.
  await open(page, '/pricing');
  expect(await page.locator('html').getAttribute('data-theme')).toBeNull();
  expect(await themeAtBody(page)).toBe('light');
  expect(await ground(page)).toBe(LIGHT_GROUND);
  expect(await stored(page)).toBeNull();
  const menu = page.locator('header details[data-theme-menu]');
  await expect(menu.locator('summary')).toBeVisible();
  await expect(menu.locator('summary')).toHaveAttribute('aria-label', 'Theme');

  // Dark: at once, kept, and the small menu closes.
  await choose(page, 'Dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await ground(page)).toBe(DARK_GROUND);
  expect(await stored(page)).toBe('dark');
  await expect(menu).not.toHaveAttribute('open', /.*/);
  await menu.locator('summary').click();
  await expect(menu.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  await expect(menu.getByRole('button', { name: 'Light' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open', /.*/);

  // Another page, and a reload: dark from the first moment, never light first.
  for (const path of ['/blog', '/docs/dash-fetch', '/']) {
    await open(page, path);
    expect(await themeAtBody(page), path).toBe('dark');
    expect(await ground(page), path).toBe(DARK_GROUND);
  }
  await page.reload({ waitUntil: 'networkidle' });
  expect(await themeAtBody(page)).toBe('dark');

  // Match my device: follows the device, both ways, and is kept as that choice.
  await open(page, '/pricing');
  await choose(page, 'Match my device');
  expect(await stored(page)).toBe('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await ground(page)).toBe(DARK_GROUND);
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await ground(page)).toBe(LIGHT_GROUND);
  await page.reload({ waitUntil: 'networkidle' });
  expect(await themeAtBody(page)).toBe('system');
  // Without that choice the device is not followed: a dark device still gets the light page.
  await choose(page, 'Light');
  expect(await page.locator('html').getAttribute('data-theme')).toBeNull();
  expect(await stored(page)).toBeNull();
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await ground(page)).toBe(LIGHT_GROUND);
  await page.emulateMedia({ colorScheme: 'light' });

  // The payment pages have no switch and stay light, whatever was chosen.
  await choose(page, 'Dark');
  await open(page, '/thank-you');
  expect(await page.locator('html').getAttribute('data-theme')).toBeNull();
  expect(await ground(page)).toBe(LIGHT_GROUND);
  await expect(page.locator('[data-theme-choice]')).toHaveCount(0);
  expect(await page.locator('script[src*="/theme."]').count()).toBe(0);

  // The choice is in this browser's storage and nowhere else: no cookie, here or on any page.
  expect(await context.cookies()).toEqual([]);
});

test('TC-SITE-038 Light chosen from the start keeps nothing; a phone has the switch in its menu; without scripts the page is light with no switch (OQ-152)', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '/pricing');
  await choose(page, 'Light');
  expect(await page.evaluate(() => window.localStorage.length)).toBe(0);
  expect(await page.locator('html').getAttribute('data-theme')).toBeNull();

  // A phone: the same three choices, in the folded menu.
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/pricing');
  await page.locator('header details.sn-more > summary').click();
  const row = page.locator('header .th-row');
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Dark' }).click();
  expect(await ground(page)).toBe(DARK_GROUND);
  expect(await stored(page)).toBe('dark');
  await row.getByRole('button', { name: /Device/ }).click();
  expect(await stored(page)).toBe('system');
  await row.getByRole('button', { name: 'Light' }).click();
  expect(await stored(page)).toBeNull();
  expect(await ground(page)).toBe(LIGHT_GROUND);

  // Scripts off: light, even on a device that asks for dark, and no switch that could do nothing.
  const context = await browser.newContext({ javaScriptEnabled: false, colorScheme: 'dark' });
  const plain = await context.newPage();
  await plain.goto('/pricing');
  expect(await plain.locator('html').getAttribute('data-theme')).toBeNull();
  await expect(plain.locator('header details[data-theme-menu]')).toBeHidden();
  await expect(plain.locator('h1')).toBeVisible();
  await context.close();
});

for (const path of ['/', '/pricing', '/gallery', '/docs/dash-fetch', '/blog/cors-error-fetch']) {
  test(`TC-SITE-038 axe finds no violations in the dark theme at 390 and 1440 px: ${path} (OQ-152)`, async ({
    page,
    context,
  }) => {
    await context.addInitScript(() => {
      window.localStorage.setItem('dp.theme', 'dark');
    });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, path);
      await settle(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
        `axe at ${String(width)}px, dark`,
      ).toEqual([]);
    }
  });
}

test('TC-SITE-039 a docs page: the current section is marked while reading, the code card stays in view, and the copy button copies it (OQ-152)', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '/docs/dash-fetch');
  const side = page.locator('nav.sd-side');
  const current = () => side.locator('.sd-subs a[aria-current]').allInnerTexts();
  // The side list holds this page's group, the page marked, and its sections under it.
  await expect(side.locator('a[aria-current="page"]')).toHaveText(/dash\.fetch/);
  expect(await side.locator('.sd-subs a').allInnerTexts()).toEqual([
    'Example',
    'Calls without a key',
    'Options',
    'The response',
    'Errors',
    'Limits',
  ]);
  // The bar names the docs' groups, with this page's group marked.
  await expect(page.locator('nav.sd-bar a[aria-current]')).toHaveText('SDK');

  // The code card: the page's own example, beside the text, and still there further down.
  const card = page.locator('.sd-body > .code-card');
  await expect(card).toHaveCount(1);
  expect(await card.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
  const text = await page.locator('.sd-body > p').first().boundingBox();
  const beside = await card.boundingBox();
  expect(beside?.x ?? 0).toBeGreaterThan((text?.x ?? 0) + (text?.width ?? 0));
  for (const id of ['options', 'errors']) {
    await page.evaluate((target) => {
      document.getElementById(target)?.scrollIntoView({ behavior: 'instant' });
    }, id);
    await expect.poll(current).toEqual([id === 'options' ? 'Options' : 'Errors']);
    const box = await card.boundingBox();
    expect(box?.y ?? -1, `the card at #${id}`).toBeGreaterThanOrEqual(0);
    expect(box?.y ?? 9999, `the card at #${id}`).toBeLessThan(200);
  }
  // A click in the side list goes to the section, and the section ends up marked.
  await side.locator('.sd-subs a', { hasText: 'Limits' }).click();
  await expect.poll(current, { timeout: 10_000 }).toEqual(['Limits']);
  // The reading line has moved, and the pill goes back to the top.
  expect(
    await page
      .locator('[data-ra-line]')
      .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a),
  ).toBeGreaterThan(0.5);
  await page.locator('[data-ra-top]').click();
  await expect
    .poll(() => page.evaluate(() => window.scrollY), { timeout: 10_000 })
    .toBeLessThan(400);

  // Copy copies the card's code, exactly what the page shows.
  const code = await card.locator('pre').innerText();
  expect(code).toContain("dash.fetch('https://api.github.com/user'");
  await card.getByRole('button', { name: 'Copy code' }).click();
  await expect(card.getByRole('button', { name: 'Copy code' })).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

  // A phone: the card is in the text where the page has it, the sections are chips, and the
  // side list is folded into "Docs menu".
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/docs/dash-fetch');
  expect(await card.evaluate((el) => getComputedStyle(el).position)).not.toBe('sticky');
  const order = await page.evaluate(() => {
    const top = (selector: string) =>
      (document.querySelector(selector)?.getBoundingClientRect().top ?? 0) + window.scrollY;
    return [top('#example'), top('.sd-body > .code-card'), top('#calls-without-a-key')];
  });
  expect(order[0]).toBeLessThan(order[1] ?? 0);
  expect(order[1]).toBeLessThan(order[2] ?? 0);
  await expect(side).toBeHidden();
  await expect(page.locator('nav.sd-chips')).toBeVisible();
  await expect(page.locator('details.sd-more > summary')).toHaveText(/Docs menu/);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
});

test('TC-SITE-039 a docs page without scripts: every word and the code are in the page once, where the Markdown has them (SITE-01, OQ-152)', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/docs/dash-fetch');
  // The card is the page's own <pre>, marked at build time: no copy of it anywhere.
  await expect(page.locator('pre[data-card]')).toHaveCount(1);
  await expect(page.locator('.code-card, .code-copy')).toHaveCount(0);
  const body = await page.locator('main').innerText();
  expect(body.split("dash.fetch('https://api.github.com/user'")).toHaveLength(2);
  for (const words of [
    'Calls without a key',
    'PROXY_URL_INVALID',
    'A call times out after 10 seconds.',
  ])
    expect(body.replaceAll('​', ''), words).toContain(words);
  await expect(page.locator('pre[data-card]')).toBeVisible();
  // The side list and its section links are plain links.
  await expect(page.locator('nav.sd-side .sd-subs a').first()).toHaveAttribute('href', '#example');
  // The reading line and the pill need the script: they are not shown.
  await expect(page.locator('[data-ra-top]')).toBeHidden();
  // A guide whose samples come in later steps has no card; its code stays in its steps.
  await page.goto('/docs/quickstart');
  await expect(page.locator('pre[data-card]')).toHaveCount(0);
  await expect(page.locator('main pre').first()).toBeVisible();
  await context.close();
});

test('TC-SITE-008 held-back addresses answer 404 until the site is live, and then 200', async ({
  request,
}) => {
  // LR-21: the check follows the mode the build ships in.
  const held = [...UNPUBLISHED, '/panes/live-requests-chart'];
  for (const path of [...(OPENED ? [] : held), '/no-such-page', '/404']) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(404);
    expect(await res.text()).toContain('noindex');
  }
  if (OPENED) for (const path of held) expect((await request.get(path)).status(), path).toBe(200);
});

for (const path of PAGES) {
  test.describe(path, () => {
    test('TC-SITE-001 the text is in the HTML with JavaScript off', async ({ browser }) => {
      const context = await browser.newContext({ javaScriptEnabled: false });
      const page = await context.newPage();
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      const text = await page.locator('main').innerText();
      expect(text.trim().length).toBeGreaterThan(40);
      await context.close();
    });

    test('TC-SITE-007 requests nothing from other hosts and sets no cookie', async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      const foreign: string[] = [];
      const framed: string[] = [];
      const errors: string[] = [];
      const refused = new Set<string>();
      page.on('request', (r) => {
        const url = r.url();
        if (url.startsWith('data:') || url.startsWith('blob:') || new URL(url).origin === origin)
          return;
        // OQ-147: the live home page frames the app's wall window, and asks nothing else of it.
        if (LIVE && path === '/' && url === WALL_WINDOW_FRAME.src) {
          framed.push(url);
          return;
        }
        // LR-21: /pay is a payment page like /checkout.
        if (path in PAYMENT_PAGES && PADDLE !== undefined && paddleHost(url)) return;
        foreign.push(url);
      });
      // LR-14: a request the page's own CSP refused never left the browser, though the browser
      // still reports that the page asked. The refusal's console error is judged below.
      page.on('requestfailed', (r) => {
        if (r.failure()?.errorText === 'csp') refused.add(r.url());
      });
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => {
        if (m.type() !== 'error' || m.text().includes('404 (Not Found)')) return;
        // LR-14: with the live token Paddle.js asks for ProfitWell's script, which the payment
        // pages' CSP refuses on purpose (no third party beyond Paddle, SITE-07). That refusal is
        // the browser's own message, not a fault of the page.
        if (path in PAYMENT_PAGES && PADDLE !== undefined && /profitwell/i.test(m.text())) return;
        errors.push(m.text());
      });
      const res = await page.goto(path, { waitUntil: 'networkidle' });
      await page.mouse.wheel(0, 20_000);
      await page.waitForTimeout(500);
      expect(foreign.filter((url) => !refused.has(url))).toEqual([]);
      expect(framed).toEqual(LIVE && path === '/' ? [WALL_WINDOW_FRAME.src] : []);
      expect(errors).toEqual([]);
      expect(res?.headers()['set-cookie']).toBeUndefined();
      // OQ-118: on a payment page Paddle sets a cookie of its own, on its own domain (the privacy
      // policy says so). The site still sets none, here or anywhere.
      const paddles = path in PAYMENT_PAGES && PADDLE !== undefined;
      const cookies = await context.cookies();
      expect(cookies.filter((c) => !(paddles && /(^|\.)paddle\.com$/.test(c.domain)))).toEqual([]);
    });

    test('TC-SITE-009 no horizontal scroll and every target is at least 44px tall', async ({
      page,
    }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await open(page, path);
        // Measure the page as it rests: the entrance animation starts at scale(0.98).
        await settle(page);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `horizontal scroll at ${width}px`).toBeLessThanOrEqual(0);
        const small = await page.evaluate(() => {
          const INLINE_PARENTS = new Set([
            'P',
            'LI',
            'TD',
            'TH',
            'DD',
            'FIGCAPTION',
            'BLOCKQUOTE',
            'SPAN',
            'EM',
            'STRONG',
            'SMALL',
          ]);
          const out: string[] = [];
          for (const el of document.querySelectorAll<HTMLElement>(
            'a[href], button, summary, select, input, [role="button"]',
          )) {
            if (el.closest('[data-demo]') !== null) continue;
            if (el.classList.contains('skip')) continue;
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden')
              continue;
            // Links inside running text are exempt (WCAG 2.5.8 inline exception).
            const parent = el.parentElement;
            if (
              getComputedStyle(el).display === 'inline' &&
              parent !== null &&
              INLINE_PARENTS.has(parent.tagName)
            )
              continue;
            if (r.height < 43.5)
              out.push(
                `${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 40)}" ${r.height.toFixed(1)}px`,
              );
          }
          return out;
        });
        expect(small, `targets under 44px at ${width}px`).toEqual([]);
      }
    });

    test('TC-SITE-010 axe finds no violations at 390 and 1440 px', async ({ page }) => {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await open(page, path);
        await settle(page);
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
          `axe at ${width}px`,
        ).toEqual([]);
      }
    });

    test('TC-SITE-011 nothing keeps moving when reduced motion is asked for', async ({
      browser,
    }) => {
      const context = await browser.newContext({ reducedMotion: 'reduce' });
      await standInForTheApp(context);
      const page = await context.newPage();
      // OQ-147: panes on the wall are other people's code and may move, so the wall window is
      // not loaded at all.
      const asked: string[] = [];
      page.on('request', (r) => {
        if (r.url().startsWith(APP_URL)) asked.push(r.url());
      });
      await open(page, path);
      await page.mouse.wheel(0, 20_000);
      await page.waitForTimeout(1500);
      const looping = await page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations === Infinity)
          .map((a) => (a as CSSAnimation).animationName || 'animation'),
      );
      expect(looping).toEqual([]);
      const demo = await page
        .locator('[data-demo]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-demo-state')));
      for (const state of demo) expect(state).not.toBe('playing');
      expect(asked).toEqual([]);
      await context.close();
    });
  });
}
