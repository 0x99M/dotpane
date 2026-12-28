// Direct calls (SEC-27, OQ-95): a dash.fetch with no secret, to a host the pane declares, goes
// straight from the browser when the API allows it; it isn't one of the month's calls. A host the
// pane didn't declare is blocked by the frame's CSP before any request leaves.
import type { Page } from '@playwright/test';

import { expect, test } from '../support/fixtures.ts';

const frameOf = (page: Page, name: string) =>
  page.frameLocator(`article[aria-label="${name}"] [data-testid="pane-frame"] iframe`);

/** Stands in for a public API that allows browser calls (the stack has no internet). */
const API = 'data.direct-e2e.dev';
const UNDECLARED = 'other.direct-e2e.dev';

test('TC-E2E-037 a call without a secret goes from the browser, to declared hosts only', async ({
  signedIn: page,
  user,
}) => {
  const seen: string[] = [];
  await page.route(`https://${API}/**`, async (route) => {
    seen.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: '{"price":42}',
    });
  });
  const strays: string[] = [];
  await page.route(`https://${UNDECLARED}/**`, async (route) => {
    strays.push(route.request().url());
    await route.abort('blockedbyclient');
  });
  const pane = await user.app.pane('props-probe', {
    files: {
      manifest: JSON.stringify({ name: 'Direct', size: { default: [3, 2] }, network: [API] }),
      js: `const out = document.getElementById('out');
const res = await dash.fetch('https://${API}/price');
out.textContent = String((await res.json()).price);
try {
  await fetch('https://${UNDECLARED}/x');
  out.dataset.stray = 'reached';
} catch {
  out.dataset.stray = 'blocked';
}
out.dataset.done = 'yes';`,
    },
  });
  const canvas = await user.app.canvas('Direct');
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  const out = frameOf(page, 'props-probe').locator('#out');
  await expect(out).toHaveAttribute('data-done', 'yes');
  await expect(out).toHaveText('42');
  await expect(out).toHaveAttribute('data-stray', 'blocked');
  expect(seen).toEqual([`https://${API}/price`]);
  // The CSP stopped it in the frame: it never became a request.
  expect(strays).toEqual([]);
  // The browser's call wasn't one of Dotpane's.
  await page.goto('/usage');
  await expect(
    page
      .getByRole('region', { name: 'Calls this month' })
      .getByRole('meter', { name: 'Calls this month' }),
  ).toHaveAttribute('aria-valuetext', '0 / 100,000 this month');
});
