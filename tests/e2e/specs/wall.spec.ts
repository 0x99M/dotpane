// The public canvas (FR-21, SEC-35) in real browsers: an owner picks one of their panes and
// sends it, the operator approves it, and someone with no account sees it running on the wall,
// opens it, and finds that its code can reach nothing and open nothing. Then the owner saves a
// picture with their pane in focus. And the wall window (OQ-147): the one page of the app that
// the public site may show inside its own.
import type { Page } from '@playwright/test';

import { APP_URL, USERCONTENT_ORIGIN } from '../support/env.ts';
import { choose } from '../support/dropdown.ts';
import { expect, test } from '../support/fixtures.ts';
import { approveWallPane, redrawWall } from '../support/stack.ts';

const files = {
  html: '<div class="promo"><h1 id="t">Pipekin</h1><button id="go" type="button">Try</button></div>',
  css: '.promo{box-sizing:border-box;height:100%;padding:18px;font:700 22px sans-serif;background:var(--dash-surface)}',
  // The pane tries both ways out and writes down what came of each.
  js: `const t = document.getElementById('t');
t.dataset.ready = '1';
document.getElementById('go').addEventListener('click', async () => {
  t.dataset.opened = String(await dash.openLink('https://evil.example/'));
  try {
    await dash.fetch('https://example.org/');
    t.dataset.fetch = 'answered';
  } catch (error) {
    t.dataset.fetch = String(error.code);
  }
});`,
  manifest: JSON.stringify({ name: 'Promo', size: { default: [4, 2] } }),
};

