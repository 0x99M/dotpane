// Accessibility (TEST-PLAN §3.18, NFR-04): axe on every screen in the listed states (zero serious
// or critical violations), a keyboard-only journey, and a DOM audit of names and focus.
import AxeBuilder from '@axe-core/playwright';
import type { Browser, Locator, Page } from '@playwright/test';

import { APP_URL, MU, TEST_SECRET } from '../support/env.ts';
import {
  addSession,
  expect,
  hydrated,
  newUser,
  test,
  uniqueId,
  type User,
} from '../support/fixtures.ts';
import { clearIpSignInLimits } from '../support/stack.ts';

/**
 * Firefox 159 (Playwright 1.65) segfaults its content process when axe resolves an ARIA ID
 * reference (e.g. `aria-labelledby`) on server-rendered elements, intermittently. Re-setting each
 * ID-reference attribute to its own value resets Firefox's relation state and avoids the crash.
 * The DOM is unchanged, so axe checks exactly the same page (OQ-74).
 */
async function refreshIdRefs(page: Page) {
  if (page.context().browser()?.browserType().name() !== 'firefox') return;
  await page.evaluate(() => {
    const attrs = [
      'aria-labelledby',
      'aria-describedby',
      'aria-controls',
      'aria-owns',
      'aria-activedescendant',
      'aria-errormessage',
      'aria-details',
      'aria-flowto',
    ];
    for (const el of document.querySelectorAll(attrs.map((a) => `[${a}]`).join(',')))
      for (const a of attrs) {
        const value = el.getAttribute(a);
        if (value !== null) el.setAttribute(a, value);
      }
  });
}

