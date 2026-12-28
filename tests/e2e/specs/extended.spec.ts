// A pane's extended view (FR-23, TEST-PLAN §3.30) in real browsers: it opens when the pointer
// rests on the pane, over its neighbours and without moving them; the pane is told its new size;
// the keyboard reaches it; pinned, it stays and can be moved; and it is not there in Edit or on a
// canvas that turned extended views off.
import type { Page } from '@playwright/test';

import { expect, test } from '../support/fixtures.ts';

const NAME = 'Wide';
const files = {
  html: '<p id="out">…</p>',
  css: '#out{margin:0;padding:12px;font:600 14px sans-serif}',
  // The pane writes down every size it is told, as it is told it.
  js: `const out = document.getElementById('out');
dash.onResize((size) => {
  const now = size.cols + 'x' + size.rows + (size.extended === true ? ' extended' : '');
  out.dataset.now = now;
  out.textContent = now;
});
out.dataset.ready = '1';`,
  manifest: JSON.stringify({
    name: NAME,
    size: { default: [3, 2], min: [1, 1], max: [12, 12], extended: [6, 4] },
  }),
};

const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true });
const out = (page: Page) =>
  page
    .frameLocator(`article[aria-label="${NAME}"] [data-testid="pane-frame"] iframe`)
    .locator('#out');
const box = async (page: Page, name: string) => {
  const b = await card(page, name).boundingBox();
  if (b === null) throw new Error(`${name} is not on the page`);
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    w: Math.round(b.width),
    h: Math.round(b.height),
  };
};

test('TC-EXT-010 an extended view opens on a rest, from the keyboard, pins and moves; not in Edit, not when the canvas says Off', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Extended', { columns: 12, cellHeight: 64 });
  const pane = await user.app.pane('resize-probe', { name: NAME, files });
  const neighbour = await user.app.pane('resize-probe', { name: 'Next' });
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0, w: 3, h: 2 });
  await user.app.place(canvas.id, neighbour.id, { x: 3, y: 0, w: 4, h: 3 });
  await page.goto(`/c/${canvas.id}`);
  await expect(out(page)).toHaveAttribute('data-ready', '1', { timeout: 20_000 });
  const wide = card(page, NAME);
  const atRest = await box(page, NAME);
  const next = await box(page, 'Next');

  // The pointer rests on the pane: it opens over its neighbour, which stays where it is.
  await wide.hover();
  await expect(wide).toHaveAttribute('data-extended', 'open');
  await expect(out(page)).toHaveAttribute('data-now', '6x4 extended');
  await expect.poll(async () => (await box(page, NAME)).w).toBeGreaterThan(next.x - atRest.x + 40);
  expect((await box(page, NAME)).h).toBeGreaterThan(atRest.h);
  expect(await box(page, 'Next')).toEqual(next);

  // The pointer leaves: back to its place, and the pane is told its own size again.
  await page.mouse.move(2, 2);
  await expect(wide).not.toHaveAttribute('data-extended');
  await expect(out(page)).toHaveAttribute('data-now', '3x2');
  await expect.poll(() => box(page, NAME)).toEqual(atRest);

  // From the keyboard: the corner button opens it with focus on the way back; Esc closes it.
  const corner = page.getByRole('button', { name: `Open the extended view of ${NAME}` });
  const close = page.getByRole('button', { name: `Close the extended view of ${NAME}` });
  await corner.focus();
  await page.keyboard.press('Enter');
  await expect(wide).toHaveAttribute('data-extended', 'open');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(wide).not.toHaveAttribute('data-extended');
  await expect(corner).toBeFocused();

  // Pinned, it stays when the pointer is elsewhere, and moves by its six dots and by the arrows.
  await page.keyboard.press('Enter');
  await expect(wide).toHaveAttribute('data-extended', 'open');
  await page.getByRole('button', { name: `Keep ${NAME} open` }).click();
  await expect(wide).toHaveAttribute('data-extended', 'pinned');
  await expect(out(page)).toHaveAttribute('data-now', '6x4 extended');
  const grip = page.getByRole('button', { name: `Move ${NAME}. The arrow keys move it too.` });
  await expect(grip).toBeVisible();
  // Once it has stopped growing.
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await box(page, NAME));
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [300] },
    )
    .toBe(true);
  const open = await box(page, NAME);
  const handle = await grip.boundingBox();
  if (handle === null) throw new Error('the six dots are not on the page');
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 120, from.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await box(page, NAME)).x).toBe(open.x + 120);
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await box(page, NAME)).x).toBe(open.x + 120 - 16);
  await page.mouse.move(2, 2);
  await expect(wide).toHaveAttribute('data-extended', 'pinned');
  // Closed, it is back in its own place, not where it was moved to.
  await close.click();
  await expect(wide).not.toHaveAttribute('data-extended');
  await expect.poll(() => box(page, NAME)).toEqual(atRest);
  expect(await box(page, 'Next')).toEqual(next);

  // In Edit there is no extended view: the pane is being placed, not read.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(corner).toHaveCount(0);

  // A canvas whose owner turned extended views off has none.
  await user.app.call('PUT', `/canvases/${canvas.id}/view`, { opens: 'off' });
  await page.reload();
  await expect(out(page)).toHaveAttribute('data-ready', '1', { timeout: 20_000 });
  await expect(card(page, 'Next')).toBeVisible();
  await expect(corner).toHaveCount(0);
});
