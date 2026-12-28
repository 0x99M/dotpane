// Boards (TEST-PLAN §3.17, FR-03.7–FR-03.11): the endless canvas in a real browser.
import type { Page } from '@playwright/test';

import { type App, expect, test } from '../support/fixtures.ts';

const board = (page: Page) => page.getByRole('region', { name: 'Board' });
const zoomOf = async (page: Page) => Number(await board(page).getAttribute('data-zoom'));
const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true });
const frameOf = (page: Page, name: string) =>
  page.frameLocator(`article[aria-label="${name}"] [data-testid="pane-frame"] iframe`);
const lightCard = (page: Page, name: string) =>
  page.getByRole('button', { name: `${name}: go to it` });

async function canvasOf(app: App, id: string) {
  return app.call<{
    kind: string;
    instances: { paneName: string; x: number; y: number; w: number; h: number }[];
    sections: { name: string }[];
  }>('GET', `/canvases/${id}`);
}

test('TC-E2E-038 a board: fit all, light cards, go to a pane, zoom, add near the middle, move, sections, remembered view', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Ops', { kind: 'board' });
  const near = await user.app.pane('props-probe', { name: 'Near' });
  const far = await user.app.pane('props-probe', { name: 'Far' });
  await user.app.place(canvas.id, near.id, { x: 0, y: 0 });
  await user.app.place(canvas.id, far.id, { x: 90, y: 0 });
  await user.app.pane('props-probe', { name: 'Third' });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`/c/${canvas.id}`);

  // First visit: everything on screen. That far apart, below 45%: light cards, no frames.
  await expect(board(page)).toBeVisible();
  await expect(lightCard(page, 'Near')).toBeVisible();
  await expect(lightCard(page, 'Far')).toBeVisible();
  await expect(page.locator('[data-pane-box] iframe')).toHaveCount(0);
  await expect(page.getByText(/Zoomed out: panes rest/)).toBeVisible();

  // Going to one runs it; the other, far off screen, stays unloaded (FR-03.9).
  await lightCard(page, 'Near').click();
  await expect(frameOf(page, 'Near').locator('#out')).toContainText('{');
  await expect(card(page, 'Far')).toHaveCount(0);

  // The pane list goes anywhere (FR-03.8).
  await page.getByRole('button', { name: 'Panes', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Panes on this board' })
    .getByRole('button', { name: 'Far', exact: true })
    .click();
  await expect(frameOf(page, 'Far').locator('#out')).toContainText('{');
  await expect(card(page, 'Near')).toHaveCount(0);
  await page.getByRole('button', { name: 'Panes', exact: true }).click();

  // Ctrl + scroll zooms; the keyboard zooms and fits.
  const before = await zoomOf(page);
  const box = await board(page).boundingBox();
  await page.mouse.move((box?.x ?? 0) + 40, (box?.y ?? 0) + 40);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeLessThan(before);
  await board(page).focus();
  await page.keyboard.press('0');
  await expect.poll(() => zoomOf(page)).toBe(1);

  // Add a pane (an Edit tool): it lands near the middle of the screen, on screen (FR-03.7).
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Add pane' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add pane' });
  await dialog.getByRole('button', { name: /Third/ }).click();
  await dialog.getByRole('button', { name: 'Add to canvas' }).click();
  await expect(card(page, 'Third')).toBeInViewport();
  const third = (await canvasOf(user.app, canvas.id)).instances.find((i) => i.paneName === 'Third');
  expect(third?.x).toBeGreaterThan(70);

  // Drag Third two cells left (the whole pane is the handle); the move is saved.
  const grip = card(page, 'Third').locator('.dp-drag-handle');
  const from = await grip.boundingBox();
  // Grab it well inside the card's rounded corner (20 px): 6 px in is a hair inside the curve
  // in Chromium and outside it in Firefox, where the press then pans the board.
  const x = (from?.x ?? 0) + 24;
  const y = (from?.y ?? 0) + 24;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 96 * 2, y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect
    .poll(async () =>
      (await canvasOf(user.app, canvas.id)).instances.find((i) => i.paneName === 'Third'),
    )
    .toMatchObject({ x: (third?.x ?? 0) - 2, y: third?.y });

  // A section, named, saved with the layout (FR-03.10).
  await page.getByRole('button', { name: 'Section', exact: true }).click();
  const editor = page.getByRole('group', { name: 'Section' });
  await editor.getByLabel('Name').fill('Money');
  await editor.getByLabel('Name').press('Enter');
  await expect
    .poll(async () => (await canvasOf(user.app, canvas.id)).sections.map((s) => s.name))
    .toEqual(['Money']);

  // The view is remembered on this device.
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const remembered = await zoomOf(page);
  await page.waitForTimeout(400);
  await page.reload();
  await expect.poll(() => zoomOf(page)).toBe(remembered);
  await expect(page.getByText('Money', { exact: true })).toBeVisible();
});