async function axe(page: Page, state: string) {
  await refreshIdRefs(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const serious = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) => `${v.id} (${String(v.impact)}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    );
  expect(serious, `axe: ${state}`).toEqual([]);
}

async function canvasWithPanes(user: User) {
  const canvas = await user.app.canvas('A11y canvas');
  const probe = await user.app.pane('props-probe');
  const placed = await user.app.place(canvas.id, probe.id, { x: 0, y: 0 });
  return { canvas, probe, placed };
}

test('TC-A11Y-001 sign-in: default, submitted, error', async ({ page }) => {
  await page.goto('/sign-in');
  await axe(page, 'sign-in default');
  // Every browser shares one IP; the per-IP limit is cleared as in the auth journeys (OQ-74).
  clearIpSignInLimits();
  await hydrated(page.getByLabel('Email'));
  await page.getByLabel('Email').fill(`e2e-a11y-${uniqueId()}@e2e.dotpane.test`);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  await axe(page, 'sign-in submitted');
  await page.goto('/sign-in?error=invite_required');
  await axe(page, 'sign-in error');
});

test('TC-A11Y-002 canvas: View mode with panes; empty canvas', async ({ signedIn: page, user }) => {
  const { canvas } = await canvasWithPanes(user);
  await page.goto(`/c/${canvas.id}`);
  await expect(page.getByRole('article', { name: 'props-probe' })).toBeVisible();
  await axe(page, 'canvas view');
  const empty = await user.app.canvas('Empty');
  await page.goto(`/c/${empty.id}`);
  await expect(page.getByRole('heading', { name: 'Start your canvas' })).toBeVisible();
  await axe(page, 'empty canvas');
});

test('TC-A11Y-014 the first-canvas page: as it opens, with Board chosen', async ({
  signedIn: page,
}) => {
  // A new account has no canvas, so `/` is the page that makes the first one (OQ-119).
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Create your first canvas' })).toBeVisible();
  const sample = page.getByRole('img', { name: /^A sample dashboard/ });
  await expect(sample).toBeVisible();
  // Every picture of the sample is there: a missing one would leave a blank tile.
  await expect
    .poll(() =>
      sample
        .locator('img')
        .evaluateAll((pictures) =>
          pictures.map(
            (p) => (p as HTMLImageElement).complete && (p as HTMLImageElement).naturalWidth > 0,
          ),
        ),
    )
    .toEqual(Array.from({ length: 7 }, () => true));
  await axe(page, 'first canvas');
  await hydrated(page.getByRole('radio', { name: 'Board', exact: true }));
  await page.getByRole('radio', { name: 'Board', exact: true }).check();
  await expect(page.getByRole('img', { name: /^A sample board/ })).toBeVisible();
  await axe(page, 'first canvas, Board chosen');
});

test('TC-A11Y-003 canvas: Edit mode, a pane’s options and the Add-pane dialog', async ({
  signedIn: page,
  user,
}) => {
  const { canvas, placed } = await canvasWithPanes(user);
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Options for props-probe' })).toBeVisible();
  await axe(page, 'edit mode');
  await page.locator(`[data-instance="${placed.id}"]`).click();
  const tools = page.getByRole('toolbar', { name: 'Tools for props-probe' });
  await expect(tools).toBeVisible();
  await axe(page, 'a chosen pane and its tools');
  await tools.getByText('Options').click();
  const options = page.getByRole('dialog', { name: 'props-probe' });
  await expect(options.getByLabel('Column')).toBeVisible();
  await axe(page, 'a pane’s options');
  await options.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Add pane' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Add pane' }).getByRole('list', { name: 'Panes' }),
  ).toBeVisible();
  await axe(page, 'add-pane dialog');
});

test('TC-A11Y-004 My panes and the New-pane dialog', async ({ signedIn: page, user }) => {
  // With no panes yet: the three ways a pane gets here (OQ-134).
  await page.goto('/panes');
  await expect(page.getByRole('heading', { name: 'You have no panes yet' })).toBeVisible();
  await axe(page, 'my panes, empty');
  await user.app.pane('props-probe');
  await page.goto('/panes');
  await expect(page.getByRole('link', { name: 'props-probe' })).toBeVisible();
  await axe(page, 'my panes');
  await page.getByRole('button', { name: 'New pane' }).first().click();
  await expect(page.getByRole('dialog', { name: 'New pane' })).toBeVisible();
  await axe(page, 'new-pane dialog');
});

// TC-A11Y-011 is three tests, one per state, each ending with its axe run. In Firefox the Gallery
// pages sometimes crash after axe has returned (never in Chromium or WebKit, never without axe;
// OQ-86), so nothing runs on a page after its scan.
test('TC-A11Y-011 the Gallery, narrowed and searched', async ({ signedIn: page }) => {
  await page.goto('/gallery');
  await expect(page.getByRole('heading', { name: 'Clock', exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Narrow the Gallery' })
    .getByRole('button', { name: 'Works without a key' })
    .click();
  await page.getByRole('searchbox', { name: 'Search the Gallery' }).fill('clock');
  await expect(page.getByRole('heading', { name: 'Clock', exact: true })).toBeVisible();
  await axe(page, 'gallery narrowed and searched');
});

test('TC-A11Y-011 a Gallery pane page with its setup', async ({ signedIn: page, user }) => {
  await user.app.canvas('A11y');
  await page.goto('/gallery/sortable-table');
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
  await expect(page.getByLabel('GITHUB_TOKEN (required)')).toBeVisible();
  await axe(page, 'gallery pane page');
});

test('TC-A11Y-005 pane editor with the console open and the validation error list', async ({
  signedIn: page,
  user,
}) => {
  const broken = JSON.stringify({ name: 'Broken', size: { default: [2, 2], min: [3, 3] } });
  const pane = await user.app.pane('props-probe', { version: false, files: { manifest: broken } });
  await page.goto(`/panes/${pane.id}`);
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.getByRole('button', { name: 'Save version' }).click();
  await expect(page.getByRole('alert', { name: 'Problems' })).toBeVisible();
  await axe(page, 'editor with problems and console');
});

test('TC-A11Y-006 keys: the cards, both steps of Add, Replace, Delete confirm', async ({
  signedIn: page,
  user,
}) => {
  await user.app.secret('TEST_TOKEN', TEST_SECRET, [MU]);
  await page.goto('/keys');
  await expect(page.getByRole('listitem', { name: 'TEST_TOKEN key' })).toBeVisible();
  await axe(page, 'keys');
  await page.getByRole('button', { name: 'Add a key', exact: true }).click();
  const add = page.getByRole('dialog', { name: 'Add a key' });
  await expect(add.getByRole('list', { name: 'Services' })).toBeVisible();
  await axe(page, 'add a key, step 1');
  // A click shows the service and what its key runs (OQ-127); "Continue" goes on.
  await add
    .getByRole('list', { name: 'Services' })
    .getByRole('button', { name: /GitHub/ })
    .click();
  await expect(add.getByRole('region', { name: 'The chosen service' })).toContainText('GitHub');
  await axe(page, 'add a key, step 1, a service chosen');
  await add.getByRole('button', { name: 'Continue with GitHub' }).click();
  await expect(page.getByRole('dialog', { name: 'Your GitHub key' })).toBeVisible();
  await axe(page, 'add a key, step 2');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Replace the TEST_TOKEN key' }).click();
  await expect(page.getByRole('dialog', { name: 'Replace the TEST_TOKEN key' })).toBeVisible();
  await axe(page, 'replace a key');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More for the TEST_TOKEN key' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete the TEST_TOKEN key?' })).toBeVisible();
  await axe(page, 'delete a key');
});

test('TC-A11Y-007 usage', async ({ signedIn: page }) => {
  await page.goto('/usage');
  await expect(
    page.getByRole('main').getByRole('meter', { name: 'Calls this month' }),
  ).toBeVisible();
  await axe(page, 'usage');
});

test('TC-A11Y-012 invite friends, and the Share dialog', async ({ signedIn: page, user }) => {
  await page.goto('/invite');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('.animate-pulse')).toHaveCount(0);
  await axe(page, 'invite');
  const { canvas } = await canvasWithPanes(user);
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Share “/ });
  await expect(dialog.getByRole('img', { name: /^Preview of the picture/ })).toBeVisible({
    timeout: 20_000,
  });
  await axe(page, 'share dialog');
});

/** An Ultra seller in a browser of their own, with a profile and a draft listing, on the studio. */
async function studioSeller(browser: Browser) {
  const context = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  try {
    const seller = await newUser(context.request, 'a11y-seller', 'ultra');
    const run = uniqueId();
    const pane = await seller.app.pane('props-probe', {
      name: 'Runway source',
      files: { html: `<p id="out">a11y ${run}</p>` },
    });
    await seller.app.call('PUT', '/studio/profile', {
      handle: `a11y-${run}`.slice(0, 30),
      displayName: 'A11y Seller',
      bio: 'Careful panes.',
      storeUrl: 'https://store.example.com',
    });
    await seller.app.call('POST', '/studio/listings', {
      paneId: pane.id,
      name: 'Runway',
      summary: 'Months of cash left.',
      description: '',
      tags: ['finance'],
      access: 'key',
      license: 'personal',
      licenseText: '',
      buyUrl: null,
      gumroadProductId: null,
      lemonSqueezyProductId: null,
    });
    await addSession(context, seller.cookie);
    const page = await context.newPage();
    await page.goto('/studio');
    const row = page.getByRole('list', { name: 'Your listings' }).getByRole('listitem');
    await expect(row.getByRole('button', { name: 'Publish: Runway' })).toBeVisible();
    return { context, page, pane, row };
  } catch (error) {
    await context.close();
    throw error;
  }
}

// TC-A11Y-013 is three tests, as TC-A11Y-011 is (OQ-74): Playwright's Firefox crashes on the
// action that follows an axe scan of the License keys tab, every time here, so that scan and the
// Profile tab's each end their own test. Every state is still scanned in all three browsers.
test('TC-A11Y-013 the Seller studio: listings, the listing form, publishing', async ({
  browser,
}) => {
  const { context, page, pane, row } = await studioSeller(browser);
  try {
    await axe(page, 'studio listings');

    await row.getByRole('button', { name: 'More for Runway' }).click();
    await page.getByRole('menuitem', { name: 'Edit listing' }).click();
    const form = page.getByRole('dialog', { name: 'Edit “Runway”' });
    await expect(form.getByLabel('Pane', { exact: true })).toHaveAttribute('data-value', pane.id);
    await axe(page, 'listing form, about');
    await form.getByRole('button', { name: 'Next: Price' }).click();
    await axe(page, 'listing form, price');
    await form.getByRole('button', { name: 'Next: License' }).click();
    await axe(page, 'listing form, license');
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();

    await row.getByRole('button', { name: 'Publish: Runway' }).click();
    const publish = page.getByRole('dialog', { name: 'Publish Runway?' });
    await expect(
      publish.getByRole('group', { name: 'The pane at three sizes' }).locator('iframe'),
    ).toHaveCount(3);
    await axe(page, 'publishing dialog');
  } finally {
    await context.close();
  }
});

test('TC-A11Y-013 the Seller studio: license keys', async ({ browser }) => {
  const { context, page } = await studioSeller(browser);
  try {
    await page.getByRole('tab', { name: 'License keys' }).click();
    await page.getByRole('group', { name: 'Which panes' }).getByText('Runway').click();
    await expect(page.getByRole('button', { name: 'Make 100 keys' })).toBeEnabled();
    await axe(page, 'license keys');
  } finally {
    await context.close();
  }
});

test('TC-A11Y-013 the Seller studio: profile', async ({ browser }) => {
  const { context, page } = await studioSeller(browser);
  try {
    await page.getByRole('tab', { name: 'Profile' }).click();
    await expect(page.getByRole('region', { name: 'What buyers see' })).toBeVisible();
    await axe(page, 'seller profile');
  } finally {
    await context.close();
  }
});

test('TC-A11Y-008 account and the Delete-account dialog', async ({ signedIn: page }) => {
  // Settings: the list of sections with the Account section beside it.
  await page.goto('/account');
  await expect(page.getByRole('navigation', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await axe(page, 'settings');
  await page.goto('/account/plan');
  await expect(page.getByRole('heading', { name: 'Your plan' })).toBeVisible();
  await axe(page, 'plan and billing');
  await page.goto('/account/alerts');
  await expect(page.getByRole('heading', { name: 'Latest alerts' })).toBeVisible();
  await axe(page, 'alerts');
  await page.goto('/account/agents');
  await expect(page.getByRole('heading', { name: 'Connect an agent' })).toBeVisible();
  await axe(page, 'ai agents');
  await page.goto('/account/details');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await axe(page, 'account');
  await page.getByRole('button', { name: 'Delete account…' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete your account?' })).toBeVisible();
  await axe(page, 'delete-account dialog');
});

/**
 * Safari moves Tab through text fields only; Option+Tab reaches every control, and is what a
 * Safari keyboard user presses (WebKit project).
 */
function tabKey(page: Page, backwards = false): string {
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  return `${webkit ? 'Alt+' : ''}${backwards ? 'Shift+' : ''}Tab`;
}

/**
 * Presses Tab (or Shift+Tab, when `target` comes before the focused element in document order)
 * until `target` has focus: real keyboard navigation, no pointer. Headless browsers have no
 * browser UI to Tab into at the end of the page, so wrapping around is not an option.
 */
async function tabTo(page: Page, target: Locator, max = 40) {
  const backwards = await target.evaluate((el) => {
    const active = document.activeElement;
    if (active === null || active === document.body) return false;
    return (active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
  });
  const key = tabKey(page, backwards);
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  throw new Error(`could not Tab to ${target.toString()}`);
}

/** The focused element shows a visible focus ring (UI-BASIC §1). */
async function expectFocusRing(
  page: Page,
  step: string,
  testInfo: { attach: (n: string, o: { body: Buffer; contentType: string }) => Promise<void> },
) {
  const style = await page.evaluate(() => {
    const el = document.activeElement;
    if (el === null || el === document.body) return null;
    const s = getComputedStyle(el);
    return {
      outline: s.outlineStyle,
      width: s.outlineWidth,
      visible: el.matches(':focus-visible'),
    };
  });
  expect(style, `${step}: something has focus`).not.toBeNull();
  expect(style?.visible, `${step}: :focus-visible`).toBe(true);
  expect(style?.outline, `${step}: outline`).not.toBe('none');
  await testInfo.attach(`focus: ${step}`, {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
}

test('TC-A11Y-009 keyboard only: create a canvas, add a pane, move it, reorder canvases, sign out', async ({
  signedIn: page,
  user,
}, testInfo) => {
  await user.app.canvas('First');
  await user.app.pane('props-probe');
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await tabTo(
    page,
    page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New canvas' }),
  );
  await expectFocusRing(page, 'new canvas', testInfo);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Keyboard');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Keyboard (rename)' })).toBeVisible();

  // The empty canvas's own way to the user's panes (OQ-149).
  await tabTo(page, page.getByRole('button', { name: 'Choose from My panes' }));
  await expectFocusRing(page, 'add pane', testInfo);
  await page.keyboard.press('Enter');
  const option = page
    .getByRole('dialog', { name: 'Add pane' })
    .getByRole('button', { name: /props-probe/ });
  await tabTo(page, option);
  await page.keyboard.press('Enter');
  // Choosing shows the pane on the right, where "Add to canvas" is.
  await tabTo(
    page,
    page.getByRole('dialog', { name: 'Add pane' }).getByRole('button', { name: 'Add to canvas' }),
  );
  await expectFocusRing(page, 'add to canvas', testInfo);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('article', { name: 'props-probe' })).toBeVisible();

  await tabTo(page, page.getByRole('button', { name: 'Edit', exact: true }));
  await page.keyboard.press('Enter');
  // The pane itself takes focus while editing; Enter opens its options.
  await tabTo(page, page.getByRole('button', { name: 'Options for props-probe' }));
  await expectFocusRing(page, 'pane', testInfo);
  await page.keyboard.press('Enter');
  const x = page
    .getByRole('dialog', { name: 'props-probe' })
    .getByRole('spinbutton', { name: 'Column', exact: true });
  await tabTo(page, x);
  await expectFocusRing(page, 'Column field', testInfo);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'props-probe' })).toBeHidden();

  const canvases = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('list', { name: 'Canvases' })
    .getByRole('link');
  await tabTo(page, canvases.nth(1));
  await expectFocusRing(page, 'canvas link', testInfo);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(canvases).toHaveText([/^Keyboard/, /^First/]);

  await tabTo(page, page.getByRole('button', { name: /Account menu for/ }));
  await page.keyboard.press('Enter');
  // Arrow keys move through the menu; whether opening it focused the first item varies.
  const signOut = page.getByRole('menuitem', { name: 'Sign out' });
  await expect(signOut).toBeVisible();
  for (let i = 0; i < 5 && !(await signOut.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('ArrowDown');
  await expect(signOut).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/sign-in');
});

test('TC-A11Y-010 dialogs trap and restore focus; every button and input is named', async ({
  signedIn: page,
  user,
}) => {
  const { canvas, placed } = await canvasWithPanes(user);
  await user.app.secret('TEST_TOKEN', TEST_SECRET, [MU]);

  // DOM audit on every screen.
  const screens = [
    '/',
    `/c/${canvas.id}`,
    '/panes',
    '/gallery',
    '/keys',
    '/usage',
    '/invite',
    '/account',
    '/account/plan',
    '/account/alerts',
    '/account/agents',
    '/account/groups',
    '/market',
  ];
  for (const path of screens) {
    await page.goto(path);
    // `/` redirects to the last canvas in the client; let it land before the next goto.
    if (path === '/') await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
    // Loaded: the screen's heading is up and no skeleton is left (panes refresh every second,
    // so the network is never idle).
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.animate-pulse')).toHaveCount(0);
    const unnamed = await page.evaluate(() => {
      const name = (el: Element) =>
        (el.getAttribute('aria-label') ?? '').trim() ||
        (el.getAttribute('aria-labelledby') ?? '').trim() ||
        (el.textContent || '').trim() ||
        (el.getAttribute('title') ?? '').trim();
      const buttons = [...document.querySelectorAll('button')].filter((b) => name(b) === '');
      const inputs = [...document.querySelectorAll('input, select, textarea')].filter(
        (i) =>
          (i as HTMLInputElement).type !== 'hidden' &&
          (i as HTMLInputElement).labels?.length === 0 &&
          !i.hasAttribute('aria-label') &&
          !i.hasAttribute('aria-labelledby') &&
          !i.closest('.monaco-editor'),
      );
      return [...buttons, ...inputs].map((el) => el.outerHTML.slice(0, 120));
    });
    expect(unnamed, `unnamed controls on ${path}`).toEqual([]);
  }

  // Focus trap and return: the canvas settings dialog (an Edit tool).
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const opener = page.getByRole('button', { name: 'Canvas settings' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Canvas settings' });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(tabKey(page));
    expect(
      await dialog.evaluate((d) => d.contains(document.activeElement)),
      'focus stays in the dialog',
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect(placed.id).toBeTruthy();
});

test('TC-E2E-069 dark: chosen in Settings, kept in this browser, followed by pages and panes, with nothing for axe (TC-A11Y-016)', async ({
  signedIn: page,
  user,
}) => {
  // Eight pages, each loaded and scanned by axe: under the release's load (three browsers, four
  // workers) that took 52 s by the sixth on 2026-12-05, so the default 60 s is too short.
  test.setTimeout(180_000);
  const { canvas } = await canvasWithPanes(user);
  const html = page.locator('html');
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  // Light until chosen otherwise.
  await page.goto('/account/details');
  await expect(html).not.toHaveAttribute('data-theme', 'dark');
  const lightGround = await ground();
  const theme = page.getByRole('radiogroup', { name: 'Theme' });
  await hydrated(theme.getByRole('radio', { name: 'Dark' }));
  await theme.getByRole('radio', { name: 'Dark' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await ground()).not.toBe(lightGround);
  expect(await page.evaluate(() => window.localStorage.getItem('dp.theme'))).toBe('dark');
  await axe(page, 'settings, dark');

  // Kept: a new page is dark from its first paint, not after the app has started.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      (window as unknown as { __themeAtLoad?: string | null }).__themeAtLoad =
        document.documentElement.getAttribute('data-theme');
    });
  });
  for (const [path, state] of [
    ['/', 'home, dark'],
    [`/c/${canvas.id}`, 'a canvas, dark'],
    ['/gallery', 'the Gallery, dark'],
    ['/panes', 'My panes, dark'],
    ['/keys', 'Keys, dark'],
    ['/studio', 'the Seller studio, dark'],
    ['/wall', 'the public canvas, dark'],
  ] as const) {
    await page.goto(path);
    expect(
      await page.evaluate(
        () => (window as unknown as { __themeAtLoad?: string | null }).__themeAtLoad,
      ),
      `${path} at load`,
    ).toBe('dark');
    await expect(page.locator('main, [role="main"], h1').first()).toBeVisible();
    await axe(page, state);
  }

  // A running pane is given the dark colours, and the light ones again when the page turns light.
  await page.goto(`/c/${canvas.id}`);
  const frame = page.locator('[data-testid="pane-frame"] iframe').first().contentFrame();
  const surface = () =>
    frame
      .locator('html')
      .evaluate((el) => getComputedStyle(el).getPropertyValue('--dash-surface').trim());
  await expect.poll(surface, { timeout: 20_000 }).toBe('#1a1d21');
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('radio', { name: 'Light' }).click();
  await expect(html).not.toHaveAttribute('data-theme', 'dark');
  // White, however the stylesheet writes it.
  await expect.poll(surface).toMatch(/^#f{3}(f{3})?$/i);
  // Light is remembered by remembering nothing.
  expect(await page.evaluate(() => window.localStorage.getItem('dp.theme'))).toBeNull();

  // "Match my device" follows the device, while the page is open.
  await page.getByRole('radio', { name: 'Match my device' }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).not.toHaveAttribute('data-theme', 'dark');
});

test('TC-A11Y-017 every Gallery pane that can fill the wall has nothing for axe, light and dark (OQ-161)', async ({
  page,
}) => {
  // The wall shows a few of its Gallery panes each day, in the day's order (OQ-161), so one with a
  // fault reaches the wall's own scan only on some days (Month calendar's greyed days, 2026-12-08).
  // Here every pane on the list runs at once, with its default settings, in the app's colours.
  test.setTimeout(120_000);
  const list = await page.request.get('/api/v1/wall/gallery');
  expect(list.ok()).toBe(true);
  const { panes } = (await list.json()) as {
    panes: { slug: string; w: number; h: number; props: Record<string, unknown> }[];
  };
  expect(panes.length).toBeGreaterThan(0);
  const files = await Promise.all(
    panes.map(async (p) => {
      const res = await page.request.get(`/api/v1/wall/gallery/${p.slug}/code`);
      expect(res.ok(), p.slug).toBe(true);
      return { ...p, code: (await res.json()) as { html: string; css: string; js: string } };
    }),
  );
  // The app's own tokens, as a running pane gets them (`--dash-*`, apps/web theme.ts).
  const tokens = {
    '--dash-bg': '--color-bg',
    '--dash-surface': '--color-surface',
    '--dash-text': '--color-text',
    '--dash-muted': '--color-muted',
    '--dash-border': '--color-border',
    '--dash-accent': '--color-accent',
    '--dash-radius': '--radius-card',
    '--dash-font': '--font-sans',
  };
  for (const theme of ['light', 'dark'] as const) {
    await page.addInitScript((t) => {
      if (t === 'dark') window.localStorage.setItem('dp.theme', 'dark');
      else window.localStorage.removeItem('dp.theme');
    }, theme);
    await page.goto('/wall');
    await expect(page.locator('main, [role="main"], h1').first()).toBeVisible();
    const root = await page.evaluate((map) => {
      const style = getComputedStyle(document.documentElement);
      return Object.entries(map)
        .map(([dash, token]) => `${dash}:${style.getPropertyValue(token).trim()}`)
        .join(';');
    }, tokens);
    const frame = (p: (typeof files)[number]) => {
      const doc = `<!doctype html><html lang="en"><head><title>${p.slug}</title><style>:root{${root}} html,body{margin:0;height:100%}</style><style>${p.code.css}</style></head><body>${p.code.html}<script>const s=new Map();window.dash={props:${JSON.stringify(p.props)},onProps(){},refresh(){},log(){},storage:{async get(k){return s.get(k)??null},async set(k,v){s.set(k,v)},async remove(k){s.delete(k)}}};</script><script type="module">${p.code.js}</script></body></html>`;
      const width = p.w * 104 + (p.w - 1) * 12;
      const height = p.h * 104 + (p.h - 1) * 12;
      return `<iframe title="${p.slug}" style="border:0;width:${String(width)}px;height:${String(height)}px" srcdoc="${doc.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"></iframe>`;
    };
    // A blank page of its own: the app's CSP (kept by setContent) refuses inline frames.
    await page.goto('about:blank');
    await page.setContent(
      `<!doctype html><html lang="en"><head><title>Wall Gallery panes</title></head><body><main><h1>Wall Gallery panes, ${theme}</h1>${files.map(frame).join('')}</main></body></html>`,
    );
    for (const p of files)
      await expect(page.frameLocator(`iframe[title="${p.slug}"]`).locator('body')).not.toBeEmpty();
    await page.waitForTimeout(500);
    await axe(page, `the wall's Gallery panes, ${theme}`);
  }
});
