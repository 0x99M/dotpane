// My panes (TEST-PLAN §3.9; OQ-116, screen 10): the list with each pane's canvases by name,
// search and filters, "Add to a canvas" from a row, and the row's menu; on a phone, two lines a
// pane and the same actions in the menu.
import { APP_URL } from '../support/env.ts';
import { addSession, expect, newUser, test } from '../support/fixtures.ts';

test('TC-E2E-063 My panes: canvases by name, search and filters, Add to a canvas, rename', async ({
  signedIn: page,
  user,
}) => {
  const home = await user.app.canvas('Home base');
  const work = await user.app.canvas('Work room');
  const probe = await user.app.pane('props-probe');
  await user.app.pane('storage-counter');
  await user.app.pane('emitter', { version: false });
  await user.app.place(home.id, probe.id);
  await user.app.call('POST', '/gallery/clock/use', { name: 'Clock', canvasId: null });

  await page.goto('/panes');
  const list = page.getByRole('list', { name: 'Panes' });
  const row = (name: string) =>
    list.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
  await expect(
    row('props-probe').getByText('On Home base').filter({ visible: true }),
  ).toBeVisible();
  await expect(row('props-probe').getByText('Written by you · version 1')).toBeVisible();
  await expect(
    row('storage-counter').getByText('Not on a canvas').filter({ visible: true }),
  ).toBeVisible();
  await expect(row('Clock').getByText('The current time, redrawn every second.')).toBeVisible();
  // No version yet: the editor, not a canvas.
  await expect(
    row('emitter').getByRole('link', { name: 'Finish emitter in the editor' }),
  ).toBeVisible();

  // Filters and search.
  const show = page.getByRole('group', { name: 'Show' });
  await show.getByRole('button', { name: 'From the Gallery' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(row('Clock')).toBeVisible();
  await show.getByRole('button', { name: 'Not on a canvas' }).click();
  await expect(row('props-probe')).toHaveCount(0);
  await expect(row('storage-counter')).toBeVisible();
  await show.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search my panes' }).fill('counter');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search my panes' }).fill('');

  // Add to a canvas: the row then names it, and the pane is there.
  await row('storage-counter')
    .getByRole('button', { name: 'Add storage-counter to a canvas' })
    .click();
  const add = page.getByRole('dialog', { name: 'Add storage-counter to a canvas' });
  await add.getByRole('radio', { name: 'Work room' }).check();
  await add.getByRole('button', { name: 'Add to canvas' }).click();
  await expect(add).toBeHidden();
  await expect(
    row('storage-counter').getByText('On Work room').filter({ visible: true }),
  ).toBeVisible();

  // Rename from the row's menu.
  await page.getByRole('button', { name: 'More for storage-counter' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename pane' });
  await rename.getByLabel('Name').fill('Counter');
  await rename.getByRole('button', { name: 'Rename' }).click();
  await expect(rename).toBeHidden();
  await expect(row('Counter')).toBeVisible();

  await page.goto(`/c/${work.id}`);
  await expect(page.getByRole('article', { name: 'Counter', exact: true })).toBeVisible();

  // A phone: where the pane is and when it changed on the second line, nothing off the screen,
  // and Add to a canvas in the row's menu.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/panes');
  await expect(row('Counter').getByText(/^On Work room · /u)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'More for Clock' }).click();
  await page.getByRole('menuitem', { name: 'Add to a canvas' }).click();
  await expect(page.getByRole('dialog', { name: 'Add Clock to a canvas' })).toBeVisible();
});

test('TC-E2E-065 Free writes a pane, and sees the calls it gets once (OQ-136)', async ({
  browser,
  request,
}) => {
  const user = await newUser(request, 'free-writes', 'free');
  const context = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  await addSession(context, user.cookie);
  const page = await context.newPage();

  // My panes with no panes: New pane, on Free as on every plan.
  await page.goto('/panes');
  const ways = page.getByRole('region', { name: 'You have no panes yet' });
  await expect(ways.getByText(/On Pro and above/u)).toHaveCount(0);
  await ways.getByRole('button', { name: 'New pane' }).click();
  const dialog = page.getByRole('dialog', { name: 'New pane' });
  await dialog.getByLabel('Name').fill('Mine on Free');
  await dialog.getByRole('button', { name: 'Create and open' }).click();

  // The editor opens, not the page of a pane whose code stays closed.
  await expect(page).toHaveURL(/\/panes\/[0-9a-f-]{36}$/u);
  await expect(page.getByRole('button', { name: 'Save version' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /code stays closed/u })).toHaveCount(0);

  // The pane is in the list as written by this account.
  await page.goto('/panes');
  await expect(page.getByRole('link', { name: 'Mine on Free', exact: true })).toBeVisible();

  // Usage: the calls with a key are counted once, and none is used yet.
  await page.goto('/usage');
  const plan = page.getByRole('region', { name: 'Your plan' });
  await expect(plan.getByRole('meter', { name: 'Calls with a key' })).toHaveAttribute(
    'aria-valuetext',
    '0 / 10,000, once',
  );
  await expect(plan.getByText(/they don’t start again/u)).toBeVisible();
  await context.close();
});
