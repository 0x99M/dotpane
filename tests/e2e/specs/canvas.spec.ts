// Canvas journeys (TEST-PLAN §3.17, UI-BASIC §3.2).
import type { Page } from '@playwright/test';

import { USERCONTENT_ORIGIN } from '../support/env.ts';
import { choose } from '../support/dropdown.ts';
import { type App, expect, test, testEvents } from '../support/fixtures.ts';

const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true });
const frameOf = (page: Page, name: string) =>
  page.frameLocator(`article[aria-label="${name}"] [data-testid="pane-frame"] iframe`);
const grid = (page: Page) => page.getByTestId('canvas-grid');

async function layoutOf(app: App, canvasId: string) {
  const detail = await app.call<{
    instances: { id: string; x: number; y: number; w: number; h: number }[];
  }>('GET', `/canvases/${canvasId}`);
  return Object.fromEntries(
    detail.instances.map((i) => [i.id, { x: i.x, y: i.y, w: i.w, h: i.h }]),
  );
}

/** Waits until the grid stops changing width (a panel opening or closing re-flows it). */
async function settled(page: Page) {
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await grid(page).boundingBox());
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [300] },
    )
    .toBe(true);
}

async function edit(page: Page) {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}

/** Editing: a click on a placed pane chooses it, and Options is among its tools (OQ-132). */
async function options(page: Page, instanceId: string, name: string) {
  await page.locator(`[data-instance="${instanceId}"]`).click();
  await page
    .getByRole('toolbar', { name: `Tools for ${name}` })
    .getByText('Options')
    .click();
  const dialog = page.getByRole('dialog', { name, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('TC-E2E-004 canvas management: create, rename, reorder by drag and keyboard, delete', async ({
  signedIn: page,
  user,
}) => {
  await user.app.canvas('Alpha');
  await page.goto('/');
  const sidebar = page.getByRole('navigation', { name: 'Main' });
  const names = () => sidebar.getByRole('list', { name: 'Canvases' }).getByRole('link');

  await sidebar.getByRole('button', { name: 'New canvas' }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.getByLabel('Name').fill('Beta');
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  await expect(names()).toHaveText([/^Alpha/, /^Beta/]);

  // Rename by clicking the title.
  await page.getByRole('button', { name: 'Beta (rename)' }).click();
  await page.getByLabel('Canvas name').fill('Gamma');
  await page.getByLabel('Canvas name').press('Enter');
  await expect(names()).toHaveText([/^Alpha/, /^Gamma/]);

  // Reorder by keyboard (Alt+↑), then back by drag.
  await names().nth(1).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(names()).toHaveText([/^Gamma/, /^Alpha/]);
  // In steps, like a pointer: dnd-kit starts a drag only after the pointer has moved a little.
  const from = await names().nth(1).boundingBox();
  const to = await names().nth(0).boundingBox();
  await page.mouse.move((from?.x ?? 0) + 20, (from?.y ?? 0) + 10);
  await page.mouse.down();
  await page.mouse.move((to?.x ?? 0) + 20, (to?.y ?? 0) + 2, { steps: 15 });
  await page.mouse.up();
  await expect(names()).toHaveText([/^Alpha/, /^Gamma/]);
  await page.reload();
  await expect(names()).toHaveText([/^Alpha/, /^Gamma/]);

  // Pane counts.
  const pane = await user.app.pane('resize-probe');
  const canvases = await user.app.call<{ id: string; name: string }[]>('GET', '/canvases');
  const gamma = canvases.find((c) => c.name === 'Gamma');
  await user.app.place(gamma?.id ?? '', pane.id);
  await page.reload();
  await expect(sidebar.getByRole('link', { name: 'Gamma 1 pane' })).toBeVisible();

  // Delete with confirmation.
  await page.goto(`/c/${gamma?.id ?? ''}`);
  // Canvas settings is one of the Edit tools.
  await edit(page);
  await page.getByRole('button', { name: 'Canvas settings' }).click();
  await page.getByRole('button', { name: 'Delete canvas…' }).click();
  await page
    .getByRole('dialog', { name: 'Delete Gamma?' })
    .getByRole('button', { name: 'Delete canvas' })
    .click();
  await expect(page).not.toHaveURL(/Gamma/);
  await expect(names()).toHaveText([/^Alpha/]);
});

test('TC-E2E-005 canvas settings: columns and cell height re-render the grid; the layout stays; limits enforced', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Settings');
  const pane = await user.app.pane('resize-probe');
  const placed = await user.app.place(canvas.id, pane.id, { x: 2, y: 1, w: 4, h: 3 });
  await page.goto(`/c/${canvas.id}`);
  await expect(card(page, 'resize-probe')).toBeVisible();
  // What the pane's frame really measures, as the pane would be told it (checked below, once
  // the row height changes: a pane hears of its size when it changes).
  const told = async () => {
    const box = await card(page, 'resize-probe').locator('iframe').boundingBox();
    return `4x3 ${String(Math.floor(box?.width ?? 0))}x${String(Math.floor(box?.height ?? 0))}`;
  };
  await edit(page);
  await page.getByRole('button', { name: 'Canvas settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Canvas settings' });
  // The pane ends at column 6, so "Few · 6" is still on offer; an exact number is under "Other…".
  const columnChoices = dialog.getByRole('group', { name: 'Columns' });
  await expect(columnChoices.getByRole('button', { name: 'Few · 6' })).toBeEnabled();
  await columnChoices.getByRole('button', { name: 'Other…' }).click();
  const columns = dialog.getByRole('spinbutton', { name: 'Columns' });
  await columns.fill('30');
  await expect(dialog.getByText('Between 6 and 24')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await columns.fill('8');
  await dialog
    .getByRole('group', { name: 'Row height' })
    .getByRole('button', { name: 'Other…' })
    .click();
  await dialog.getByRole('spinbutton', { name: 'Row height (px)' }).fill('80');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const width = (await grid(page).boundingBox())?.width ?? 0;
  await expect(grid(page)).toHaveCSS('background-size', `${String(width / 8)}px 80px`);
  expect(await layoutOf(user.app, canvas.id)).toEqual({ [placed.id]: { x: 2, y: 1, w: 4, h: 3 } });
  // The pane is told the size its frame really has, 3 rows of 80 px less the gap round the
  // card: nothing is kept back for a name bar (OQ-116, screen 4).
  await expect
    .poll(
      async () =>
        (await frameOf(page, 'resize-probe').locator('#out').textContent()) === (await told()),
    )
    .toBe(true);
  expect((await card(page, 'resize-probe').locator('iframe').boundingBox())?.height).toBe(
    3 * 80 - 12,
  );
});

test('TC-E2E-006 the dots sit on the cell corners: background-size is one cell', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Dots', { columns: 12, cellHeight: 64 });
  const pane = await user.app.pane('resize-probe');
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  const box = await grid(page).boundingBox();
  const cell = (box?.width ?? 0) / 12;
  // Browsers serialise computed lengths to a few decimals (84.6667px for 1016 / 12), so compare
  // the numbers to within 0.01px rather than the strings.
  const px = (prop: 'backgroundSize' | 'backgroundPosition') =>
    grid(page).evaluate(
      (el, p) =>
        getComputedStyle(el)
          [p].split(' ')
          .map((v) => Number.parseFloat(v)),
      prop,
    );
  const near = (actual: number[], expected: number[]) =>
    actual.length === expected.length &&
    actual.every((v, i) => Math.abs(v - (expected[i] ?? NaN)) < 0.01);
  await expect.poll(async () => near(await px('backgroundSize'), [cell, 64])).toBe(true);
  await expect.poll(async () => near(await px('backgroundPosition'), [-cell / 2, -32])).toBe(true);
});

test('TC-E2E-007 View: no handles and the pane is interactive; Edit: handles', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Modes');
  const pane = await user.app.pane('emitter');
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  await expect(card(page, 'emitter').getByTitle('Drag to move')).toHaveCount(0);
  await frameOf(page, 'emitter').getByRole('button', { name: 'Emit' }).click();
  await expect(frameOf(page, 'emitter').locator('#out')).toHaveText('1');
  await edit(page);
  await expect(card(page, 'emitter').getByTitle('Drag to move')).toBeVisible();
});

test('TC-E2E-008 move and resize: no overlap, a size badge, and the layout persists', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Move');
  const pane = await user.app.pane('resize-probe');
  const a = await user.app.place(canvas.id, pane.id, { x: 0, y: 0, w: 4, h: 3 });
  const b = await user.app.place(canvas.id, pane.id, { x: 4, y: 0, w: 4, h: 3 });
  await page.goto(`/c/${canvas.id}`);
  await edit(page);
  const cards = page.getByRole('article', { name: 'resize-probe' });
  await expect(cards).toHaveCount(2);

  // Drag A onto B: collisions are prevented, so A doesn't end up overlapping B.
  const handleA = page.locator(`[data-instance="${a.id}"]`).getByTitle('Drag to move');
  const targetB = await page.locator(`[data-instance="${b.id}"]`).boundingBox();
  await handleA.hover();
  await page.mouse.down();
  await page.mouse.move((targetB?.x ?? 0) + 20, (targetB?.y ?? 0) + 20, { steps: 10 });
  await page.mouse.up();
  await settled(page);

  // Resize B from its corner, watching the badge.
  const corner = page
    .locator(`[data-instance="${b.id}"]`)
    .locator('xpath=..')
    .locator('.react-resizable-handle-se');
  const box = await corner.boundingBox();
  const cell = ((await grid(page).boundingBox())?.width ?? 0) / 12;
  await corner.hover();
  await page.mouse.down();
  await page.mouse.move((box?.x ?? 0) + cell * 2, (box?.y ?? 0) + 64, { steps: 10 });
  await expect(page.getByRole('status').filter({ hasText: /^\d+ × \d+$/ })).toHaveText('6 × 4');
  await page.mouse.up();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  const saved = await layoutOf(user.app, canvas.id);
  const overlap = (p: { x: number; y: number; w: number; h: number }, q: typeof p) =>
    p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
  expect(saved[b.id]).toMatchObject({ w: 6, h: 4 });
  expect(overlap(saved[a.id] ?? a, saved[b.id] ?? b)).toBe(false);
  await page.reload();
  expect(await layoutOf(user.app, canvas.id)).toEqual(saved);

  // OQ-132: a click chooses a pane. Its tools come to it, it has a handle on every side, and
  // the keyboard arranges it.
  await edit(page);
  const paneA = page.locator(`[data-instance="${a.id}"]`);
  await paneA.click();
  const tools = page.getByRole('toolbar', { name: 'Tools for resize-probe' });
  await expect(tools).toBeVisible();
  await expect(paneA.locator('xpath=..').locator('.react-resizable-handle-nw')).toBeVisible();
  await expect(
    page
      .locator(`[data-instance="${b.id}"]`)
      .locator('xpath=..')
      .locator('.react-resizable-handle-nw'),
  ).toBeHidden();
  await paneA.getByTitle('Drag to move').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  const was = saved[a.id] ?? a;
  await expect
    .poll(async () => (await layoutOf(user.app, canvas.id))[a.id])
    .toMatchObject({ y: was.y + 1, h: was.h + 1 });
  // Duplicate: the same pane again, the same size, without running into anything.
  await tools.getByRole('button', { name: 'Duplicate' }).click();
  await expect(cards).toHaveCount(3);
  const after = Object.values(await layoutOf(user.app, canvas.id));
  expect(after.filter((p) => p.w === was.w && p.h === was.h + 1)).toHaveLength(2);
  expect(after.some((p, i) => after.some((q, j) => i < j && overlap(p, q)))).toBe(false);
  // Back to viewing, nothing stays chosen.
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await expect(tools).toBeHidden();
});

test('TC-E2E-009 two tabs: the second save is a conflict', async ({
  signedIn: page,
  user,
  context,
}) => {
  const canvas = await user.app.canvas('Two tabs');
  const pane = await user.app.pane('resize-probe');
  const placed = await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto(`/c/${canvas.id}`);
    await edit(tab);
    await options(tab, placed.id, 'resize-probe');
  }
  const moveX = async (tab: Page, x: string) => {
    const field = tab
      .getByRole('dialog', { name: 'resize-probe' })
      .getByRole('spinbutton', { name: 'Column', exact: true });
    await field.fill(x);
    await field.press('Enter');
  };
  await moveX(page, '2');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await moveX(other, '5');
  await expect(
    other.getByRole('alert').filter({ hasText: 'Layout changed elsewhere — reload' }),
  ).toBeVisible();
});

