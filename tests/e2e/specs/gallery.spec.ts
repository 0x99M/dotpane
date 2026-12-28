// The Gallery (TEST-PLAN §3.17, FR-13): find a pane by tag, use it on a canvas, add one from the
// canvas's Add pane dialog, and find the locked copies in My panes.
import type { Page } from '@playwright/test';

import { expect, test } from '../support/fixtures.ts';

const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true });
const frameOf = (page: Page, name: string) =>
  page.frameLocator(`article[aria-label="${name}"] [data-testid="pane-frame"] iframe`);

test('TC-E2E-032 Gallery: search by tag, use a pane on a canvas, add one from Add pane', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Gallery board');
  await page.goto('/panes');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Gallery', exact: true })
    .click();
  await expect(page).toHaveURL('/gallery');
  const list = page.getByRole('list', { name: 'Gallery panes' });
  await expect(list.getByRole('article').first()).toBeVisible();

  // Every card shows the pane itself: a picture the app serves, that loaded.
  const first = list.getByRole('article').first().locator('img');
  await expect(first).toHaveAttribute('src', /^\/pane-pictures\/[a-z0-9-]+\.webp$/);
  await expect
    .poll(() => first.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // Search by a service's name; a topic on the left narrows the same way.
  const search = page.getByRole('searchbox', { name: 'Search the Gallery' });
  await search.fill('paddle');
  await expect(list.getByRole('heading', { name: 'Paddle revenue' })).toBeVisible();
  const found = await list.getByRole('article').count();
  expect(found).toBeGreaterThanOrEqual(4);
  // The count is of panes this plan can add; the Max ones among the cards are said after it.
  const onMax = await list
    .getByRole('article')
    .filter({ has: page.getByText('Max', { exact: true }) })
    .count();
  expect(onMax).toBeGreaterThan(0);
  await expect(page.getByRole('status').filter({ hasText: 'matching' })).toHaveText(
    `${String(found - onMax)} panes matching “paddle”, and ${String(onMax)} more on Max`,
  );
  await search.fill('');

  // "Works without a key" leaves panes that need none; Clock is set up on its own page.
  const narrow = page.getByRole('navigation', { name: 'Narrow the Gallery' });
  await narrow.getByRole('button', { name: 'Works without a key' }).click();
  await expect(list.getByRole('heading', { name: 'Sortable table' })).toHaveCount(0);
  await search.fill('clock');
  await list.getByRole('link', { name: 'Clock', exact: true }).click();
  await expect(page).toHaveURL('/gallery/clock');
  await expect(
    page.getByRole('img', { name: 'Clock, as it looks with sample data' }),
  ).toBeVisible();
  await expect(page.getByLabel('Put it on')).toHaveAttribute('data-value', canvas.id);
  await page.getByLabel('Time zone, such as Europe/London (empty for your own)').fill('UTC');
  await page.getByRole('button', { name: 'Use this pane' }).click();
  await page.getByRole('button', { name: 'Open canvas' }).click();
  await expect(page).toHaveURL(`/c/${canvas.id}`);
  await expect(frameOf(page, 'Clock').locator('#time')).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
  await expect(frameOf(page, 'Clock').locator('#zone')).toHaveText('UTC');

  // Add pane (an Edit tool): a Gallery pane without keys is chosen and added.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Add pane' }).click();
  const add = page.getByRole('dialog', { name: 'Add pane' });
  // One search runs over the user's panes and the Gallery.
  await add.getByLabel('Search your panes and the Gallery').fill('drawing');
  await add
    .getByRole('list', { name: 'Gallery panes' })
    .getByRole('button', { name: 'Pixel pad', exact: true })
    .click();
  await add
    .getByRole('region', { name: 'Chosen pane' })
    .getByRole('button', { name: 'Add to canvas' })
    .click();
  await expect(add).toBeHidden();
  await expect(card(page, 'Pixel pad')).toBeVisible();

  // Both are locked copies in My panes; the editor shows no code.
  await page.goto('/panes');
  const row = page
    .getByRole('list', { name: 'Panes' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: 'Clock' }) });
  await expect(row.getByText('Gallery', { exact: true })).toBeVisible();
  await row.getByRole('link', { name: 'Clock' }).click();
  await expect(page.getByRole('heading', { name: "This pane's code stays closed" })).toBeVisible();
  await expect(page.locator('.monaco-editor')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('link', { name: 'Gallery board' })).toHaveAttribute(
    'href',
    `/c/${canvas.id}`,
  );
});
