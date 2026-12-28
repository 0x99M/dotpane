// The Marketplace (TEST-PLAN §3, FR-15): an Ultra seller sets up a profile, publishes one of
// their panes as a key listing and makes a key in the Seller studio; a buyer redeems it on the
// pane's page and finds it in My panes; the seller's page works without a session.
import { APP_URL } from '../support/env.ts';
import { choose } from '../support/dropdown.ts';
import { addSession, expect, newUser, test, uniqueId } from '../support/fixtures.ts';
import { approveListing } from '../support/stack.ts';

test('TC-E2E-036 Marketplace: publish with a key, redeem it, and the public seller page', async ({
  signedIn: page,
  browser,
}) => {
  // A long journey in two browsers, with the pane running at three sizes for its pictures: 21 s
  // alone in WebKit, over a minute when the suite's other workers are busy.
  test.setTimeout(180_000);
  // The seller, on Ultra (the plan CLI), in a browser of their own. Signed in through that
  // context's own requests: signing in through the test's `request`, which holds the buyer's cookie, would
  // replace the buyer's session (a sign-in never keeps the session it arrived with).
  const sellerContext = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  const seller = await newUser(sellerContext.request, 'seller', 'ultra');
  const run = uniqueId();
  const handle = `e2e-${run}`.slice(0, 30);
  // Unique code: another browser's run publishes at the same time, and copies are refused.
  await seller.app.pane('props-probe', {
    name: 'Runway source',
    files: { html: `<p id="out">market ${run}</p>` },
  });
  await addSession(sellerContext, seller.cookie);
  const studio = await sellerContext.newPage();
  await studio.goto('/studio');

  // Profile.
  await studio.getByRole('tab', { name: 'Profile' }).click();
  await studio.getByLabel('Handle', { exact: true }).fill(handle);
  await studio.getByLabel('Name shown', { exact: true }).fill('E2E Seller');
  await studio.getByLabel('Your store’s link', { exact: true }).fill('https://store.example.com');
  // What buyers see follows what is typed.
  await expect(
    studio.getByRole('region', { name: 'What buyers see' }).getByText('Opens store.example.com'),
  ).toBeVisible();
  await studio.getByRole('button', { name: 'Save profile' }).click();
  await expect(studio.getByText('Profile saved', { exact: true })).toBeVisible();

  // A key listing from the pane, in the form's three steps.
  await studio.getByRole('tab', { name: 'Listings' }).click();
  // In the page's header (the empty list offers it too).
  await studio.getByRole('button', { name: 'New listing' }).first().click();
  const form = studio.getByRole('dialog', { name: 'New listing' });
  await choose(form.getByLabel('Pane', { exact: true }), { label: 'Runway source · version 1' });
  await form.getByLabel('Name', { exact: true }).fill('Runway');
  await form.getByLabel('One line', { exact: true }).fill('Months of cash left.');
  const card = form.getByRole('article', { name: 'The pane’s card on the Marketplace' });
  await expect(card.getByText('Months of cash left.', { exact: true })).toBeVisible();
  await form.getByRole('button', { name: 'Next: Price' }).click();
  await expect(form.getByLabel('Paid, with a key')).toBeChecked();
  await form.getByRole('button', { name: 'Next: License' }).click();
  await expect(form.getByLabel('Personal use')).toBeChecked();
  await form.getByRole('button', { name: 'Save draft' }).click();
  await expect(form).toBeHidden();

  // Publishing takes the pane's pictures here, in the seller's browser (FR-15.10, OQ-117).
  const row = studio
    .getByRole('list', { name: 'Your listings' })
    .getByRole('listitem', { name: 'Runway' });
  await expect(row.getByText('Draft', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Publish: Runway' }).click();
  const publish = studio.getByRole('dialog', { name: 'Publish Runway?' });
  const stages = publish.getByRole('group', { name: 'The pane at three sizes' });
  await expect(stages.locator('iframe')).toHaveCount(3);
  // The pane itself runs in each, with its settings' defaults: what the seller sees is taken.
  for (const n of [0, 1, 2])
    await expect(stages.locator('iframe').nth(n).contentFrame().locator('#out')).toContainText(
      '"title":"Hello"',
    );
  await expect(publish.getByText('It reaches nothing outside Dotpane')).toBeVisible();
  await publish.getByRole('button', { name: 'Publish', exact: true }).click();
  // LR-51: it waits for the owner's review before buyers see it.
  await expect(
    studio.getByText('Runway version 1 is waiting for review', { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(row.getByText('Not live yet', { exact: true })).toBeVisible();
  await expect(row.getByText('Version 1 is waiting for review', { exact: true })).toBeVisible();
  const listings = await seller.app.call<{ id: string; name: string }[]>('GET', '/studio/listings');
  const listingId = listings.find((l) => l.name === 'Runway')?.id ?? '';
  // The three pictures are kept for the version in review, each a real picture of the pane.
  const kept = await seller.app.call<{
    version: number;
    pictures: { kind: string; width: number; height: number }[];
  }>('GET', `/studio/listings/${listingId}/pictures`);
  expect(kept.version).toBe(1);
  expect(kept.pictures.map((p) => p.kind).sort()).toEqual(['phone', 'usual', 'wide']);
  const usual = kept.pictures.find((p) => p.kind === 'usual');
  const wide = kept.pictures.find((p) => p.kind === 'wide');
  expect(usual?.width).toBeGreaterThanOrEqual(120);
  expect(wide?.width).toBeGreaterThanOrEqual(usual?.width ?? 0);
  // The seller sees their own picture on the row at once.
  await expect
    .poll(() => row.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(usual?.width);

  // One key, shown once.
  await studio.getByRole('tab', { name: 'License keys' }).click();
  await studio.getByRole('group', { name: 'Which panes' }).getByText('Runway').click();
  await studio.getByLabel('How many keys', { exact: true }).fill('1');
  await expect(
    studio.getByText('1 key for Runway. Each works for 1 account and never stops working.'),
  ).toBeVisible();
  await studio.getByRole('button', { name: 'Make 1 key' }).click();
  const shown = studio.getByRole('dialog', { name: '1 key for Runway' });
  const key = (await shown.getByRole('list', { name: 'New keys' }).innerText()).trim();
  expect(key).toMatch(/^DP(-[A-Z2-9]{4}){4}$/);
  await shown.getByRole('button', { name: 'Close without saving' }).click();
  await expect(
    studio.getByRole('region', { name: 'Your keys' }).getByRole('button', { name: 'Not used · 1' }),
  ).toBeVisible();
  await sellerContext.close();
  // Nobody sees them before the owner approves the version.
  expect(
    (await page.request.get(`/api/v1/market/listings/${listingId}/pictures/usual`)).status(),
  ).toBe(404);
  approveListing(listingId, 1);

  // The storefront shows the pane picture first, with Paid on it.
  await page.goto('/market');
  await page.getByRole('searchbox', { name: 'Search the Marketplace' }).fill(handle);
  const listed = page.getByRole('article', { name: 'Runway', exact: true });
  await expect(listed.getByText('Paid', { exact: true })).toBeVisible();
  await expect(listed.getByText('Doesn’t use the internet', { exact: true })).toBeVisible();
  const cardPicture = listed.locator('img');
  await expect(cardPicture).toHaveAttribute(
    'src',
    `/api/v1/market/listings/${listingId}/pictures/usual?v=1`,
  );
  await expect
    .poll(() => cardPicture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(usual?.width);
  await listed.getByRole('link', { name: 'Runway', exact: true }).click();
  await expect(page).toHaveURL(`/market/${listingId}`);

  // The buyer redeems it on the pane's page.
  await expect(page.getByRole('heading', { level: 1, name: 'Runway' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'License: personal use' })).toBeVisible();
  // Its pictures at the sizes it has; choosing one shows it large.
  await page
    .getByRole('group', { name: 'Sizes' })
    .getByRole('button', { name: 'Wide', exact: true })
    .click();
  const large = page.getByRole('img', { name: 'Runway, wide' });
  await expect
    .poll(() => large.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(wide?.width);
  await expect(
    page.getByRole('list', { name: 'How buying works' }).getByRole('listitem'),
  ).toHaveCount(3);
  await page.getByRole('button', { name: 'I have a key' }).click();
  const redeem = page.getByRole('dialog', { name: 'Redeem a key' });
  await redeem.getByLabel('License key', { exact: true }).fill(key);
  await redeem.getByRole('button', { name: 'Check key' }).click();
  const review = page.getByRole('dialog', { name: 'Runway' });
  await review.getByLabel('I accept the seller’s license', { exact: true }).check();
  await review.getByRole('button', { name: 'Add to My panes' }).click();
  const done = page.getByRole('dialog', { name: 'Added to My panes' });
  await expect(done.getByRole('link', { name: 'Open Runway' })).toBeVisible();
  await done.getByRole('button', { name: 'Done' }).click();
  await page.goto('/panes');
  const bought = page
    .getByRole('list', { name: 'Panes' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: 'Runway', exact: true }) });
  await expect(bought.getByText('Marketplace', { exact: true })).toBeVisible();
  await expect(bought.getByText(new RegExp(`^From ${handle}`, 'u'))).toBeVisible();

  // The seller's page, signed out.
  const anonymous = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  const visitor = await anonymous.newPage();
  await visitor.goto(`/u/${handle}`);
  await expect(visitor).toHaveURL(`/u/${handle}`);
  await expect(visitor.getByRole('heading', { level: 1, name: 'E2E Seller' })).toBeVisible();
  await expect(visitor.getByRole('link', { name: 'Runway' })).toBeVisible();
  await visitor.getByRole('button', { name: 'Get panes' }).click();
  await expect(
    visitor
      .getByRole('dialog', { name: 'You’re leaving Dotpane' })
      .getByRole('link', { name: 'Open the store' }),
  ).toHaveAttribute('href', 'https://store.example.com/');
  await anonymous.close();
});