test('TC-E2E-039 a board under 768 px: a List of every pane first, or the Board to look around; no Edit (FR-03.11)', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Phone', { kind: 'board' });
  const second = await user.app.pane('props-probe', { name: 'Second' });
  const first = await user.app.pane('props-probe', { name: 'First' });
  await user.app.place(canvas.id, second.id, { x: 0, y: 6 });
  await user.app.place(canvas.id, first.id, { x: -8, y: 0 });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/c/${canvas.id}`);
  // A phone opens a board as a list of its panes, in reading order (OQ-116, screen 9).
  await expect
    .poll(() =>
      page
        .getByRole('list', { name: 'Panes' })
        .getByRole('article')
        .evaluateAll((panes) => panes.map((pane) => pane.getAttribute('aria-label'))),
    )
    .toEqual(['First', 'Second']);
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);

  // "Board" shows the board itself: at its first pane, large enough that panes run, no map.
  await page.getByRole('button', { name: 'Board', exact: true }).click();
  await expect(board(page)).toBeVisible();
  expect(await zoomOf(page)).toBeGreaterThanOrEqual(0.45);
  await expect(card(page, 'First')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Map', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Map of the board/ })).toHaveCount(0);

  // Drag to move around.
  const box = await board(page).boundingBox();
  const world = board(page).locator('.origin-top-left');
  const start = await world.getAttribute('style');
  const cx = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const cy = (box?.y ?? 0) + (box?.height ?? 0) - 160;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 60, cy - 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => world.getAttribute('style')).not.toBe(start);

  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Panes' })).toBeVisible();
});

test('TC-E2E-040 a board in Edit: choose several, align, make a section, move light cards (FR-03.12)', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Arrange', { kind: 'board' });
  const names = ['One', 'Two', 'Three'];
  const at = [
    { x: 0, y: 2 },
    { x: 5, y: 0 },
    { x: 10, y: 1 },
  ];
  for (const [n, name] of names.entries()) {
    const pane = await user.app.pane('props-probe', { name });
    await user.app.place(canvas.id, pane.id, { ...at[n], w: 4, h: 3 });
  }
  const positions = async () =>
    Object.fromEntries(
      (await canvasOf(user.app, canvas.id)).instances.map((i) => [i.paneName, [i.x, i.y]]),
    );
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await board(page).focus();
  await page.keyboard.press('0');

  // Shift + click chooses several; Align tops lines them up, saved.
  // A click on a board chooses a pane; its options are a button on the chosen-panes bar.
  await card(page, 'One').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .getByRole('toolbar', { name: 'Chosen panes' })
    .getByRole('button', { name: 'Options' })
    .click();
  await expect(page.getByRole('dialog', { name: 'One' }).getByLabel('Column')).toHaveValue('1');
  await page.keyboard.press('Escape');
  await card(page, 'Two').click({ modifiers: ['Shift'] });
  await card(page, 'Three').click({ modifiers: ['Shift'] });
  const bar = page.getByRole('toolbar', { name: 'Chosen panes' });
  await expect(bar.getByRole('status')).toHaveText('3 chosen');
  await bar.getByRole('button', { name: 'Align tops' }).click();
  await expect.poll(positions).toEqual({ One: [0, 0], Two: [5, 0], Three: [10, 0] });

  // A section around them, saved with the layout.
  await bar.getByRole('button', { name: 'Make a section' }).click();
  await expect
    .poll(async () => (await canvasOf(user.app, canvas.id)).sections.map((s) => s.name))
    .toEqual(['Section 1']);

  // Zoomed out to light cards: dragging one still moves it (2 cells right at this zoom).
  await bar.getByRole('button', { name: 'Let go of the chosen panes' }).click();
  for (let i = 0; i < 4; i += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
  const z = await zoomOf(page);
  expect(z).toBeLessThan(0.45);
  const light = page.getByRole('button', { name: 'Three: drag to move, press to choose' });
  const box = await light.boundingBox();
  const sx = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const sy = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 96 * 2 * z, sy, { steps: 6 });
  await page.mouse.up();
  await expect.poll(positions).toEqual({ One: [0, 0], Two: [5, 0], Three: [12, 0] });
});

test('TC-E2E-058 a pinch or Ctrl + scroll over a running pane zooms the board (OQ-96)', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Zoom over panes', { kind: 'board' });
  const pane = await user.app.pane('props-probe', { name: 'Big' });
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0, w: 8, h: 6 });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`/c/${canvas.id}`);
  await expect(frameOf(page, 'Big').locator('#out')).toContainText('{');
  const before = await zoomOf(page);

  // Over the pane's frame, which would otherwise keep the gesture.
  const frame = page.locator('article[aria-label="Big"] [data-testid="pane-frame"] iframe');
  const at = await frame.boundingBox();
  await page.mouse.move((at?.x ?? 0) + (at?.width ?? 0) / 2, (at?.y ?? 0) + (at?.height ?? 0) / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeLessThan(before);
  // A plain scroll over the pane stays the pane's: the zoom doesn't change.
  const after = await zoomOf(page);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  expect(await zoomOf(page)).toBe(after);
});
