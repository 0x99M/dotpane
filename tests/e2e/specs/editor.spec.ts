// Pane editor journeys (TEST-PLAN §3.17, UI-BASIC §3.4).
import type { Page } from '@playwright/test';

import { MU } from '../support/env.ts';
import { expect, fixtureFiles, test, testEvents } from '../support/fixtures.ts';

// The page header sits inside <main>, so it is not a banner landmark.
const status = (page: Page) => page.locator('main header [aria-live="polite"]').first();
const preview = (page: Page) =>
  page.frameLocator('section[aria-label="Preview"] [data-testid="pane-frame"] iframe');
const consoleLines = (page: Page) =>
  page.getByRole('region', { name: 'Console' }).getByRole('listitem');
/** The console is a bar until it is opened (OQ-116, screen 11). */
const openConsole = (page: Page) => page.getByRole('button', { name: 'Open the console' }).click();

/**
 * Monaco picks its key bindings from the user agent, not the host: the WebKit project's Safari UA
 * says Macintosh (navigator.platform still says Linux), so Monaco expects Cmd even on a Linux
 * runner, where Playwright's ControlOrMeta is Ctrl.
 */
async function onMac(page: Page): Promise<boolean> {
  return page.evaluate(() => navigator.userAgent.includes('Macintosh'));
}