test('TC-E2E-067 the public canvas: sent, approved, seen by anyone, and nothing gets out', async ({
  signedIn: page,
  user,
  browser,
}) => {
  const pane = await user.app.pane('emitter', { name: 'Promo', files });

  // The owner's page: choose the pane, say what it is, send it.
  await page.goto('/wall/mine');
  await expect(page.getByRole('heading', { name: 'Your public pane' })).toBeVisible();
  await choose(page.getByRole('combobox', { name: 'The pane to show' }), { value: pane.id });
  const preview = page
    .getByRole('region', { name: 'As it will look on the wall' })
    .locator('[data-testid="pane-frame"] iframe')
    .contentFrame();
  await expect(preview.locator('#t[data-ready="1"]')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('textbox', { name: 'Name' }).fill('Pipekin');
  await page.getByRole('textbox', { name: 'By' }).fill('Pipekin');
  await page.getByRole('button', { name: 'SaaS', exact: true }).click();
  await page.getByRole('textbox', { name: 'Where a click goes' }).fill('https://pipekin.example');
  await page
    .getByRole('textbox', { name: 'One line about it' })
    .fill('A CRM for teams of one to five.');
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(
    page
      .getByRole('region', { name: 'Where your pane stands' })
      .getByRole('heading', { name: 'Waiting for review' }),
  ).toBeVisible();
  const mine = await user.app.call<{ entry: { id: string } }>('GET', '/wall/mine');
  const id = mine.entry.id;

  // Before it is approved, nobody else finds it.
  const anonymous = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  try {
    const visitor = await anonymous.newPage();
    expect((await visitor.request.get(`/api/v1/wall/panes/${id}`)).status()).toBe(404);

    approveWallPane(id);
    redrawWall();

    // Anyone, with no account: the pane is in the list, running.
    await visitor.goto('/wall');
    await expect(visitor.getByRole('heading', { name: 'The public canvas' })).toBeVisible();
    await expect(visitor.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await visitor.getByRole('searchbox', { name: 'Search the public panes' }).fill('Pipekin');
    const card = visitor.getByRole('listitem').filter({ hasText: 'by Pipekin' }).first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    // Opened: its own frame, sandboxed, with no host to connect to.
    await visitor.goto(`/wall?pane=${id}`);
    const dialog = visitor.getByRole('dialog', { name: 'Pipekin' });
    await expect(dialog).toBeVisible();
    const iframe = dialog.locator('[data-testid="pane-frame"] iframe');
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
    expect(new URL((await iframe.getAttribute('src')) ?? '').searchParams.get('net')).toBeNull();
    const frame = iframe.contentFrame();
    const title = frame.locator('#t[data-ready="1"]');
    await expect(title).toBeVisible({ timeout: 20_000 });
    // SEC-35: the pane asks to open a link and to call out; both are refused, with no dialog.
    await frame.locator('#go').click();
    await expect(title).toHaveAttribute('data-opened', 'false');
    await expect(title).toHaveAttribute('data-fetch', /.+/);
    expect(await title.getAttribute('data-fetch')).not.toBe('answered');
    await expect(visitor.getByRole('dialog', { name: 'Open this link?' })).toHaveCount(0);
    // The one way out is the page's own link, with no opener.
    const link = dialog.getByRole('link', { name: /Visit pipekin\.example/ });
    await expect(link).toHaveAttribute('href', 'https://pipekin.example');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow ugc');
    // A report from someone with no account.
    await dialog.getByRole('button', { name: 'Report this pane' }).click();
    await dialog.getByRole('textbox', { name: 'What is wrong with this pane?' }).fill('E2E check.');
    await dialog.getByRole('button', { name: 'Send report' }).click();
    await expect(visitor.getByText('Reported. Thank you.', { exact: true })).toBeVisible();
  } finally {
    await anonymous.close();
  }

  // The owner: public now, and (after the redraw) on today's wall or in the list. The visitor's
  // opening was counted (FR-21.10), and search engines may list the page (FR-21.12).
  const after = await user.app.call<{
    entry: { stats: { today: { shown: number; opened: number } } };
  }>('GET', '/wall/mine');
  expect(after.entry.stats.today.shown).toBeGreaterThan(0);
  expect(after.entry.stats.today.opened).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Where your pane stands' })).toContainText(
    /In the first rows today|On the wall/,
  );
  await page.goto('/wall');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /index, follow/);
  // The header's link; "Your pane here" in the wall's free places goes to the same page (OQ-160).
  await expect(page.getByRole('link', { name: 'Your pane', exact: true })).toBeVisible();
  const wall = page.getByRole('region', { name: 'Today’s wall' });
  await expect(wall).toBeVisible();
  // OQ-161: a young wall (the stack starts empty, so fewer than a dozen public panes) has Gallery
  // panes after the public ones, running in the same sandbox once near the screen, each with a
  // way to its Gallery page.
  const fromGallery = wall.locator('[data-wall-gallery]').first();
  await expect(fromGallery).toBeVisible();
  await fromGallery.scrollIntoViewIfNeeded();
  await expect(fromGallery.locator('iframe')).toBeAttached({ timeout: 20_000 });
  await expect(
    wall.getByRole('link', { name: /from the Gallery: see it in the Gallery$/ }).first(),
  ).toHaveAttribute('href', /^\/gallery\/[a-z0-9-]+$/);
  // A picture of the wall is drawn in the browser.
  await page.getByRole('button', { name: 'Save a picture' }).click();
  const picture = page.getByRole('dialog', { name: 'Save a picture of today’s wall' });
  await expect(picture.getByRole('button', { name: 'Download PNG' })).toBeEnabled({
    timeout: 30_000,
  });
  const download = page.waitForEvent('download');
  await picture.getByRole('button', { name: 'Download PNG' }).click();
  expect((await download).suggestedFilename()).toMatch(/^dotpane-wall-\d{4}-\d{2}-\d{2}\.png$/);
});

// OQ-147: the made-up public site of the compose stack (SITE_ORIGIN on web and usercontent).
const SITE = 'https://site.dotpane.test';
/** A page that frames `address`, and writes down every message that reaches it. */
const framing = (address: string) => `<!doctype html><title>A page that frames the app</title>
<body style="margin:0">
<iframe id="w" title="framed" src="${address}" style="display:block;width:1280px;height:760px;border:0"></iframe>
<script>
  window.said = [];
  addEventListener('message', (event) => {
    window.said.push({
      origin: event.origin,
      data: event.data,
      fromTheFrame: event.source === document.getElementById('w').contentWindow,
    });
  });
</script>`;

