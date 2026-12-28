// Secrets, storage, events, refresh and usage journeys (TEST-PLAN §3.17).
import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { MU, TEST_SECRET } from '../support/env.ts';
import { choose } from '../support/dropdown.ts';
import { addSession, expect, test, uniqueId } from '../support/fixtures.ts';

const frameOf = (page: Page, name: string) =>
  page.frameLocator(`article[aria-label="${name}"] [data-testid="pane-frame"] iframe`);

/** A key for a service the Gallery doesn't know: named, pasted, and sent only to the mock. */
async function createSecretInUi(page: Page) {
  await page.goto('/keys');
  await page.getByRole('button', { name: 'Add a key', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a key' });
  await dialog.getByRole('button', { name: /Something else/ }).click();
  await dialog.getByLabel('Name').fill('TEST_TOKEN');
  await dialog.getByLabel('Paste the key').fill(TEST_SECRET);
  const hosts = dialog
    .getByLabel('Where it may be sent', { exact: true })
    .and(page.locator('input'));
  await hosts.fill(MU);
  await hosts.press('Enter');
  await dialog.getByRole('button', { name: 'Save key' }).click();
  await expect(dialog).toBeHidden();
}

test('TC-E2E-024 secret end to end: data renders and the value appears nowhere in the browser', async ({
  signedIn: page,
  user,
  browser,
}, testInfo) => {
  await createSecretInUi(page);
  const key = page.getByRole('listitem', { name: 'TEST_TOKEN key' });
  await expect(key.getByText('dp_t…9c2e')).toBeVisible();
  await key.getByRole('button', { name: 'Replace the TEST_TOKEN key' }).click();
  await expect(page.getByLabel('New key')).toHaveValue('');
  await page.getByRole('button', { name: 'Cancel' }).click();

  const pane = await user.app.pane('secret-fetch');
  const canvas = await user.app.canvas('Secret');
  const placed = await user.app.place(canvas.id, pane.id);

  // From here on, record everything the browser sees.
  const har = testInfo.outputPath('secret.har');
  const context = await browser.newContext({ recordHar: { path: har, content: 'embed' } });
  await addSession(context, user.cookie);
  const tab = await context.newPage();
  const consoleText: string[] = [];
  tab.on('console', (m) => consoleText.push(m.text()));
  await tab.goto(`/c/${canvas.id}`);
  await tab.getByRole('button', { name: 'Edit', exact: true }).click();
  await tab.locator(`[data-instance="${placed.id}"]`).click();
  await tab.getByRole('toolbar', { name: 'Tools for secret-fetch' }).getByText('Options').click();
  const secrets = await user.app.call<{ id: string }[]>('GET', '/secrets');
  const options = tab.getByRole('dialog', { name: 'secret-fetch' });
  await choose(options.getByLabel('TEST_TOKEN (required)'), { value: secrets[0]?.id ?? '' });
  await options.getByRole('button', { name: 'Done' }).click();
  await tab.getByRole('button', { name: 'View', exact: true }).click();
  await expect(frameOf(tab, 'secret-fetch').locator('#echo')).toHaveAttribute('data-status', '200');
  await expect(frameOf(tab, 'secret-fetch').locator('#leak')).toHaveAttribute('data-status', /\d+/);

  const dom = [
    await tab.content(),
    ...(await Promise.all(tab.frames().map((f) => f.content()))),
  ].join('\n');
  await context.close();
  expect(dom).not.toContain(TEST_SECRET);
  expect(consoleText.join('\n')).not.toContain(TEST_SECRET);
  expect(readFileSync(har, 'utf8')).not.toContain(TEST_SECRET);
});

test('TC-E2E-025 deleting a key a pane uses lists its panes; afterwards the pane needs a key', async ({
  signedIn: page,
  user,
}) => {
  const secret = await user.app.secret('TEST_TOKEN', TEST_SECRET, [MU]);
  const pane = await user.app.pane('secret-fetch');
  const canvas = await user.app.canvas('Bound');
  const placed = await user.app.place(canvas.id, pane.id);
  await user.app.bind(placed.id, { TEST_TOKEN: secret.id });
  await page.goto('/keys');
  // The card already says which pane uses it.
  await expect(page.getByRole('list', { name: 'Panes that use the TEST_TOKEN key' })).toContainText(
    'secret-fetch',
  );
  await page.getByRole('button', { name: 'More for the TEST_TOKEN key' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete the TEST_TOKEN key?' });
  const stopping = dialog.getByRole('list', { name: 'Panes that will stop' });
  await expect(stopping).toContainText('secret-fetch');
  await expect(stopping.getByRole('link', { name: 'Bound' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete the key' }).click();
  await expect(dialog).toBeHidden();
  await page.goto(`/c/${canvas.id}`);
  await expect(page.getByText(/This pane needs a key before it can run:/)).toBeVisible();
});

test('TC-E2E-026 pane storage persists across reloads', async ({ signedIn: page, user }) => {
  const pane = await user.app.pane('storage-counter');
  const canvas = await user.app.canvas('Storage');
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  const frame = frameOf(page, 'storage-counter');
  await expect(frame.locator('#out')).toHaveText('0');
  await frame.getByRole('button', { name: 'Increment' }).click();
  await expect(frame.locator('#out')).toHaveText('1');
  await frame.getByRole('button', { name: 'Increment' }).click();
  await expect(frame.locator('#out')).toHaveText('2');
  await page.reload();
  await expect(frameOf(page, 'storage-counter').locator('#out')).toHaveText('2');
});

test('TC-E2E-027 events go from one pane to another on the same canvas', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Events');
  await user.app.place(canvas.id, (await user.app.pane('emitter')).id, { x: 0, y: 0 });
  await user.app.place(canvas.id, (await user.app.pane('listener')).id, { x: 6, y: 0 });
  await page.goto(`/c/${canvas.id}`);
  const listener = frameOf(page, 'listener').locator('#out');
  await expect(listener).toHaveText('no ticks');
  for (let i = 0; i < 3; i++)
    await frameOf(page, 'emitter').getByRole('button', { name: 'Emit' }).click();
  await expect(listener).toHaveAttribute('data-ticks', '1,2,3');
});

test('TC-E2E-028 refreshes pause while hidden or off screen, with one catch-up run on return', async ({
  signedIn: page,
  user,
}) => {
  // TEST-PLAN §7 R-15: emulate the host page's visibility.
  await page.addInitScript(() => {
    (window as unknown as { __setHidden: (hidden: boolean) => void }).__setHidden = (hidden) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (hidden ? 'hidden' : 'visible'),
      });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  const canvas = await user.app.canvas('Refresh');
  await user.app.place(canvas.id, (await user.app.pane('refresh-probe')).id, {
    x: 0,
    y: 0,
    w: 3,
    h: 2,
  });
  // A filler far below makes the canvas tall enough to scroll the probe out of view.
  await user.app.place(canvas.id, (await user.app.pane('props-probe')).id, { x: 0, y: 40 });
  await page.goto(`/c/${canvas.id}`);

  const runs = async () =>
    ((await frameOf(page, 'refresh-probe').locator('#out').getAttribute('data-times')) ?? '')
      .split(',')
      .filter((t) => t !== '')
      .map(Number);
  await expect.poll(async () => (await runs()).length).toBeGreaterThanOrEqual(2);

  const pausedWindow = async (pause: () => Promise<void>, resume: () => Promise<void>) => {
    await pause();
    const from = Date.now() + 1200; // a run already in flight may still land
    await page.waitForTimeout(5000);
    const to = Date.now();
    // Taken before resuming: the catch-up run may land before resume() returns.
    const back = Date.now();
    await resume();
    await expect
      .poll(async () => (await runs()).filter((t) => t >= back).length)
      .toBeGreaterThanOrEqual(1);
    const all = await runs();
    expect(
      all.filter((t) => t >= from && t <= to),
      'runs while paused',
    ).toEqual([]);
    // Exactly one catch-up run right away, then the normal 1 s schedule.
    expect(all.filter((t) => t >= back && t < back + 800)).toHaveLength(1);
  };

  await pausedWindow(
    () =>
      page.evaluate(() => {
        (window as unknown as { __setHidden: (h: boolean) => void }).__setHidden(true);
      }),
    () =>
      page.evaluate(() => {
        (window as unknown as { __setHidden: (h: boolean) => void }).__setHidden(false);
      }),
  );
  const scroller = page.getByTestId('canvas-grid').locator('xpath=..');
  await pausedWindow(
    () =>
      scroller.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      }),
    () =>
      scroller.evaluate((el) => {
        el.scrollTop = 0;
      }),
  );
});

test('TC-E2E-029 usage: calls, hit rate, templated URLs and the sidebar meter', async ({
  signedIn: page,
  user,
}) => {
  // LR-64: the pane puts the key in a query, to show that usage keeps the URL templated; its
  // owner allows that for this key.
  const secret = await user.app.secret('TEST_TOKEN', TEST_SECRET, [MU], 'anywhere');
  // A URL of this test's own: a cached answer without a secret is shared between users (SEC-28),
  // so another test asking for the same URL would turn this test's first call into a hit.
  const own = `/json?usage=${uniqueId()}`;
  const pane = await user.app.pane('props-probe', {
    files: {
      manifest: JSON.stringify({
        name: 'Usage',
        size: { default: [3, 2] },
        secrets: { TEST_TOKEN: { label: 'Token', hosts: [MU], required: true } },
        network: [MU],
      }),
      js: `for (let i = 0; i < 3; i++) await dash.fetch('https://${MU}${own}', { cache: 60 });
await dash.fetch('https://${MU}/echo?k={{secrets.TEST_TOKEN}}');
await dash.fetch('https://${MU}/echo');
document.getElementById('out').dataset.done = 'yes';`,
    },
  });
  const canvas = await user.app.canvas('Usage');
  const placed = await user.app.place(canvas.id, pane.id);
  await user.app.bind(placed.id, { TEST_TOKEN: secret.id });
  await page.goto(`/c/${canvas.id}`);
  await expect(frameOf(page, 'props-probe').locator('#out')).toHaveAttribute('data-done', 'yes');

  await page.goto('/usage');
  const month = page.getByRole('region', { name: 'Calls this month' });
  // Five requests: two answered from the cache, which aren't calls (FR-12.7).
  await expect(month.getByRole('meter', { name: 'Calls this month' })).toHaveAttribute(
    'aria-valuetext',
    '3 / 100,000 this month',
  );
  await expect(month.getByText('99,997 left', { exact: true })).toBeVisible();
  await expect(month).toContainText('2 more were answered from the cache and did not count.');
  // Which pane made them (OQ-116, screen 15).
  const byPane = page.getByRole('region', { name: 'Which panes use them' });
  await expect(byPane.getByRole('listitem')).toHaveText([/props-probe3$/u]);
  // The latest calls, in words; the address keeps the key as a placeholder (SEC-05).
  const latest = page.getByRole('list', { name: 'Latest calls' });
  await expect(latest.getByRole('listitem')).toHaveCount(5);
  await expect(latest.getByText(`GET ${MU}/echo?k={{secrets.TEST_TOKEN}}`)).toBeVisible();
  await expect(latest.getByText('From the cache · free')).toHaveCount(2);
  await expect(latest.getByText(/^Worked · /u)).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Failed · 0' })).toBeVisible();
  // The same count in the account menu.
  await page.getByRole('button', { name: /Account menu for/ }).click();
  await expect(page.getByRole('menu').getByRole('meter', { name: 'Proxy calls' })).toHaveAttribute(
    'aria-valuetext',
    '3 / 100,000 this month',
  );
});
