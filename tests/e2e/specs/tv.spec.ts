// TV mode (FR-18) in real browsers: from the canvas header, the canvas alone on the screen with
// no sidebar and nothing to scroll, its controls hiding when idle; and a read-only link in TV
// mode, opened without an account.
import { APP_URL } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';

const files = {
  html: '<div class="pane"><p id="v">Ready</p></div>',
  css: '.pane{padding:8px;font:600 20px sans-serif}',
  js: "document.getElementById('v').dataset.ready = '1';",
  manifest: JSON.stringify({ name: 'Tall', size: { default: [6, 8] } }),
};

test('TC-E2E-055 TV mode fits the canvas on the screen; a link opens in TV mode without an account', async ({
  signedIn: page,
  user,
  browser,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const canvas = await user.app.canvas('Office screen');
  const pane = await user.app.pane('emitter', { name: 'Tall', files });
  // Taller together than the screen: 16 rows of 64 px.
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  await user.app.place(canvas.id, pane.id, { x: 6, y: 8 });
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('link', { name: 'TV mode' }).click();
  await expect(page).toHaveURL(new RegExp(`/tv/${canvas.id}$`));

  const frames = page.locator('article[aria-label="Tall"] [data-testid="pane-frame"] iframe');
  await expect(frames).toHaveCount(2);
  for (const frame of await frames.all())
    await expect(frame.contentFrame().locator('#v[data-ready="1"]')).toBeVisible({
      timeout: 20_000,
    });
  // No sidebar, no canvas header, nothing to edit; and nothing to scroll.
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add pane' })).toHaveCount(0);
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - window.innerWidth,
    y: document.documentElement.scrollHeight - window.innerHeight,
  }));
  expect(overflow.x).toBeLessThanOrEqual(0);
  expect(overflow.y).toBeLessThanOrEqual(0);
  // Both panes are on screen.
  for (const frame of await frames.all()) {
    const box = await frame.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(720 + 1);
  }
  // The controls hide after a few seconds without movement, and come back.
  const controls = page.getByTestId('tv-controls');
  await expect(controls).toHaveCSS('opacity', '0', { timeout: 10_000 });
  await page.mouse.move(300, 300);
  await page.mouse.move(320, 310);
  await expect(controls).toHaveCSS('opacity', '1');
  // They sit at the bottom, clear of the panes' top corners; Night darkens the room (OQ-116).
  const bar = await controls.boundingBox();
  expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeGreaterThan(720 - 60);
  await controls.getByRole('button', { name: 'Night' }).click();
  await expect(page.locator('[data-night]')).toHaveCSS('background-color', 'rgb(20, 22, 25)');
  await controls.getByRole('button', { name: 'Night' }).click();
  await expect(page.locator('[data-night]')).toHaveCount(0);
  await page.getByRole('link', { name: 'Exit TV mode' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${canvas.id}$`));

  // A read-only link in TV mode, with no account.
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share “Office screen”' });
  // The link has its own tab next to the picture and people (FR-20.1).
  await dialog.getByRole('tab', { name: 'Link' }).click();
  await dialog.getByRole('button', { name: 'Make a link' }).click();
  const url = await dialog.getByRole('textbox', { name: 'Read-only link' }).inputValue();
  const anonymous = await browser.newContext({
    baseURL: APP_URL,
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 720 },
  });
  try {
    const tv = await anonymous.newPage();
    await tv.goto(`${new URL(url).pathname}?tv=1`);
    await expect(tv.getByRole('main', { name: 'Office screen' })).toBeVisible();
    const shared = tv.locator('article[aria-label="Tall"] [data-testid="pane-frame"] iframe');
    await expect(shared).toHaveCount(2);
    await expect(shared.first().contentFrame().locator('#v[data-ready="1"]')).toBeVisible({
      timeout: 20_000,
    });
    await expect(tv.getByRole('link', { name: 'Exit TV mode' })).toHaveAttribute(
      'href',
      new URL(url).pathname,
    );
  } finally {
    await anonymous.close();
  }
});

test('TC-E2E-056 in TV mode a pane that stops comes back on its own', async ({
  signedIn: page,
  user,
}) => {
  test.setTimeout(180_000);
  const canvas = await user.app.canvas('Flaky screen');
  // Fails on its first run, works on the next: its storage counts the runs.
  const pane = await user.app.pane('emitter', {
    name: 'Flaky',
    files: {
      html: '<div class="pane"><p id="v">Ready</p></div>',
      css: '',
      js: `const n = (await dash.storage.get('runs')) ?? 0;
await dash.storage.set('runs', n + 1);
if (n === 0) throw new Error('first run fails');
document.getElementById('v').dataset.ready = '1';`,
      manifest: JSON.stringify({ name: 'Flaky', size: { default: [4, 3] } }),
    },
  });
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  await page.goto(`/tv/${canvas.id}`);
  const card = page.locator('article[aria-label="Flaky"]');
  await expect(card.getByText(/stopped/i)).toBeVisible({ timeout: 20_000 });
  await expect(
    card.locator('[data-testid="pane-frame"] iframe').contentFrame().locator('#v[data-ready="1"]'),
  ).toBeVisible({ timeout: 90_000 });
});