/** Puts the cursor at the end of the open file and inserts text (Monaco; R-04: insertText). */
async function typeAtEnd(page: Page, text: string) {
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press((await onMac(page)) ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('End');
  await page.keyboard.insertText(text);
}

/**
 * Replaces the open file's whole text (Monaco). Single-line text only: Monaco's auto-indent and
 * bracket auto-close rewrite pasted newlines and brackets.
 */
async function replaceAll(page: Page, text: string) {
  if (text.includes('\n')) throw new Error('replaceAll takes single-line text');
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press((await onMac(page)) ? 'Meta+A' : 'Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(text);
  await expect(page.locator('.monaco-editor .view-lines').first()).toHaveText(
    text.replaceAll(' ', '\u00a0'),
  );
}

const tab = (page: Page, file: string) => page.getByRole('tab', { name: file, exact: true });

test('TC-E2E-011 a pane from each template: the editor opens and the preview runs', async ({
  signedIn: page,
}) => {
  const create = async (name: string, template: string) => {
    await page.goto('/panes');
    await page.getByRole('button', { name: 'New pane' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New pane' });
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByRole('radio', { name: new RegExp(`^${template}`, 'u') }).check();
    await dialog.getByRole('button', { name: 'Create and open' }).click();
    await expect(page).toHaveURL(/\/panes\/[0-9a-f-]{36}$/);
    await expect(page.locator('.monaco-editor')).toBeVisible();
    await openConsole(page);
  };

  await create('From blank', 'Blank');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText("dash.log('ready');");
  await expect(preview(page).getByText('New pane')).toBeVisible();
  await expect(consoleLines(page).filter({ hasText: 'ready' })).toHaveCount(1);

  // Chart.js (served by usercontent since LR-13) sizes the canvas when it draws.
  await create('From chart', 'Chart');
  await expect(preview(page).locator('canvas#chart')).toHaveAttribute('width', /^[1-9]\d*$/);

  // Egress has no route to the internet in this stack, so api.github.com fails in the proxy
  // and the console shows the handled error.
  await create('From fetch', 'Live data');
  await expect(
    consoleLines(page).filter({ hasText: /GET api\.github\.com PROXY_[A-Z_]+/ }),
  ).toHaveCount(1, {
    timeout: 20_000,
  });
});

test('TC-E2E-012 editing all four files autosaves; a failed save shows Retry, which works', async ({
  signedIn: page,
  user,
}) => {
  const pane = await user.app.pane('props-probe', { version: false });
  await page.goto(`/panes/${pane.id}`);
  await expect(page.locator('.monaco-editor')).toBeVisible();
  // Every status text the page shows, so a quick save can't slip "Saving…" past a poll.
  await status(page).evaluate((el) => {
    const seen: string[] = [];
    (window as unknown as { __statusSeen: string[] }).__statusSeen = seen;
    new MutationObserver(() => seen.push(el.textContent)).observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  for (const file of ['index.html', 'style.css', 'component.js']) {
    await tab(page, file).click();
    await typeAtEnd(page, file === 'index.html' ? '\n<!-- edited -->' : '\n/* edited */');
  }
  await tab(page, 'manifest.json').click();
  await typeAtEnd(page, '\n');
  await expect(status(page)).toHaveText('Saved', { timeout: 10_000 });
  const seen = await page.evaluate(
    () => (window as unknown as { __statusSeen: string[] }).__statusSeen,
  );
  expect(seen.findIndex((t) => /Unsaved changes|Saving…/.test(t))).toBeGreaterThanOrEqual(0);
  expect(seen.at(-1)).toBe('Saved');
  const draft = await user.app.call<{ draft: { html: string; css: string; js: string } }>(
    'GET',
    `/panes/${pane.id}`,
  );
  expect(draft.draft.html).toContain('<!-- edited -->');
  expect(draft.draft.css).toContain('/* edited */');
  expect(draft.draft.js).toContain('/* edited */');

  await page.route('**/api/v1/panes/*/draft', (route) => route.fulfill({ status: 503, body: '' }));
  await tab(page, 'component.js').click();
  await typeAtEnd(page, '\n// second');
  // LR-71: the status names the reason (here the client's own sentence for a bare 503).
  await expect(status(page)).toHaveText(/^Save failed: \S/, { timeout: 10_000 });
  await page.unroute('**/api/v1/panes/*/draft');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(status(page)).toHaveText('Saved');
});

test('TC-E2E-013 typing dash. in component.js suggests the SDK', async ({
  signedIn: page,
  user,
}) => {
  const pane = await user.app.pane('props-probe', { version: false });
  await page.goto(`/panes/${pane.id}`);
  await tab(page, 'component.js').click();
  await typeAtEnd(page, '\n');
  // Typed, not inserted: the suggestion widget opens on a typed trigger character.
  await page.keyboard.type('dash.');
  const suggestions = page.locator('.suggest-widget .monaco-list-row');
  await expect(suggestions.first()).toBeVisible({ timeout: 15_000 });
  const labels = await suggestions.evaluateAll((rows) =>
    rows.map((r) => r.getAttribute('aria-label') ?? ''),
  );
  for (const name of ['fetch', 'refresh', 'storage'])
    expect(labels.some((l) => l.startsWith(`${name},`))).toBe(true);
});

test('TC-E2E-014 preview sizes: presets and a custom size reach the pane', async ({
  signedIn: page,
  user,
}) => {
  const pane = await user.app.pane('resize-probe', { version: false });
  await page.goto(`/panes/${pane.id}`);
  // onResize reports changes only, so presets clicked before the probe has run would be missed.
  await expect
    .poll(async () => (await testEvents(page)).some((e) => e.type === 'ready'))
    .toBe(true);
  const size = preview(page).locator('#out');
  for (const [w, h] of [
    [3, 4],
    [4, 6],
    [6, 8],
  ] as const) {
    // One menu holds the sizes; choosing one closes it.
    await page.getByRole('button', { name: /^Preview size: / }).click();
    await page
      .getByRole('group', { name: 'Preview size' })
      .getByRole('button', { name: `${String(w)}×${String(h)}` })
      .click();
    await expect(page.getByRole('article', { name: /^Preview of / })).toHaveAttribute(
      'data-preview-size',
      `${String(w)}x${String(h)}`,
    );
    await expect(size).toHaveAttribute('data-size', new RegExp(`^${String(w)}x${String(h)} `));
  }
  await page.getByRole('button', { name: 'Preview size: 6 × 8 cells' }).click();
  const panel = page.getByRole('dialog', { name: 'Preview size' });
  await panel.getByRole('spinbutton', { name: 'W', exact: true }).fill('5');
  await panel.getByRole('spinbutton', { name: 'H', exact: true }).fill('5');
  await panel.getByRole('button', { name: 'Apply' }).click();
  await expect(size).toHaveAttribute('data-size', /^5x5 /);
  await expect(page.getByRole('button', { name: 'Preview size: 5 × 5 cells' })).toBeVisible();
  // The preview tells the pane the size its frame really has, as a canvas does: 5 × 5 cells of
  // 80 × 64 px, less the 6 px round the card.
  const box = await page
    .locator('section[aria-label="Preview"] [data-testid="pane-frame"] iframe')
    .boundingBox();
  expect([box?.width, box?.height]).toEqual([5 * 80 - 12, 5 * 64 - 12]);
  await expect(size).toHaveAttribute('data-size', '5x5 388x308');
});

test('TC-E2E-015 the console shows logs, errors and proxy lines; filters and Clear work', async ({
  signedIn: page,
  user,
}) => {
  const pane = await user.app.pane('props-probe', {
    version: false,
    files: {
      manifest: JSON.stringify({ name: 'Console', size: { default: [3, 2] }, network: [MU] }),
      js: `dash.log('hello from the pane');
const res = await dash.fetch('https://${MU}/json');
dash.log('status', res.status);
setTimeout(() => { throw new Error('boom later'); }, 200);`,
    },
  });
  await page.goto(`/panes/${pane.id}`);
  const lines = consoleLines(page);
  const panel = page.getByRole('region', { name: 'Console' });
  // Closed, the bar counts what happened; opened, it lists it.
  await expect(panel.getByRole('button', { name: 'Errors: 1' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Network: 1' })).toBeVisible();
  await expect(lines).toHaveCount(0);
  await openConsole(page);
  await expect(lines.filter({ hasText: 'hello from the pane' })).toHaveCount(1);
  await expect(
    lines.filter({ hasText: new RegExp(`GET ${MU.replaceAll('.', '\\.')} 200 · \\d+ ms`) }),
  ).toHaveCount(1);
  await expect(lines.filter({ hasText: 'boom later' })).toHaveCount(1);
  await panel.getByRole('button', { name: 'Network: 1' }).click();
  await expect(lines).toHaveCount(1);
  await panel.getByRole('button', { name: 'Errors: 1' }).click();
  await expect(lines).toContainText(['boom later']);
  await panel.getByRole('button', { name: 'Clear' }).click();
  await expect(lines).toHaveText(['Nothing yet.']);
});

test('TC-E2E-016 Save version lists errors that jump to the field; fixed, it saves v1', async ({
  signedIn: page,
  user,
}) => {
  const broken = JSON.stringify(
    { name: 'Broken', size: { default: [2, 2], min: [3, 3] } },
    null,
    2,
  );
  const pane = await user.app.pane('props-probe', { version: false, files: { manifest: broken } });
  await page.goto(`/panes/${pane.id}`);
  await page.getByRole('button', { name: 'Save version' }).click();
  const problems = page.getByRole('alert', { name: 'Problems' });
  const problem = problems.getByRole('button', {
    name: 'manifest.json · size.min must be ≤ size.default',
  });
  await expect(problem).toBeVisible();
  await problem.click();
  await expect(tab(page, 'manifest.json')).toHaveAttribute('aria-selected', 'true');
  // The cursor is on the offending key: line 8 of the pretty-printed manifest is `"min": [`.
  await expect(page.locator('.monaco-editor .line-numbers.active-line-number')).toHaveText('8');

  await replaceAll(page, JSON.stringify({ name: 'Fixed', size: { default: [2, 2] } }));
  await expect(status(page)).toHaveText('Saved', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Save version' }).click();
  await expect(page.getByText('Saved v1', { exact: true })).toBeVisible();
  await expect(page.getByText('Draft · last saved v1')).toBeVisible();
  await expect(problems).toHaveCount(0);

  // A saved pane goes on a canvas from here (OQ-116, screen 11).
  const canvas = await user.app.canvas('From the editor');
  await page.getByRole('button', { name: 'Add to a canvas' }).click();
  const add = page.getByRole('dialog', { name: /^Add .* to a canvas$/ });
  await add.getByRole('radio', { name: 'From the editor' }).check();
  await add.getByRole('button', { name: 'Add to canvas' }).click();
  await expect(page.getByText('Added to From the editor', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open it' }).click();
  await expect(page).toHaveURL(`/c/${canvas.id}`);
});

test('TC-E2E-017 placed panes follow the latest version', async ({ signedIn: page, user }) => {
  const files = fixtureFiles('props-probe');
  const pane = await user.app.pane('props-probe', {
    files: { html: '<p id="v">one</p><p id="out"></p>' },
  });
  const canvas = await user.app.canvas('Versions');
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  const frame = page.frameLocator('article[aria-label="props-probe"] iframe');
  await expect(frame.locator('#v')).toHaveText('one');

  await user.app.call('PUT', `/panes/${pane.id}/draft`, {
    ...files,
    html: '<p id="v">two</p><p id="out"></p>',
  });
  await page.goto(`/panes/${pane.id}`);
  await page.getByRole('button', { name: 'Save version' }).click();
  await expect(page.getByText('Saved v2', { exact: true })).toBeVisible();
  await page.goto(`/c/${canvas.id}`);
  await expect(frame.locator('#v')).toHaveText('two');
});

test('TC-E2E-018 deleting a pane in use lists its canvases and keeps it', async ({
  signedIn: page,
  user,
}) => {
  const pane = await user.app.pane('props-probe');
  const canvas = await user.app.canvas('Uses it');
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/panes/${pane.id}`);
  await page.getByRole('button', { name: 'More for this pane' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete props-probe?' });
  await dialog.getByRole('button', { name: 'Delete pane' }).click();
  await expect(dialog.getByRole('link', { name: 'Uses it' })).toHaveAttribute(
    'href',
    `/c/${canvas.id}`,
  );
  const panes = await user.app.call<{ id: string }[]>('GET', '/panes');
  expect(panes.map((p) => p.id)).toContain(pane.id);
});

test('TC-E2E-064 the editor makes room: the side menu steps aside, the divider moves, a phone gets three tabs', async ({
  signedIn: page,
  user,
}) => {
  const pane = await user.app.pane('props-probe', { version: false });
  await page.goto('/panes');
  // My panes has the whole side menu; the editor has its strip of icons, without being asked.
  await expect(page.getByRole('button', { name: 'Collapse the side menu' })).toBeVisible();
  await page.getByRole('link', { name: 'props-probe', exact: true }).click();
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open the side menu' })).toBeVisible();

  // Code and preview share the height of the screen; the divider gives the code more of the width.
  const code = page.getByRole('region', { name: 'Code' });
  const view = page.getByRole('region', { name: 'Preview' });
  const viewport = page.viewportSize();
  const [codeBox, viewBox] = [await code.boundingBox(), await view.boundingBox()];
  expect(viewBox?.height).toBeGreaterThan((viewport?.height ?? 0) * 0.75);
  expect((codeBox?.x ?? 0) + (codeBox?.width ?? 0)).toBeLessThan(viewBox?.x ?? 0);
  const divider = page.getByRole('separator', { name: 'Divider between code and preview' });
  const grip = await divider.boundingBox();
  await page.mouse.move((grip?.x ?? 0) + 8, (grip?.y ?? 0) + (grip?.height ?? 0) / 2);
  await page.mouse.down();
  await page.mouse.move((grip?.x ?? 0) + 128, (grip?.y ?? 0) + (grip?.height ?? 0) / 2, {
    steps: 6,
  });
  await page.mouse.up();
  await expect
    .poll(async () => (await code.boundingBox())?.width ?? 0)
    .toBeGreaterThan((codeBox?.width ?? 0) + 80);
  await expect(preview(page).locator('#out')).toBeVisible();

  // Leaving gives the side menu back as it was.
  await page.getByRole('link', { name: 'Back to My panes' }).click();
  await expect(page).toHaveURL('/panes');
  await expect(page.getByRole('button', { name: 'Collapse the side menu' })).toBeVisible();

  // A phone: one thing at a time, each using the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/panes/${pane.id}`);
  const tabs = page.getByRole('tablist', { name: 'What to show' });
  await expect(tabs.getByRole('tab', { name: 'Code' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await expect(view).toBeHidden();
  await tabs.getByRole('tab', { name: 'Preview' }).click();
  await expect(preview(page).locator('#out')).toBeVisible();
  await expect(code).toBeHidden();
  expect((await view.boundingBox())?.width).toBeGreaterThan(340);
  await tabs.getByRole('tab', { name: 'Console' }).click();
  await expect(page.getByRole('region', { name: 'Console' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open the console' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  // Versions and Add to a canvas are in the "more" menu there.
  await page.getByRole('button', { name: 'More for this pane' }).click();
  await expect(page.getByRole('menuitem', { name: 'Add to a canvas' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
});
