// Sharing with people (FR-20) in real browsers: a Max owner shares a canvas with an address from
// the Share dialog's People tab; that person, on Free, finds it under Shared with you, opens it
// read-only with the pane running on the owner's keys, and leaves it.
import { APP_URL } from '../support/env.ts';
import { addSession, expect, newUser, test } from '../support/fixtures.ts';

const files = {
  html: '<div class="pane"><p id="v">184</p><p>Sign-ups today</p></div>',
  css: '.pane{padding:8px;font:600 20px sans-serif}',
  js: "document.getElementById('v').dataset.ready = '1';",
  manifest: JSON.stringify({ name: 'Sign-ups', size: { default: [4, 2] } }),
};

test('TC-E2E-059 sharing with people: shared by a Max owner, opened read-only on Free, left', async ({
  page,
  context,
  request,
  browser,
}) => {
  const owner = await newUser(request, 'owner', 'max');
  // The viewer, in a browser of their own and signed in through its requests: signing in through
  // `request`, which holds the owner's cookie, would end the owner's session (as market.spec.ts).
  const theirs = await browser.newContext({ baseURL: APP_URL, ignoreHTTPSErrors: true });
  const viewer = await newUser(theirs.request, 'viewer', 'free');
  const canvas = await owner.app.canvas('Ops room');
  const pane = await owner.app.pane('emitter', { name: 'Sign-ups', files });
  await owner.app.place(canvas.id, pane.id, { x: 0, y: 0 });

  await addSession(context, owner.cookie);
  await page.goto(`/c/${canvas.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Share “Ops room”' });
  await dialog.getByRole('tab', { name: 'People' }).click();
  // The field, not the tab panel the People tab also names.
  await dialog.getByRole('textbox', { name: 'People', exact: true }).fill(viewer.email);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(dialog.getByText('Shared with 1 person.')).toBeVisible();

  // Settings → People and groups (OQ-116, screen 18): a group made in the dialog, several
  // addresses added at once, and the canvases it sees once one is shared with it.
  await page.goto('/account/groups');
  await page.getByRole('button', { name: 'New group' }).click();
  const fresh = page.getByRole('dialog', { name: 'New group' });
  await fresh.getByLabel('Name', { exact: true }).fill('Ops team');
  await fresh.getByRole('button', { name: 'Make group' }).click();
  await expect(fresh).toBeHidden();
  const group = page.getByRole('region', { name: 'Ops team' });
  await expect(group.getByText('0 people · no canvas shared with it yet')).toBeVisible();
  await group.getByLabel('Add people to Ops team').fill('first@example.com, second@example.com');
  await group.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(
    group.getByRole('list', { name: 'People in Ops team' }).getByRole('listitem'),
  ).toHaveText([/first@example\.com\s*not opened yet/u, /second@example\.com\s*not opened yet/u]);
  const groups = await owner.app.call<{ groups: { id: string; name: string }[] }>('GET', '/groups');
  await owner.app.call('PUT', `/canvases/${canvas.id}/people`, {
    keys: 'owner',
    emails: [viewer.email],
    groupIds: groups.groups.map((g) => g.id),
  });
  await page.reload();
  await expect(group.getByText('2 people · sees Ops room')).toBeVisible();

  try {
    await addSession(theirs, viewer.cookie);
    const them = await theirs.newPage();
    await them.goto('/shared');
    const row = them
      .getByRole('list', { name: 'Shared with you' })
      .getByRole('listitem', { name: 'Ops room' });
    await expect(row.getByText(`From ${owner.email} · shows their data`)).toBeVisible();
    await expect(row.getByText('New', { exact: true })).toBeVisible();
    // The side menu links here once something is shared, and says it is new.
    await expect(
      them
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link', { name: 'Shared with you 1 new' }),
    ).toBeVisible();
    await row.getByRole('link', { name: 'Open: Ops room' }).click();
    await expect(them.getByRole('heading', { name: 'Ops room' })).toBeVisible();
    await expect(them.getByText('Read-only')).toBeVisible();
    const frame = them
      .locator('article[aria-label="Sign-ups"] [data-testid="pane-frame"] iframe')
      .contentFrame();
    await expect(frame.locator('#v[data-ready="1"]')).toHaveText('184');
    await expect(them.getByRole('button', { name: /Edit|Add pane|Settings/ })).toHaveCount(0);

    // One line above the panes says whose data it is; Leave is in the menu and asks first.
    await expect(
      them.getByText(/^You see what .+’s panes load, refreshed about once a minute\./),
    ).toBeVisible();
    await them.getByRole('button', { name: 'More for Ops room' }).click();
    await them.getByRole('menuitem', { name: 'Leave…' }).click();
    await them
      .getByRole('dialog', { name: 'Leave “Ops room”?' })
      .getByRole('button', { name: 'Leave', exact: true })
      .click();
    await expect(them).toHaveURL(/\/shared$/);
    await expect(
      them.getByRole('heading', { name: 'Nothing is shared with you yet' }),
    ).toBeVisible();
  } finally {
    await theirs.close();
  }
});
