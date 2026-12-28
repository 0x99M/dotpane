// dash.openLink in real browsers (FR-06.5, SEC-24): a click inside the sandboxed, cross-origin
// pane lets it ask; the app shows its own dialog; Cancel and Open answer the pane; Open opens a
// new tab with no opener. A call made without a click (from a timer) is refused, so a pane can't
// throw dialogs at the user on its own.
import { APP_URL } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';

const TARGET = `${APP_URL}/healthz?from=pane`;
const files = {
  html: '<div class="pane"><button id="go">Open the link</button><p id="out">-</p><p id="auto">-</p></div>',
  css: '.pane{padding:8px}',
  js: `
const out = document.getElementById('out');
const auto = document.getElementById('auto');
setTimeout(() => {
  dash.openLink(${JSON.stringify(TARGET)}).then(
    (r) => { auto.textContent = 'auto:' + r; },
    (e) => { auto.textContent = 'auto:' + e.code; },
  );
}, 7000);
document.getElementById('go').addEventListener('click', () => {
  out.textContent = 'asking';
  dash.openLink(${JSON.stringify(TARGET)}).then(
    (r) => { out.textContent = 'opened:' + r; },
    (e) => { out.textContent = 'error:' + e.code; },
  );
});`,
  manifest: JSON.stringify({ name: 'Links', size: { default: [4, 3] } }),
};

test('TC-E2E-034 a pane opens a link only from a click, through the app’s dialog', async ({
  signedIn: page,
  user,
  context,
}) => {
  const canvas = await user.app.canvas('Links');
  const pane = await user.app.pane('emitter', { name: 'Links', files });
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  const frame = page.frameLocator('article[aria-label="Links"] [data-testid="pane-frame"] iframe');

  // On its own, with no click (a timer 7 s after load): refused, and no dialog. The test
  // waits without touching the page first: Playwright's own evaluations, which its assertions
  // use, count as user gestures, and transient activation lasts about 5 s. 15 s leaves room
  // for a slow pane boot (WebKit), so the timer has surely fired before anything is checked.
  await page.waitForTimeout(15_000);
  await expect(frame.locator('#auto')).toHaveText('auto:FORBIDDEN');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A click: the app asks. Cancel answers false.
  await frame.getByRole('button', { name: 'Open the link' }).click();
  const dialog = page.getByRole('dialog', { name: 'Open this link?' });
  await expect(dialog).toContainText('The pane “Links” wants to open a page on localhost:3443');
  await expect(dialog).toContainText(TARGET);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(frame.locator('#out')).toHaveText('opened:false');

  // Again, and Open: a new tab at the link, without a window.opener; the pane hears true.
  await frame.getByRole('button', { name: 'Open the link' }).click();
  const popupPromise = context.waitForEvent('page');
  await page
    .getByRole('dialog', { name: 'Open this link?' })
    .getByRole('link', { name: 'Open localhost:3443' })
    .click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  expect(popup.url()).toBe(TARGET);
  expect(await popup.evaluate(() => window.opener === null)).toBe(true);
  await expect(frame.locator('#out')).toHaveText('opened:true');
  await popup.close();
});