test('TC-E2E-010 under 768 px: one column in reading order, no Edit, a menu button', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Mobile');
  const late = await user.app.pane('props-probe', { name: 'Second' });
  const early = await user.app.pane('props-probe', { name: 'First' });
  await user.app.place(canvas.id, late.id, { x: 0, y: 4 });
  await user.app.place(canvas.id, early.id, { x: 6, y: 0 });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/c/${canvas.id}`);
  // Panes have no name bar: their names are their labels.
  await expect
    .poll(() =>
      page
        .getByRole('list', { name: 'Panes' })
        .getByRole('article')
        .evaluateAll((panes) => panes.map((pane) => pane.getAttribute('aria-label'))),
    )
    .toEqual(['First', 'Second']);
  // No Edit on a phone; TV mode and Canvas settings are in the "more" menu.
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'More: TV mode and Canvas settings' }).click();
  await expect(page.getByRole('menuitem', { name: 'TV mode' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Canvas settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
});

test('TC-E2E-019 add pane: search, choose, first free spot; unversioned panes not listed', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Add');
  const placedPane = await user.app.pane('resize-probe', { name: 'Occupier' });
  await user.app.place(canvas.id, placedPane.id, { x: 0, y: 0, w: 4, h: 3 });
  await user.app.pane('props-probe', { name: 'Chosen' });
  await user.app.pane('props-probe', { name: 'Draft only', version: false });
  await page.goto(`/c/${canvas.id}`);
  // With panes on the canvas, "Add pane" is one of the Edit tools.
  await expect(page.getByRole('button', { name: 'Add pane' })).toHaveCount(0);
  await edit(page);
  await page.getByRole('button', { name: 'Add pane' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add pane' });
  await expect(dialog.getByRole('list', { name: 'Panes' })).toBeVisible();
  await expect(dialog.getByText('Draft only')).toHaveCount(0);
  await dialog.getByLabel('Search your panes and the Gallery').fill('chos');
  await dialog
    .getByRole('list', { name: 'Panes' })
    .getByRole('button', { name: /Chosen/ })
    .click();
  await dialog
    .getByRole('region', { name: 'Chosen pane' })
    .getByRole('button', { name: 'Add to canvas' })
    .click();
  await expect(dialog).toBeHidden();
  await expect(card(page, 'Chosen')).toBeVisible();
  const detail = await user.app.call<{ instances: { paneName: string; x: number; y: number }[] }>(
    'GET',
    `/canvases/${canvas.id}`,
  );
  // props-probe is 4×2 by default; the first free spot right of the 4×3 occupier is x=4, y=0.
  expect(detail.instances.find((i) => i.paneName === 'Chosen')).toMatchObject({ x: 4, y: 0 });
});

test('TC-E2E-020 a pane’s options: size and position, settings, keys, remove', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Panel');
  const probe = await user.app.pane('props-probe');
  const needs = await user.app.pane('needs-secret');
  const p = await user.app.place(canvas.id, probe.id, { x: 0, y: 0 });
  const n = await user.app.place(canvas.id, needs.id, { x: 6, y: 0 });
  const secret = await user.app.secret('TEST_TOKEN', 'dp_test_secret_value_7f3a9c2e', [
    'upstream.mock.dotpane.com',
  ]);
  await page.goto(`/c/${canvas.id}`);
  await edit(page);

  const panel = await options(page, p.id, 'props-probe');
  // The fourth row: rows read from 1 and are stored from 0 (OQ-121).
  await panel.getByLabel('Row', { exact: true }).fill('4');
  await panel.getByLabel('Row', { exact: true }).press('Enter');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect((await layoutOf(user.app, canvas.id))[p.id]).toMatchObject({ x: 0, y: 3 });
  await panel.getByLabel('Title').fill('Changed');
  await expect(frameOf(page, 'props-probe').locator('#out')).toContainText('"title":"Changed"');

  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel).toBeHidden();
  const bindPanel = await options(page, n.id, 'needs-secret');
  await choose(bindPanel.getByLabel('TEST_TOKEN (required)'), { value: secret.id });
  await expect(card(page, 'needs-secret').getByText(/needs a key before it can run/)).toHaveCount(
    0,
  );

  await bindPanel.getByRole('button', { name: 'Remove from canvas' }).click();
  await page
    .getByRole('dialog', { name: 'Remove needs-secret?' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(card(page, 'needs-secret')).toHaveCount(0);
});

test('TC-E2E-021 props apply live without reloading the frame', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Live props');
  const probe = await user.app.pane('props-probe');
  const placed = await user.app.place(canvas.id, probe.id);
  let loads = 0;
  page.on('framenavigated', (frame) => {
    if (frame.url().startsWith(USERCONTENT_ORIGIN)) loads += 1;
  });
  await page.goto(`/c/${canvas.id}`);
  await expect(frameOf(page, 'props-probe').locator('#out')).toContainText('"title":"Hello"');
  const before = loads;
  await edit(page);
  await (
    await options(page, placed.id, 'props-probe')
  )
    .getByLabel('Title', { exact: true })
    .fill('Live');
  await expect(frameOf(page, 'props-probe').locator('#out')).toContainText('"title":"Live"');
  expect(loads).toBe(before);
});

test('TC-E2E-022 a pane that needs a key: a card with its name, and a button that opens its options', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Needs');
  const needs = await user.app.pane('needs-secret');
  await user.app.place(canvas.id, needs.id);
  await page.goto(`/c/${canvas.id}`);
  const placeholder = card(page, 'needs-secret');
  await expect(placeholder.getByText(/This pane needs a key before it can run:/)).toBeVisible();
  // With no name bar, the card says which pane and which key.
  await expect(placeholder.getByText('needs-secret', { exact: true })).toBeVisible();
  await expect(placeholder.getByText('TEST_TOKEN', { exact: true })).toBeVisible();
  await expect(placeholder.locator('iframe')).toHaveCount(0);
  await placeholder.getByRole('button', { name: 'Choose a key' }).click();
  await expect(
    page.getByRole('dialog', { name: 'needs-secret' }).getByLabel('TEST_TOKEN (required)'),
  ).toBeVisible();
});

test('TC-E2E-023 a pane that throws stops alone; Reload remounts it', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Isolation');
  const throws = await user.app.pane('throws');
  const probe = await user.app.pane('refresh-probe');
  await user.app.place(canvas.id, throws.id, { x: 0, y: 0 });
  await user.app.place(canvas.id, probe.id, { x: 6, y: 0 });
  await page.goto(`/c/${canvas.id}`);
  const overlay = card(page, 'throws').getByRole('alert');
  await expect(overlay).toContainText(
    'This pane stopped: Error: fixture: thrown at module evaluation',
  );
  const runs = frameOf(page, 'refresh-probe').locator('#out');
  const first = Number(await runs.getAttribute('data-runs'));
  await expect
    .poll(async () => Number(await runs.getAttribute('data-runs')))
    .toBeGreaterThan(first);
  const mounts = async () =>
    (await testEvents(page)).filter((e) => e.type === 'mount' && e.title === 'throws').length;
  const before = await mounts();
  await overlay.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(mounts).toBe(before + 1);
  await expect(overlay).toContainText('This pane stopped');
});

test('TC-E2E-031 one frame per instance, each from the usercontent origin', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Frames');
  const pane = await user.app.pane('resize-probe');
  for (const x of [0, 3, 6, 9]) await user.app.place(canvas.id, pane.id, { x, y: 0, w: 3, h: 3 });
  await page.goto(`/c/${canvas.id}`);
  const frames = grid(page).locator('iframe');
  await expect(frames).toHaveCount(4);
  for (const frame of await frames.all()) {
    expect(new URL((await frame.getAttribute('src')) ?? '').origin).toBe(USERCONTENT_ORIGIN);
    expect(await frame.getAttribute('sandbox')).toBe('allow-scripts');
  }
});

test('TC-E2E-066 a dashboard has no top bar on a computer: its name and actions are in the side menu (OQ-141)', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('No bar');
  const pane = await user.app.pane('props-probe');
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  await page.goto(`/c/${canvas.id}`);
  const main = page.getByRole('main');
  const side = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('region', { name: 'This canvas' });
  await expect(side.getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(main.locator('header')).toHaveCount(0);
  // The page still has its heading, and the pane starts at the top of the screen.
  await expect(main.getByRole('heading', { level: 1, name: 'No bar' })).toBeAttached();
  const top = (await main.getByRole('article').first().boundingBox())?.y ?? Infinity;
  expect(top).toBeLessThan(40);

  // Edit from the side menu, and back to View.
  await side.getByRole('button', { name: 'Edit' }).click();
  await expect(side.getByRole('button', { name: 'Add pane' })).toBeVisible();
  await expect(side.getByRole('button', { name: 'Canvas settings' })).toBeVisible();
  await side.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'View' }).click();
  await expect(side.getByRole('button', { name: 'Add pane' })).toHaveCount(0);

  // With the side menu collapsed the same actions are icons under the same names.
  await page.getByRole('button', { name: 'Collapse the side menu' }).click();
  await expect(side.getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(side.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
  await expect(side.getByRole('link', { name: 'TV mode' })).toHaveAttribute(
    'href',
    `/tv/${canvas.id}`,
  );

  // A phone has no side menu on screen, so the short bar is back.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(main.locator('header')).toHaveCount(1);
  await expect(main.getByRole('heading', { level: 1, name: 'No bar' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
});
