// Sharing a picture (FR-16.1–16.4, OQ-100) in real browsers: the panes draw themselves inside
// their sandboxed, cross-origin frames, the app lays them out, and the PNG is made on the device.
import { expect, test } from '../support/fixtures.ts';
import { setPlan } from '../support/stack.ts';

// A pane whose canvas fills with magenta, a colour nothing else in the picture uses, so the
// picture shows the pane's own pixels and not a placeholder card.
const files = {
  html: '<div class="pane"><p id="v" data-dash-private>$48,210</p><canvas id="c" width="120" height="60"></canvas></div>',
  css: '.pane{padding:8px;font:600 20px sans-serif} canvas{display:block}',
  js: `const c = document.getElementById('c').getContext('2d');
c.fillStyle = '#ff00ff';
c.fillRect(0, 0, 120, 60);
document.getElementById('v').dataset.ready = '1';`,
  manifest: JSON.stringify({ name: 'Magenta', size: { default: [4, 3] } }),
};

/** How many pixels of the preview are (nearly) magenta. */
function magentaPixels(img: HTMLImageElement): number {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return -1;
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let n = 0;
  for (let i = 0; i < data.length; i += 4)
    if ((data[i] ?? 0) > 230 && (data[i + 1] ?? 255) < 40 && (data[i + 2] ?? 0) > 230) n++;
  return n;
}

test('TC-E2E-050 Share makes a picture of the canvas from the panes’ own pixels', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Share test');
  const pane = await user.app.pane('emitter', { name: 'Magenta', files });
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  await user.app.place(canvas.id, pane.id, { x: 4, y: 0 });
  await page.goto(`/c/${canvas.id}`);
  const frames = page.locator('article[aria-label="Magenta"] [data-testid="pane-frame"] iframe');
  await expect(frames.first().contentFrame().locator('#v[data-ready="1"]')).toBeVisible();
  await expect(frames.last().contentFrame().locator('#v[data-ready="1"]')).toBeVisible();

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share “Share test”' });
  const preview = dialog.getByRole('img', { name: /^Preview of the picture of Share test/ });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole('button', { name: 'Copy picture' })).toBeEnabled();
  const size = await preview.evaluate((img: HTMLImageElement) => [
    img.naturalWidth,
    img.naturalHeight,
  ]);
  expect(size).toEqual([1600, 900]);
  // A post carries the invite link (FR-16.6). Its text is asked for from the bar (OQ-124).
  await dialog.getByRole('button', { name: 'Add your invite link' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Text for your post' })).toHaveValue(
    /^Share test, made with Dotpane\. Make yours: https?:\/\/[^/]+\/i\/[a-z0-9]{8}$/,
  );
  // Both panes drew themselves: two magenta blocks, well over a placeholder's nothing.
  expect(await preview.evaluate(magentaPixels)).toBeGreaterThan(2 * 60 * 30);

  // Square makes a square picture; the picture downloads as a PNG named after the canvas.
  await dialog.getByRole('button', { name: /^Square/ }).click();
  await expect
    .poll(() => preview.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([1080, 1080]);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download PNG' }).click();
  expect((await download).suggestedFilename()).toBe('share-test.png');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // One pane: its share button in View mode opens the dialog for that pane only.
  const card = page.getByRole('article', { name: 'Magenta' }).first();
  await card.hover();
  await card.getByRole('button', { name: 'Share Magenta' }).click();
  const one = page.getByRole('dialog', { name: 'Share “Magenta”' });
  await expect(one.getByRole('img', { name: /^Preview of the picture of Magenta/ })).toBeVisible({
    timeout: 20_000,
  });
  await expect(one.getByRole('checkbox', { name: 'Magenta' })).toHaveCount(0);
});

test('TC-E2E-051 on Free the Made with Dotpane mark can’t be turned off; on Pro it can', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Mark test');
  const pane = await user.app.pane('emitter', { name: 'Magenta', files });
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  // The specs' users are on Pro (fixtures.ts).
  const mark = page.getByRole('switch', { name: /Made with Dotpane/ });
  await expect(mark).toBeChecked();
  await expect(mark).toBeEnabled();

  // On Free (the pane keeps running: FR-12.7) the switch stays on and can't be changed.
  setPlan(user.email, 'free');
  await page.reload();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(mark).toBeChecked();
  await expect(mark).toBeDisabled();
  await expect(page.getByText('Stays on with Free. Pro and up can turn it off.')).toBeVisible();
});
