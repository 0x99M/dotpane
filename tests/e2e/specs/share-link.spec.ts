// Read-only links (FR-17) in real browsers: the owner makes a link in the Share dialog, someone
// without an account opens it and sees the pane running with its private value blurred and
// nothing to edit, and the link stops working once the owner turns it off.
import { APP_URL } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';

const files = {
  html: '<div class="pane"><p id="v" data-dash-private>$48,210</p><p id="t">Visitors</p></div>',
  css: '.pane{padding:8px;font:600 20px sans-serif}',
  js: "document.getElementById('v').dataset.ready = '1';",
  manifest: JSON.stringify({ name: 'Revenue', size: { default: [4, 2] } }),
};

test('TC-E2E-054 a read-only link: made by the owner, opened without an account, turned off', async ({
  signedIn: page,
  user,
  browser,
}) => {
  const canvas = await user.app.canvas('Team metrics');
  const pane = await user.app.pane('emitter', { name: 'Revenue', files });
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share “Team metrics”' });
  // The link has its own tab next to the picture and people (FR-20.1).
  await dialog.getByRole('tab', { name: 'Link' }).click();
  await dialog.getByRole('button', { name: 'Make a link' }).click();
  const field = dialog.getByRole('textbox', { name: 'Read-only link' });
  await expect(field).toHaveValue(/\/v\/[0-9a-f]{32}[A-Za-z0-9_-]{22}$/);
  const url = await field.inputValue();

  // Someone with no account and no cookie.
  const anonymous = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  try {
    const viewer = await anonymous.newPage();
    await viewer.goto(new URL(url).pathname);
    await expect(viewer.getByRole('heading', { name: 'Team metrics' })).toBeVisible();
    await expect(viewer.getByText('Read-only')).toBeVisible();
    const frame = viewer
      .locator('article[aria-label="Revenue"] [data-testid="pane-frame"] iframe')
      .contentFrame();
    const value = frame.locator('#v[data-ready="1"]');
    await expect(value).toBeVisible({ timeout: 20_000 });
    // Blurring is on by default (FR-17.5): the private value is blurred, the label isn't.
    expect(await value.evaluate((el) => getComputedStyle(el).filter)).toContain('blur');
    // The pane says why, in its corner (OQ-116, screen 20).
    expect(
      await value.evaluate((el) =>
        getComputedStyle(el.ownerDocument.documentElement, '::after').content.replaceAll('"', ''),
      ),
    ).toBe('Blurred by the owner');
    expect(await frame.locator('#t').evaluate((el) => getComputedStyle(el).filter)).not.toContain(
      'blur',
    );
    // Nothing to change: no Edit, Add pane, settings or share controls.
    for (const name of [/^Edit$/, /Add pane/, /Settings/, /^Share$/])
      await expect(viewer.getByRole('button', { name })).toHaveCount(0);

    // The owner turns the link off; the viewer's next load says it doesn't work.
    await dialog.getByRole('button', { name: 'Turn off' }).click();
    await expect(dialog.getByText('The link is off. It no longer opens.')).toBeVisible();
    await viewer.reload();
    await expect(viewer.getByRole('heading', { name: 'This link doesn’t work' })).toBeVisible();
    // A link that was never one says the same, in the same words (OQ-116, screen 20).
    await viewer.goto('/v/not-a-link');
    await expect(viewer.getByRole('heading', { name: 'This link doesn’t work' })).toBeVisible();
    await expect(viewer.getByRole('link', { name: 'Go to dotpane.com' })).toHaveAttribute(
      'href',
      'https://dotpane.com',
    );
  } finally {
    await anonymous.close();
  }
});
