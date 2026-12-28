// Every app screen fits a phone and a tablet (UI-BASIC §1, SITE-09's rule for the app): no page
// scrolls sideways, and no button, link or field sits outside the screen unless it is inside a
// strip that scrolls on purpose. TC-E2E-061.
import type { Page } from '@playwright/test';

import { APP_URL } from '../support/env.ts';
import { addSession, expect, newUser, test } from '../support/fixtures.ts';

interface Offender {
  what: string;
  left: number;
  right: number;
}

/** Controls that stick out of the screen, ignoring those inside a box that scrolls sideways. */
async function offScreen(page: Page): Promise<{ pageScroll: number; offenders: Offender[] }> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scrollsSideways = (el: Element | null): boolean => {
      for (let p = el?.parentElement ?? null; p !== null; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if ((o === 'auto' || o === 'scroll') && p.scrollWidth > p.clientWidth) return true;
      }
      return false;
    };
    const offenders: { what: string; left: number; right: number }[] = [];
    for (const el of document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="menuitem"]',
    )) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.visibility === 'hidden') continue;
      if (el.closest('[aria-hidden="true"], [inert]') !== null) continue;
      if (r.right <= width + 1 && r.left >= -1) continue;
      if (scrollsSideways(el)) continue;
      const label = el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 40);
      offenders.push({
        what: `${el.tagName.toLowerCase()} "${label}"`,
        left: Math.round(r.left),
        right: Math.round(r.right),
      });
    }
    return {
      pageScroll: document.documentElement.scrollWidth - width,
      offenders,
    };
  });
}

const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
] as const;

test('TC-E2E-061 every app screen fits a phone and a tablet', async ({ browser, request }) => {
  test.setTimeout(240_000);
  const user = await newUser(request, 'responsive', 'ultra');
  const canvas = await user.app.canvas('Responsive canvas with a long name to test wrapping');
  const pane = await user.app.pane('props-probe');
  await user.app.place(canvas.id, pane.id, { x: 0, y: 0 });
  const gallery = await user.app.call<{ slug: string }[]>('GET', '/gallery');
  const slug = gallery[0]?.slug ?? '';

  const routes = [
    '/',
    `/c/${canvas.id}`,
    '/panes',
    `/panes/${pane.id}`,
    '/gallery',
    `/gallery/${slug}`,
    '/market',
    '/keys',
    '/usage',
    '/account',
    '/account/details',
    '/account/plan',
    '/account/alerts',
    '/account/agents',
    '/account/groups',
    '/invite',
    '/shared',
    '/studio',
  ];

  const found: string[] = [];
  for (const size of SIZES) {
    const context = await browser.newContext({
      baseURL: APP_URL,
      viewport: { width: size.width, height: size.height },
      ignoreHTTPSErrors: true,
    });
    await addSession(context, user.cookie);
    const page = await context.newPage();
    for (const route of routes) {
      await page.goto(route);
      // Panes and lists load after the page; a pane that keeps polling never goes idle.
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
      // The page's own content, not a skeleton.
      await expect(page.locator('main')).toBeVisible();
      const { pageScroll, offenders } = await offScreen(page);
      if (pageScroll > 1)
        found.push(`${size.name} ${route}: the page scrolls ${pageScroll}px sideways`);
      for (const o of offenders)
        found.push(`${size.name} ${route}: ${o.what} at ${o.left}..${o.right}`);
    }
    await context.close();
  }
  expect(found, 'controls outside the screen').toEqual([]);
});
