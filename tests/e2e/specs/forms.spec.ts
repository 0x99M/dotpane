// A pane's forms in real browsers (TDD §6.3, SEC-06). The frame's sandbox is exactly
// `allow-scripts`, so the browser blocks a form's submission before it fires `submit`; the
// runtime fires it instead. A click on the submit button, Enter in a field, and Enter in a form
// with one field and no button each reach the pane's submit listener once; an empty required
// field stops it, and nothing navigates the frame.
import { expect, test } from '../support/fixtures.ts';

const files = {
  html: [
    '<div class="pane">',
    '<form id="add"><input id="item" aria-label="Item" value="milk"><button id="add-btn">Add</button></form>',
    '<form id="quick"><input id="note" aria-label="Note" value="call"></form>',
    '<form id="save"><input id="name" aria-label="Name" required><button>Save</button></form>',
    '<p id="out"></p>',
    '</div>',
  ].join(''),
  css: '.pane{padding:8px}',
  js: `
const out = document.getElementById('out');
for (const id of ['add', 'quick', 'save'])
  document.getElementById(id).addEventListener('submit', (e) => {
    e.preventDefault();
    out.textContent += id + ':' + (e.submitter ? e.submitter.id || 'button' : '-') + ' ';
  });`,
  manifest: JSON.stringify({ name: 'Forms', size: { default: [4, 4] } }),
};

test('TC-E2E-041 a pane’s form submits once by click or Enter, inside the sandbox', async ({
  signedIn: page,
  user,
}) => {
  const canvas = await user.app.canvas('Forms');
  const pane = await user.app.pane('emitter', { name: 'Forms', files });
  await user.app.place(canvas.id, pane.id);
  await page.goto(`/c/${canvas.id}`);
  const frame = page.frameLocator('article[aria-label="Forms"] [data-testid="pane-frame"] iframe');
  const out = frame.locator('#out');

  await frame.getByRole('button', { name: 'Add' }).click();
  await expect(out).toHaveText('add:add-btn');
  await frame.getByLabel('Item').press('Enter');
  await expect(out).toHaveText('add:add-btn add:add-btn');
  await frame.getByLabel('Note').press('Enter');
  await expect(out).toHaveText('add:add-btn add:add-btn quick:-');

  // An empty required field: the browser's own check stops it.
  await frame.getByRole('button', { name: 'Save' }).click();
  await frame.getByLabel('Name').fill('Ada');
  await frame.getByRole('button', { name: 'Save' }).click();
  await expect(out).toHaveText('add:add-btn add:add-btn quick:- save:button');

  // The frame never navigated: the pane is still the same document.
  await expect(frame.getByRole('button', { name: 'Add' })).toBeVisible();
});
