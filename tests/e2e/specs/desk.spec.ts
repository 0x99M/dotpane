// The operator desk (FR-24, SEC-36, TEST-PLAN §3.31) in real browsers: for a user it is the app's
// ordinary missing page; for an operator it is shut until a code from their authenticator app,
// then shows what waits with the pane running, and is shut again after Lock now.
import type { Page } from '@playwright/test';

// The codes an authenticator app makes (RFC 6238); only @dotpane/crypto may use Node's crypto.
import { base32Decode, totpCode, totpStep } from '../../../packages/crypto/src/totp.ts';
import { APP_URL } from '../support/env.ts';
import { addSession, expect, signIn, test, uniqueId } from '../support/fixtures.ts';
import { invite } from '../support/stack.ts';

// docker-compose.yml gives the e2e api an operator for each browser, with this test secret.
const SECRET = base32Decode('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP') ?? Buffer.alloc(0);
const code = (steps = 0) => totpCode(SECRET, totpStep(Date.now()) + steps);

const files = {
  html: '<div class="promo"><h1 id="t">Desk probe</h1></div>',
  css: '.promo{box-sizing:border-box;height:100%;padding:18px;font:700 22px sans-serif}',
  js: "document.getElementById('t').dataset.ready = '1';",
  manifest: JSON.stringify({ name: 'Promo', size: { default: [4, 2] } }),
};

const unlockCard = (page: Page) =>
  page.getByRole('textbox', { name: /^Code from your authenticator app/ });

test('TC-DK-014 the desk: a missing page for a user; for an operator a code, the queue with the pane running, and shut again after Lock now', async ({
  signedIn: page,
  user,
  browser,
}, testInfo) => {
  // A user: the page the app gives for any address that is not there, with its 404.
  const answer = await page.goto('/desk');
  expect(answer?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'We can’t find that page' })).toBeVisible();
  await expect(page.getByText('Operator desk')).toHaveCount(0);
  const asUser = await page.request.get('/api/v1/desk');
  expect(asUser.status()).toBe(404);

  // The user sends a pane for the public canvas, so something waits.
  const name = `Desk ${uniqueId()}`;
  const pane = await user.app.pane('emitter', { name: 'Promo', files });
  await user.app.call('PUT', '/wall/mine', {
    paneId: pane.id,
    name,
    by: 'E2E',
    tagline: '',
    link: 'https://desk.example',
    categories: ['saas'],
  });
  await user.app.call('POST', '/wall/mine/send');

  // An operator, in a browser of their own.
  const email = `e2e-operator-${testInfo.project.name}@e2e.dotpane.test`;
  invite(email);
  const context = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  try {
    // Signed in from their own browser: a sign-in sent with the user's session would end it.
    await addSession(context, await signIn(context.request, email));
    const desk = await context.newPage();
    const opened = await desk.goto('/desk');
    expect(opened?.status()).toBe(200);
    await expect(desk.getByRole('heading', { name: 'Operator desk' })).toBeVisible();
    // Shut: nothing of the desk is read before the code.
    expect((await desk.request.get('/api/v1/desk/wall')).status()).toBe(404);
    const unlock = desk.getByRole('button', { name: 'Unlock for 30 minutes' });
    await expect(unlock).toBeDisabled();

    // A code works once for an account, and an earlier run on this stack may have used this half
    // minute's: the next one is as good (the desk takes the code of the step either side).
    const lockButton = desk.getByRole('button', { name: 'Lock now' });
    for (const steps of [0, 1]) {
      await unlockCard(desk).fill(code(steps));
      await unlock.click();
      const shown = await Promise.race([
        lockButton.waitFor().then(() => 'open' as const),
        desk
          .getByText(/That code is not right/)
          .waitFor()
          .then(() => 'refused' as const),
      ]);
      if (shown === 'open') break;
    }
    await expect(lockButton).toBeVisible();

    // What waits, oldest first; the pane runs in the sandbox, and its decision is there to make.
    const waiting = desk.getByRole('navigation', { name: 'Waiting, oldest first' });
    await waiting.getByRole('button', { name: new RegExp(name) }).click();
    await expect(desk.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(
      desk
        .locator('[data-testid="pane-frame"] iframe')
        .contentFrame()
        .locator('#t[data-ready="1"]'),
    ).toBeVisible({ timeout: 20_000 });
    await expect(desk.getByText('https://desk.example')).toBeVisible();
    // Sent back with a note: it leaves the queue, and its owner is told why.
    const sendBack = desk.getByRole('button', { name: 'Send back' });
    await expect(sendBack).toBeDisabled();
    await desk.getByRole('textbox', { name: /^Note to the owner/ }).fill('The link is not yours.');
    await sendBack.click();
    await expect(waiting.getByRole('button', { name: new RegExp(name) })).toHaveCount(0);
    const mine = await user.app.call<{ entry: { state: string; note: string | null } }>(
      'GET',
      '/wall/mine',
    );
    expect([mine.entry.state, mine.entry.note]).toEqual(['rejected', 'The link is not yours.']);

    // The panes' sizes read again (FR-24.2): the button asks the api, and the desk says what it did.
    const redrawn = desk.waitForResponse(
      (r) => r.url().endsWith('/api/v1/desk/wall/redraw') && r.request().method() === 'POST',
    );
    await waiting.getByRole('button', { name: 'Read the sizes again' }).click();
    expect((await redrawn).status()).toBe(200);
    await expect(
      desk.getByText(/^(Sizes will be read again|No sizes were read yet today)$/),
    ).toBeVisible();

    // Lock now: the card again, and the desk's routes are not there for this session.
    await lockButton.click();
    await expect(unlockCard(desk)).toBeVisible();
    await expect(lockButton).toHaveCount(0);
    expect((await desk.request.get('/api/v1/desk/wall')).status()).toBe(404);
  } finally {
    await context.close();
  }
});