/**
 * Is the public canvas's heading in any frame of the page? Asked of each frame in turn, with a
 * time limit: a frame the browser refused to load has nothing to look into, each browser reports
 * that its own way, and Firefox never answers a question put to such a frame.
 */
async function showsTheWall(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const found = await Promise.race([
      frame
        .getByRole('heading', { name: 'The public canvas' })
        .count()
        .catch(() => 0),
      new Promise<number>((resolve) => {
        setTimeout(() => {
          resolve(0);
        }, 2000);
      }),
    ]);
    if (found > 0) return true;
  }
  return false;
}

test('TC-E2E-068 the wall window: the public site shows today’s wall, panes run under it, and nothing else of the app can be framed', async ({
  user,
  browser,
  browserName,
}) => {
  const pane = await user.app.pane('emitter', { name: 'Promo', files });
  await user.app.call('PUT', '/wall/mine', {
    paneId: pane.id,
    name: 'Windowkin',
    by: 'Windowkin',
    tagline: 'Seen from the site.',
    link: 'https://windowkin.example',
    categories: ['saas'],
  });
  const sent = await user.app.call<{ entry: { id: string } }>('POST', '/wall/mine/send');
  const id = sent.entry.id;
  approveWallPane(id);
  redrawWall();

  const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    // The headers, as anyone gets them: only the window names the site, and only the site.
    const headers = async (path: string) =>
      (await anonymous.request.get(`${APP_URL}${path}`)).headers()['content-security-policy'] ?? '';
    expect(await headers('/wall/window')).toContain(`frame-ancestors ${SITE}`);
    for (const path of ['/wall', '/sign-in', `/wall?pane=${id}`])
      expect(await headers(path), path).toContain("frame-ancestors 'none'");
    const windowAnswer = await anonymous.request.get(`${APP_URL}/wall/window`);
    expect(windowAnswer.status()).toBe(200);
    expect(windowAnswer.headers()['set-cookie']).toBeUndefined();
    expect(
      (await anonymous.request.get(`${APP_URL}/api/v1/wall`)).headers()['set-cookie'],
    ).toBeUndefined();

    await anonymous.route(`${SITE}/**`, (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: framing(
          `${APP_URL}${new URL(route.request().url()).searchParams.get('frame') ?? ''}`,
        ),
      }),
    );
    await anonymous.route('https://elsewhere.dotpane.test/**', (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: framing(`${APP_URL}/wall/window`),
      }),
    );
    // Only here, where the app is on this machine: Chromium asks before a page from the internet
    // (as it takes a page the test answers to be) may load one from the local network. In
    // production both are on the internet and nothing is asked.
    if (browserName === 'chromium')
      for (const origin of [SITE, 'https://elsewhere.dotpane.test'])
        await anonymous.grantPermissions(['local-network-access'], { origin });
    const visitor = await anonymous.newPage();
    await visitor.goto(`${SITE}/?frame=/wall/window`);
    const inWindow = visitor.locator('#w').contentFrame();
    await expect(inWindow.getByRole('heading', { name: 'The public canvas' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(inWindow.getByText(/on the wall · a new order in/)).toBeVisible();

    // The pane runs, two frames down: the site, the app's window, the pane's own frame, which
    // is sandboxed as ever, has no host to call, and asked for the site above the app.
    // (One of this file's panes, by its name: on a stack that has run before, the wall may be
    // full without this test's own, and may hold panes made by hand.)
    const paneFrame = inWindow
      .locator(
        '[data-testid="pane-frame"] iframe[title="Windowkin"], [data-testid="pane-frame"] iframe[title="Pipekin"]',
      )
      .first();
    await expect(paneFrame).toHaveAttribute('sandbox', 'allow-scripts');
    const src = new URL((await paneFrame.getAttribute('src')) ?? '');
    expect(src.origin).toBe(USERCONTENT_ORIGIN);
    expect([...src.searchParams.entries()]).toEqual([
      ['pic', 'net'],
      ['in', 'site'],
    ]);
    await expect(paneFrame.contentFrame().locator('#t[data-ready="1"]')).toBeVisible({
      timeout: 20_000,
    });
    // usercontent names the site above that frame, and above no other.
    const frameCsp = async (query: string) =>
      (await anonymous.request.get(`${src.origin}${src.pathname}${query}`)).headers()[
        'content-security-policy'
      ] ?? '';
    expect(await frameCsp('?pic=net&in=site')).toContain(`frame-ancestors ${APP_URL} ${SITE}`);
    expect(await frameCsp('?pic=net&in=site')).toContain("connect-src 'none'");
    expect(await frameCsp('?pic=net')).toMatch(new RegExp(`frame-ancestors ${APP_URL}$`));
    expect(await frameCsp('')).toMatch(new RegExp(`frame-ancestors ${APP_URL}$`));
    expect((await anonymous.request.get(`${src.origin}${src.pathname}?in=site`)).status()).toBe(
      400,
    );

    // The site was told, by the window and by nothing else: a wall is there, and how tall.
    await expect
      .poll(async () => {
        const said = await visitor.evaluate(
          () =>
            (
              window as unknown as {
                said: { origin: string; data: { show?: unknown }; fromTheFrame: boolean }[];
              }
            ).said,
        );
        return said.filter((m) => m.data.show === true);
      })
      .not.toEqual([]);
    const said = await visitor.evaluate(
      () =>
        (
          window as unknown as {
            said: { origin: string; data: Record<string, unknown>; fromTheFrame: boolean }[];
          }
        ).said,
    );
    for (const message of said) {
      expect(message.origin).toBe(APP_URL);
      expect(message.fromTheFrame).toBe(true);
      expect(Object.keys(message.data).sort()).toEqual(['height', 'show', 'type']);
      expect(message.data['type']).toBe('dotpane:wall-window');
    }
    expect(said.at(-1)?.data['height']).toBeGreaterThan(160);

    // A visitor with no account was given no cookie: not by the window, its calls or its panes.
    expect(await anonymous.cookies()).toEqual([]);

    // The window offers links only, and a click takes the whole tab to the public canvas.
    await expect(inWindow.getByRole('button')).toHaveCount(0);
    const open = inWindow
      .getByRole('link', { name: /^Open (Windowkin|Pipekin) on the public canvas$/ })
      .first();
    const opened = new URL((await open.getAttribute('href')) ?? '', APP_URL);
    expect(opened.pathname).toBe('/wall');
    expect(opened.searchParams.get('pane')).toMatch(/^[0-9a-f-]{36}$/);
    await expect(open).toHaveAttribute('target', '_top');
    await open.click();
    await visitor.waitForURL(opened.href);
    await expect(visitor.getByRole('dialog')).toBeVisible();

    // Another site frames the window: the browser refuses, and that page hears nothing.
    await visitor.goto('https://elsewhere.dotpane.test/');
    await visitor.waitForTimeout(1500);
    expect(await showsTheWall(visitor)).toBe(false);
    expect(await visitor.evaluate(() => (window as unknown as { said: unknown[] }).said)).toEqual(
      [],
    );
    // The site frames another page of the app, the public canvas itself: refused the same way.
    await visitor.goto(`${SITE}/?frame=/wall`);
    await visitor.waitForTimeout(1500);
    expect(await showsTheWall(visitor)).toBe(false);
    expect(await visitor.evaluate(() => (window as unknown as { said: unknown[] }).said)).toEqual(
      [],
    );
    // And the site's own page with the window does show it, so the two refusals above are the
    // browser's, not a page that failed to load.
    await visitor.goto(`${SITE}/?frame=/wall/window`);
    await expect.poll(() => showsTheWall(visitor), { timeout: 20_000 }).toBe(true);
  } finally {
    await anonymous.close();
  }
});
