// Sign-in, sign-out and account deletion journeys (TEST-PLAN §3.17).
import {
  addSession,
  emailedCode,
  expect,
  hydrated,
  magicLink,
  openLink,
  newUser,
  signIn,
  test,
  uniqueId,
} from '../support/fixtures.ts';
import { APP_URL } from '../support/env.ts';
import { clearIpSignInLimits, invite } from '../support/stack.ts';

test('TC-E2E-062 the code from the email signs in on the sign-in page (OQ-115)', async ({
  page,
  request,
}) => {
  const email = `e2e-code-${uniqueId()}@e2e.dotpane.test`;
  invite(email);
  clearIpSignInLimits();
  const sent = Date.now() - 1000;
  await page.goto('/sign-in');
  await hydrated(page.getByLabel('Email'));
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  const code = await emailedCode(request, email, sent);
  // Typed as people read it off another screen, with a space.
  await page.getByLabel('Code from the email').fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await page.getByRole('button', { name: 'Sign in with the code' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Create your first canvas' })).toBeVisible();
});

test('TC-E2E-001 magic-link sign-in: a new user makes their first canvas on the page; later, lands on the last canvas', async ({
  page,
  request,
}) => {
  const email = `e2e-signin-${uniqueId()}@e2e.dotpane.test`;
  invite(email);
  clearIpSignInLimits();
  const sent = Date.now() - 1000;
  await page.goto('/sign-in');
  await hydrated(page.getByLabel('Email'));
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Check your inbox. The link and the code work for 15 minutes.',
  );
  await openLink(page, await magicLink(request, email, sent));
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Create your first canvas' })).toBeVisible();

  // The first canvas is made on the page itself, with no dialog (OQ-119): the sample beside the
  // form carries the name, and "Create canvas" opens the new canvas.
  const main = page.getByRole('main');
  await hydrated(main.getByLabel('Name'));
  await expect(main.getByRole('img', { name: /^A sample dashboard/ })).toBeVisible();
  await main.getByLabel('Name').fill('Last opened');
  await main.getByRole('button', { name: 'Create canvas' }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('button', { name: 'Last opened (rename)' })).toBeVisible();
  const opened = new URL(page.url()).pathname;

  // Sign in again in a fresh context: back on that canvas.
  await page.context().clearCookies();
  const again = await signIn(request, email);
  await addSession(page.context(), again);
  await page.goto('/');
  await expect(page).toHaveURL(opened);
});

test('TC-E2E-002 sign out: back and reload show sign-in, no app data', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Private canvas');
  await page.goto(`/c/${canvas.id}`);
  await expect(page.getByRole('button', { name: 'Private canvas (rename)' })).toBeVisible();
  await page.getByRole('button', { name: /Account menu for/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/sign-in');
  // Back to the canvas: the signed-out visit goes to sign-in, which may come back to it (OQ-100).
  const back = `/sign-in?next=${encodeURIComponent(`/c/${canvas.id}`)}`;
  await page.goBack();
  await expect(page).toHaveURL(back);
  await page.reload();
  await expect(page).toHaveURL(back);
  await expect(page.getByText('Private canvas')).toHaveCount(0);
});

test('TC-E2E-003 sign-in messages: inbox, invite-only, rate limited', async ({ page, request }) => {
  const email = `e2e-messages-${uniqueId()}@e2e.dotpane.test`;
  invite(email);
  clearIpSignInLimits();
  await page.goto('/sign-in');
  await hydrated(page.getByLabel('Email'));
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('status')).toContainText('Check your inbox.');

  await page.goto('/sign-in?error=invite_required');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Dotpane is invite-only right now. Ask for an invite.',
  );

  // The per-email limit is 5 an hour: four more requests, then the form's sixth is refused.
  for (let i = 0; i < 4; i++) {
    clearIpSignInLimits();
    const res = await request.post('/api/v1/auth/magic-link', {
      headers: {
        'content-type': 'application/json',
        'x-dotpane-client': 'web',
        origin: new URL(page.url()).origin,
      },
      data: { email },
    });
    expect(res.status()).toBe(202);
  }
  clearIpSignInLimits();
  await page.goto('/sign-in');
  await hydrated(page.getByLabel('Email'));
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Too many sign-in emails. Wait a few minutes and try again.',
  );
});

test('TC-E2E-053 signed out, a page asks for sign-in and the email link comes back to it', async ({
  page,
  request,
}) => {
  const user = await newUser(request, 'return');
  const canvas = await user.app.canvas('Come back here');
  await page.goto(`/c/${canvas.id}`);
  await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(`/c/${canvas.id}`)}`);
  await hydrated(page.getByLabel('Email'));
  clearIpSignInLimits();
  const sent = Date.now() - 1000;
  await page.getByLabel('Email').fill(user.email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('status')).toContainText('Check your inbox.');
  await openLink(page, await magicLink(request, user.email, sent));
  await expect(page).toHaveURL(`/c/${canvas.id}`);
  await expect(page.getByRole('button', { name: 'Come back here (rename)' })).toBeVisible();

  // Followed once: the next visit to / goes to the last canvas as usual, not back again.
  await page.goto('/');
  await expect(page).toHaveURL(`/c/${canvas.id}`);
});

test('TC-E2E-030 delete account: signed out, and signing in again needs a new invite', async ({
  page,
  request,
}) => {
  const user = await newUser(request, 'delete');
  await addSession(page.context(), user.cookie);
  await page.goto('/account/details');
  await page.getByRole('button', { name: 'Delete account…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
  await dialog.getByLabel(`Type ${user.email} to confirm`).fill(user.email);
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await expect(page).toHaveURL('/sign-in');

  // The api answers 202 whatever the address (OQ-01), but no email goes to an uninvited one.
  clearIpSignInLimits();
  const after = Date.now();
  const res = await request.post('/api/v1/auth/magic-link', {
    headers: {
      'content-type': 'application/json',
      'x-dotpane-client': 'web',
      origin: new URL(page.url()).origin,
    },
    data: { email: user.email },
  });
  expect(res.status()).toBe(202);
  await expect(magicLink(request, user.email, after)).rejects.toThrow('no magic link');
});

test('TC-E2E-060 an emailed link signs in only on a click, and names the account (LR-74)', async ({
  signedIn: page,
  user,
  request,
}) => {
  // Someone else's link, opened in this signed-in browser (a link on a page, a redirect).
  const other = `e2e-swap-${uniqueId()}@e2e.dotpane.test`;
  invite(other);
  clearIpSignInLimits();
  const sent = Date.now() - 1000;
  const res = await request.post('/api/v1/auth/magic-link', {
    headers: {
      'content-type': 'application/json',
      'x-dotpane-client': 'web',
      origin: APP_URL,
    },
    data: { email: other },
  });
  expect(res.status()).toBe(202);
  const link = await magicLink(request, other, sent);
  await page.goto(link);
  const signIn = page.getByRole('button', { name: `Sign in as ${other}` });
  await expect(signIn).toBeVisible();
  await expect(page.getByText(/This browser is signed in as/)).toContainText(user.email);
  // On a phone the address is longer than the button can be: it is cut inside the button, and
  // the page doesn't scroll sideways (OQ-116, screen 2).
  await page.setViewportSize({ width: 360, height: 760 });
  const box = await signIn.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.setViewportSize({ width: 1280, height: 720 });
  // The token left the address bar, and nothing changed: still the same account.
  expect(new URL(page.url()).hash).toBe('');
  const me = await page.request.get('/api/v1/me');
  expect(((await me.json()) as { user: { email: string } }).user.email).toBe(user.email);
});
