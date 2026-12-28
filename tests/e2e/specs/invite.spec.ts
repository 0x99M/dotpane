// Invite friends end to end (FR-16.7, OQ-100): a signed-in user opens the page from the sidebar
// and sees their link; a visitor who opens the link gets the `dp_ref` cookie and lands on sign-in.
// Recording the referral and the invite list staying in force are covered against the api
// (TC-RF-007, TC-RF-008).
import { expect, hydrated, test } from '../support/fixtures.ts';

test('TC-E2E-052 Invite friends: the link, Copy, and the link setting dp_ref', async ({
  signedIn: page,
  browser,
  baseURL,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Account menu for/ }).click();
  await page.getByRole('menuitem', { name: 'Invite friends' }).click();
  await expect(page).toHaveURL(/\/invite$/);
  await expect(
    page.getByRole('heading', { name: 'Three friends on a paid plan, one month free.' }),
  ).toBeVisible();
  const field = page.getByLabel('Your invite link');
  // Shown without "https://" (OQ-116, screen 16); the whole link is what Copy gives.
  const shown = (baseURL ?? '').replace(/^https?:\/\//u, '');
  await expect(field).toHaveValue(new RegExp(`^${shown}/i/[a-z0-9]{8}$`));
  const link = `${baseURL ?? ''}${(await field.inputValue()).slice(shown.length)}`;
  // Nobody invited yet: three places to fill, and what happens.
  await expect(
    page.getByRole('list', { name: 'Toward your next free month' }).getByRole('listitem'),
  ).toHaveText(['+To come', '+To come', '+One more']);
  await expect(page.getByText(/^Nobody yet\./u)).toBeVisible();

  // Copy: the clipboard may be closed to the test browser; the field always shows the link.
  const copy = page.getByRole('button', { name: 'Copy link' });
  await hydrated(copy);
  await copy.click();
  await expect(page.getByText(/^(Copied\.|Couldn’t copy\.)/)).toBeVisible();
  await expect(field).toHaveValue(link.replace(/^https?:\/\//u, ''));

  // A visitor opens the link in a fresh browser: the cookie is set and they go to sign in.
  const visitor = await browser.newContext({ ...(baseURL === undefined ? {} : { baseURL }) });
  try {
    const response = await visitor.request.get(new URL(link).pathname, { maxRedirects: 0 });
    expect(response.status()).toBe(303);
    expect(response.headers()['location']).toBe(`${baseURL ?? ''}/sign-in`);
    const visit = await visitor.newPage();
    await visit.goto(new URL(link).pathname);
    await expect(visit).toHaveURL(/\/sign-in$/);
    const ref = (await visitor.cookies()).find((c) => c.name === 'dp_ref');
    expect(ref?.value).toBe(link.slice(-8));
    expect(ref?.httpOnly).toBe(true);
    expect(ref?.sameSite).toBe('Lax');
  } finally {
    await visitor.close();
  }
});
