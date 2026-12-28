// Alerts from panes (FR-19) in real browsers: a pane on a canvas calls dash.alert once, a browser
// notification shows, the owner finds it under Alerts in Account, and Dotpane sends no email.
import { MAILPIT_URL } from '../support/env.ts';
import { expect, test } from '../support/fixtures.ts';

const files = {
  html: '<div class="pane"><p id="v">…</p></div>',
  css: '',
  js: `const r = await dash.alert({ title: 'Stock is low', body: '3 left of Blue mug', key: 'stock' });
document.getElementById('v').dataset.sent = String(r.sent);`,
  manifest: JSON.stringify({ name: 'Stock', size: { default: [4, 2] } }),
};

test('TC-E2E-057 a pane’s alert shows as a notification and in Account; no email is sent', async ({
  signedIn: page,
  user,
  request,
}) => {
  // Notifications allowed, and the window not in front (FR-19.4): the browser's Notification is
  // replaced by a recorder before the app loads, so every browser engine is checked the same way.
  await page.addInitScript(() => {
    const shown: string[] = [];
    Object.assign(window, { dpNotifications: shown });
    class Recorder {
      static permission = 'granted';
      static requestPermission = () => Promise.resolve('granted');
      onclick: (() => void) | null = null;
      constructor(title: string, options?: { body?: string }) {
        shown.push(`${title} | ${options?.body ?? ''}`);
      }
      close() {
        return undefined;
      }
    }
    Object.defineProperty(window, 'Notification', { configurable: true, value: Recorder });
    document.hasFocus = () => false;
  });
  const canvas = await user.app.canvas('Shop');
  const pane = await user.app.pane('emitter', { name: 'Stock', files });
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  await page.goto(`/c/${canvas.id}`);
  const frame = page
    .locator('article[aria-label="Stock"] [data-testid="pane-frame"] iframe')
    .contentFrame();
  await expect(frame.locator('#v[data-sent="true"]')).toBeVisible({ timeout: 20_000 });
  expect(
    await page.evaluate(() => (window as unknown as { dpNotifications: string[] }).dpNotifications),
  ).toEqual(['Stock is low | 3 left of Blue mug']);

  // Settings says one is new (OQ-116, screens 17 and 18); opening Alerts is looking at it.
  await page.goto('/account/plan');
  const section = page
    .getByRole('navigation', { name: 'Settings' })
    .getByRole('link', { name: /^Alerts/u });
  await expect(section).toContainText('1 new');
  await section.click();
  await expect(page).toHaveURL('/account/alerts');
  const alerts = page.locator('#alerts');
  await expect(alerts.getByText('1 new since you last looked')).toBeVisible();
  await expect(alerts.getByRole('listitem').filter({ hasText: 'Stock is low' })).toContainText(
    'New: ',
  );
  await expect(section).not.toContainText('new');
  await expect(alerts.getByText('Stock is low')).toBeVisible();
  await expect(alerts.getByText('3 left of Blue mug')).toBeVisible();
  await expect(alerts.getByRole('link', { name: 'Shop' })).toHaveAttribute(
    'href',
    `/c/${canvas.id}`,
  );

  // Dotpane sent no email for it (FR-19.3).
  const found = await request.get(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${user.email}" subject:"Stock is low"`)}`,
  );
  const { messages } = (await found.json()) as { messages: unknown[] };
  expect(messages).toEqual([]);
});
