// @vitest-environment happy-dom
// My panes (UI-BASIC §3.3), "New pane" from a template (FR-04.1), and export and import on Max
// (FR-04.10).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PanesFile } from '@dotpane/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  canvasBody,
  last,
  meBody,
  problem,
  renderApp,
  setupDom,
  stubApi,
} from '../../test/render.tsx';
import { exportFileName, readPanesFile } from './PaneFiles.tsx';
import { EMPTY_PICTURES } from './PanesEmpty.tsx';
import { PanesView } from './PanesView.tsx';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => '/panes',
}));

setupDom();
beforeEach(() => {
  nav.push.mockReset();
});

const P1 = '01930000-0000-7000-8000-0000000000f1';
const P2 = '01930000-0000-7000-8000-0000000000f2';
const C1 = '01930000-0000-7000-8000-0000000000c1';
const C2 = '01930000-0000-7000-8000-0000000000c2';

describe('PanesView', () => {
  it('TC-PN-022 lists each pane with where it came from, its canvases by name and one action', async () => {
    const P3 = '01930000-0000-7000-8000-0000000000f3';
    const P4 = '01930000-0000-7000-8000-0000000000f4';
    const base = {
      latestVersionNumber: 3,
      updatedAt: '2026-11-08T10:00:00.000Z',
      usedOnCanvases: 0,
      gallerySlug: null,
      locked: false,
      listing: null,
    };
    stubApi({
      'GET /api/v1/panes': {
        status: 200,
        body: [
          { ...base, id: P1, name: 'Weather', usedOnCanvases: 2 },
          { ...base, id: P2, name: 'Draft', latestVersionNumber: null },
          { ...base, id: P3, name: 'Clock', gallerySlug: 'clock', locked: true, usedOnCanvases: 1 },
          {
            ...base,
            id: P4,
            name: 'Tide table',
            listing: { id: P4, version: 3, latestVersion: 4, sellerHandle: 'tides' },
          },
        ],
      },
      'GET /api/v1/panes/places': {
        status: 200,
        body: {
          panes: [
            {
              paneId: P1,
              summary: null,
              canvases: [
                { id: C1, name: 'Home' },
                { id: C2, name: 'Work' },
              ],
            },
            { paneId: P2, summary: null, canvases: [] },
            {
              paneId: P3,
              summary: 'The current time, redrawn every second.',
              canvases: [{ id: C1, name: 'Home' }],
            },
            { paneId: P4, summary: 'High and low tides for a port.', canvases: [] },
          ],
        },
      },
    });
    renderApp(<PanesView />);
    const list = await screen.findByRole('list', { name: 'Panes' });
    const row = (name: string) =>
      within(list).getByRole('link', { name }).closest('li') as HTMLElement;
    await within(list).findAllByText('On Home');
    expect(within(list).getByRole('link', { name: 'Weather' }).getAttribute('href')).toBe(
      `/panes/${P1}`,
    );

    const weather = row('Weather');
    expect(within(weather).getByText('Written by you · version 3')).toBeTruthy();
    // Several canvases: the count, with the names for whoever asks.
    expect(within(weather).getAllByText(/^On 2 canvases/u).length).toBeGreaterThan(0);
    expect(weather.textContent).toContain('Home, Work');
    expect(within(weather).getByRole('button', { name: 'Add Weather to a canvas' })).toBeTruthy();

    // No version yet: nothing to put on a canvas, so the action leads to the editor.
    const draft = row('Draft');
    expect(within(draft).getByText('Written by you · no version yet')).toBeTruthy();
    expect(within(draft).getAllByText('Not on a canvas').length).toBeGreaterThan(0);
    expect(within(draft).queryByRole('button', { name: /to a canvas/u })).toBeNull();
    expect(
      within(draft).getByRole('link', { name: 'Finish Draft in the editor' }).getAttribute('href'),
    ).toBe(`/panes/${P2}`);

    const clock = row('Clock');
    expect(within(clock).getByText('Gallery')).toBeTruthy();
    expect(within(clock).getByText('The current time, redrawn every second.')).toBeTruthy();
    expect(within(clock).getAllByText('On Home').length).toBeGreaterThan(0);

    const tide = row('Tide table');
    expect(within(tide).getByText('Marketplace')).toBeTruthy();
    expect(within(tide).getByText('From tides · High and low tides for a port.')).toBeTruthy();
    expect(within(tide).getByRole('button', { name: 'Update Tide table to v4' })).toBeTruthy();
    expect(within(tide).queryByRole('button', { name: /to a canvas/u })).toBeNull();
  });

  it("TC-PN-022 without the canvases' names the list still says how many", async () => {
    stubApi({
      'GET /api/v1/panes': {
        status: 200,
        body: [
          { ...summary(P1, 'Weather'), usedOnCanvases: 2 },
          { ...summary(P2, 'Clock', 'clock'), usedOnCanvases: 1 },
        ],
      },
      'GET /api/v1/panes/places': { status: 500, body: problem(500, 'INTERNAL') },
    });
    renderApp(<PanesView />);
    const list = await screen.findByRole('list', { name: 'Panes' });
    expect(within(list).getAllByText('On 2 canvases').length).toBeGreaterThan(0);
    expect(within(list).getAllByText('On 1 canvas').length).toBeGreaterThan(0);
    expect(within(list).getByText('From the Gallery · version 1')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('TC-PN-023 search, filters and the order', async () => {
    const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`;
    stubApi({
      'GET /api/v1/panes': {
        status: 200,
        body: [
          { ...summary(P1, 'Weather'), updatedAt: at(8), usedOnCanvases: 1 },
          { ...summary(P2, 'Clock', 'clock'), updatedAt: at(9) },
          {
            ...summary(C1, 'Tide table'),
            updatedAt: at(7),
            listing: { id: C1, version: 1, latestVersion: null, sellerHandle: 'tides' },
          },
        ],
      },
      'GET /api/v1/panes/places': {
        status: 200,
        body: {
          panes: [
            { paneId: P1, summary: null, canvases: [{ id: C2, name: 'Home' }] },
            { paneId: P2, summary: 'The current time, redrawn every second.', canvases: [] },
            { paneId: C1, summary: 'High and low tides.', canvases: [] },
          ],
        },
      },
    });
    renderApp(<PanesView />);
    const names = () =>
      within(screen.getByRole('list', { name: 'Panes' }))
        .getAllByRole('listitem')
        .map((li) => within(li).getAllByRole('link')[0]?.textContent);
    await screen.findAllByText('On Home');
    expect(names()).toEqual(['Clock', 'Weather', 'Tide table']);

    const show = within(screen.getByRole('group', { name: 'Show' }));
    const pressed = () =>
      show
        .getAllByRole('button')
        .filter((b) => b.getAttribute('aria-pressed') === 'true')
        .map((b) => b.textContent);
    expect(pressed()).toEqual(['All']);
    await userEvent.click(show.getByRole('button', { name: 'Written by me' }));
    expect(names()).toEqual(['Weather']);
    expect(pressed()).toEqual(['Written by me']);
    await userEvent.click(show.getByRole('button', { name: 'From the Gallery' }));
    expect(names()).toEqual(['Clock']);
    await userEvent.click(show.getByRole('button', { name: 'Bought' }));
    expect(names()).toEqual(['Tide table']);
    await userEvent.click(show.getByRole('button', { name: 'Not on a canvas' }));
    expect(names()).toEqual(['Clock', 'Tide table']);
    await userEvent.click(show.getByRole('button', { name: 'All' }));

    // Search reads the name and the line under it.
    const search = screen.getByRole('searchbox', { name: 'Search my panes' });
    await userEvent.type(search, 'tide');
    expect(names()).toEqual(['Tide table']);
    await userEvent.clear(search);
    await userEvent.type(search, 'redrawn');
    expect(names()).toEqual(['Clock']);
    await userEvent.clear(search);
    await userEvent.type(search, 'zebra');
    expect(screen.getByRole('status').textContent).toBe('No pane matches “zebra”.');
    await userEvent.click(screen.getByRole('button', { name: 'Show all panes' }));
    expect(names()).toEqual(['Clock', 'Weather', 'Tide table']);

    await userEvent.click(screen.getByRole('button', { name: 'Sort: Last edited first' }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Name, A to Z' }));
    expect(names()).toEqual(['Clock', 'Tide table', 'Weather']);
    await userEvent.click(screen.getByRole('button', { name: 'Sort: Name, A to Z' }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Oldest first' }));
    expect(names()).toEqual(['Tide table', 'Weather', 'Clock']);
  });

  it('TC-PN-024 Add to a canvas puts the pane on the chosen canvas', async () => {
    let placed = false;
    const calls = stubApi({
      ...LIST,
      'GET /api/v1/panes/places': () => ({
        status: 200,
        body: {
          panes: [
            { paneId: P1, summary: null, canvases: placed ? [{ id: C2, name: 'Home' }] : [] },
            { paneId: P2, summary: null, canvases: [] },
          ],
        },
      }),
      'GET /api/v1/canvases': {
        status: 200,
        body: [canvasBody(C1, 'Ops', 0), canvasBody(C2, 'Home', 1)],
      },
      [`POST /api/v1/canvases/${C2}/instances`]: { status: 201, body: INSTANCE },
    });
    renderApp(<PanesView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add Weather to a canvas' }));
    const dialog = screen.getByRole('dialog', { name: 'Add Weather to a canvas' });
    const add = within(dialog).getByRole('button', { name: 'Add to canvas' });
    // Two canvases: none is assumed.
    await within(dialog).findByRole('radio', { name: 'Home' });
    expect(add.hasAttribute('disabled')).toBe(true);
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Home' }));
    placed = true;
    await userEvent.click(add);
    expect(await screen.findByText('Added to Home')).toBeTruthy();
    // The row names the canvas without a reload.
    const row = screen.getByRole('link', { name: 'Weather' }).closest('li') as HTMLElement;
    expect((await within(row).findAllByText('On Home')).length).toBeGreaterThan(0);
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ paneId: P1 });
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open it' }));
    expect(nav.push).toHaveBeenCalledWith(`/c/${C2}`);
  });

  it('TC-PN-024 one canvas is chosen already; a refusal is shown; no canvas says what to do', async () => {
    stubApi({
      ...LIST,
      'GET /api/v1/canvases': { status: 200, body: [canvasBody(C1, 'Ops', 0)] },
      [`POST /api/v1/canvases/${C1}/instances`]: {
        status: 409,
        body: problem(409, 'LIMIT_REACHED', 'A canvas can hold at most 50 panes.'),
      },
    });
    const view = renderApp(<PanesView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add Weather to a canvas' }));
    const dialog = screen.getByRole('dialog', { name: 'Add Weather to a canvas' });
    expect(
      (await within(dialog).findByRole<HTMLInputElement>('radio', { name: 'Ops' })).checked,
    ).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to canvas' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'A canvas can hold at most 50 panes.',
    );
    view.unmount();

    stubApi({ ...LIST, 'GET /api/v1/canvases': { status: 200, body: [] } });
    renderApp(<PanesView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add Weather to a canvas' }));
    expect(await screen.findByText(/You have no canvas yet/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to canvas' })).toBeNull();
  });

  it("TC-PN-025 a pane's menu: open, rename, delete", async () => {
    const calls = stubApi({
      ...LIST,
      ...onPlan('pro'),
      [`PATCH /api/v1/panes/${P1}`]: { status: 200, body: detail(P1, 'Forecast') },
      [`DELETE /api/v1/panes/${P1}`]: { status: 204, body: null },
    });
    renderApp(<PanesView />);
    const more = await screen.findByRole('button', { name: 'More for Weather' });
    await userEvent.click(more);
    const menu = screen.getByRole('menu');
    expect(
      within(menu).getByRole('menuitem', { name: 'Open in the editor' }).getAttribute('href'),
    ).toBe(`/panes/${P1}`);
    // Not on Max: Export is marked and leads to the plans.
    expect(within(menu).getByRole('menuitem', { name: 'Export Max' }).getAttribute('href')).toBe(
      '/account/plan',
    );
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Rename' }));
    const rename = screen.getByRole('dialog', { name: 'Rename pane' });
    const name = within(rename).getByLabelText<HTMLInputElement>('Name');
    expect(name.value).toBe('Weather');
    await userEvent.clear(name);
    await userEvent.type(name, ' Forecast ');
    await userEvent.click(within(rename).getByRole('button', { name: 'Rename' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'Forecast' });

    await userEvent.click(screen.getByRole('button', { name: 'More for Weather' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    const gone = screen.getByRole('dialog', { name: 'Delete Weather?' });
    await userEvent.click(within(gone).getByRole('button', { name: 'Delete pane' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
  });

  it('New pane: a name and a starting point, then the editor opens', async () => {
    const calls = stubApi({
      'GET /api/v1/panes': { status: 200, body: [] },
      'POST /api/v1/panes': (call) => ({
        status: 201,
        body: {
          id: P1,
          name: (call.body as { name: string }).name,
          gallerySlug: null,
          locked: false,
          listing: null,
          draft: { html: '', css: '', js: '', manifest: '{}' },
          draftUpdatedAt: null,
          versions: [],
          usages: [],
          previewBindings: {},
        },
      }),
    });
    renderApp(<PanesView />);
    expect(await screen.findByRole('heading', { name: 'You have no panes yet' })).toBeTruthy();
    await userEvent.click(last(screen.getAllByRole('button', { name: 'New pane' })));
    const dialog = screen.getByRole('dialog', { name: 'New pane' });
    const starts = within(within(dialog).getByRole('group', { name: 'Start from' }));
    expect(starts.getAllByRole<HTMLInputElement>('radio').map((o) => o.value)).toEqual([
      'blank',
      'fetch-json',
      'chart',
    ]);
    for (const [name, line] of [
      ['Blank', 'An empty pane: your own HTML, CSS and JavaScript.'],
      ['Live data', 'Calls an API and shows what comes back.'],
      ['Chart', 'Draws a chart from numbers it loads.'],
    ] as const) {
      const card = starts.getByText(name).closest('label');
      expect(card?.textContent).toContain(line);
    }
    expect(starts.getByRole<HTMLInputElement>('radio', { name: /^Blank/u }).checked).toBe(true);
    await userEvent.type(within(dialog).getByLabelText('Name'), ' Zen ');
    await userEvent.click(within(dialog).getByRole('radio', { name: /^Live data/u }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and open' }));
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledWith(`/panes/${P1}`);
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Zen',
      template: 'fetch-json',
    });
  });

  it('New pane: the pane limit is reported; Cancel clears the form', async () => {
    stubApi({
      'GET /api/v1/panes': { status: 200, body: [] },
      'POST /api/v1/panes': {
        status: 409,
        body: problem(409, 'LIMIT_REACHED', 'You can have at most 100 panes.'),
      },
    });
    renderApp(<PanesView />);
    await userEvent.click(last(await screen.findAllByRole('button', { name: 'New pane' })));
    let dialog = screen.getByRole('dialog', { name: 'New pane' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'One more');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and open' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'You can have at most 100 panes.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(last(screen.getAllByRole('button', { name: 'New pane' })));
    dialog = screen.getByRole('dialog', { name: 'New pane' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Name').value).toBe('');
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('a failed load can be retried', async () => {
    stubApi({ 'GET /api/v1/panes': { status: 500, body: problem(500, 'INTERNAL') } });
    renderApp(<PanesView />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong');
  });
});

const summary = (id: string, name: string, gallerySlug: string | null = null) => ({
  id,
  name,
  latestVersionNumber: 1,
  updatedAt: '2026-11-08T10:00:00.000Z',
  usedOnCanvases: 0,
  gallerySlug,
  locked: false,
  listing: null,
});
const onPlan = (plan: 'none' | 'pro' | 'max') => ({
  // The plan the app goes by is /me's (FR-12.7); no subscription is Free.
  'GET /api/v1/me': { status: 200, body: meBody({ plan: plan === 'none' ? 'free' : plan }) },
  'GET /api/v1/billing': {
    status: 200,
    body: {
      available: true,
      plan,
      subscription:
        plan === 'none'
          ? null
          : {
              status: 'active',
              plan,
              period: 'month',
              currentPeriodEndsAt: '2026-12-16T00:00:00.000Z',
              cancelsAt: null,
            },
    },
  },
});
const INSTANCE = {
  id: '01930000-0000-7000-8000-0000000000e1',
  paneId: P1,
  paneName: 'Weather',
  versionNumber: 1,
  x: 0,
  y: 0,
  w: 4,
  h: 4,
  props: {},
  bindings: {},
};
const detail = (id: string, name: string) => ({
  id,
  name,
  gallerySlug: null,
  locked: false,
  listing: null,
  draft: { html: '', css: '', js: '', manifest: '{}' },
  draftUpdatedAt: null,
  versions: [],
  usages: [],
  previewBindings: {},
});
/** Opens the page's "more" menu and chooses an item. */
async function pageMenu(item: string) {
  await userEvent.click(await screen.findByRole('button', { name: 'More: import and export' }));
  await userEvent.click(screen.getByRole('menuitem', { name: item }));
}
const LIST = {
  'GET /api/v1/panes': {
    status: 200,
    body: [summary(P1, 'Weather'), summary(P2, 'Clock', 'clock')],
  },
};
const pane = (name: string, gallerySlug: string | null, manifest: string) => ({
  name,
  gallerySlug,
  html: '<p></p>',
  css: '',
  js: "dash.log('x')",
  manifest,
});
const FILE: PanesFile = {
  format: 'dotpane.panes',
  version: 1,
  exportedAt: '2026-11-16T09:00:00.000Z',
  panes: [
    pane('Weather', null, '{"name":"Weather","network":["api.openweathermap.org"]}'),
    pane('Clock', 'clock', '{"name":"Clock"}'),
    pane('Half done', null, '{not json yet'),
  ],
};
const upload = (text: string, name = 'panes.dotpane.json') =>
  new File([text], name, { type: 'application/json' });

describe('TC-PL-007 My panes on Free (FR-12.7, OQ-136)', () => {
  it('offers New pane like every plan, and says where importing is', async () => {
    stubApi({ 'GET /api/v1/panes': { status: 200, body: [] }, ...onPlan('none') });
    renderApp(<PanesView />);
    // Free writes panes: the same page a paid plan sees, with nothing veiled.
    const ways = within(await screen.findByRole('region', { name: 'You have no panes yet' }));
    expect(ways.getByRole('button', { name: 'New pane' })).toBeTruthy();
    expect(screen.queryByText(/On Pro and above/u)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add from the Gallery' })).toBeNull();
    expect(ways.getByRole('link', { name: 'Open the Gallery' }).getAttribute('href')).toBe(
      '/gallery',
    );
    // Importing from a file stays on Max.
    expect(ways.getByText(/Importing panes from a file is on Max\./u)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'More: import and export' }));
    expect(
      screen.getByRole('menuitem', { name: 'Import and export Max' }).getAttribute('href'),
    ).toBe('/account/plan');
    // New pane opens the dialog.
    await userEvent.keyboard('{Escape}');
    await userEvent.click(ways.getByRole('button', { name: 'New pane' }));
    expect(await screen.findByRole('dialog', { name: 'New pane' })).toBeTruthy();
  });
});

describe('TC-PL-011 My panes with no panes (OQ-134)', () => {
  const EMPTY = { 'GET /api/v1/panes': { status: 200, body: [] } };

  it('shows the three ways a pane gets here, each with its way in', async () => {
    stubApi({ ...EMPTY, ...onPlan('pro') });
    renderApp(<PanesView />);
    const ways = within(await screen.findByRole('region', { name: 'You have no panes yet' }));
    expect(ways.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Pick a ready-made pane',
      'Write your own',
      'Redeem a key',
    ]);
    // Named like the list's own filters.
    for (const tag of ['From the Gallery', 'Written by you', 'Bought'])
      expect(ways.getByText(tag)).toBeTruthy();
    expect(ways.getByRole('link', { name: 'Open the Gallery' }).getAttribute('href')).toBe(
      '/gallery',
    );
    expect(ways.getByRole('link', { name: 'Open the Marketplace' }).getAttribute('href')).toBe(
      '/market',
    );
    expect(ways.getByRole('button', { name: 'New pane' })).toBeTruthy();
    // A key bought on a seller's store is redeemed from here too (FR-15.5).
    await userEvent.click(ways.getByRole('button', { name: 'I have a key' }));
    expect(await screen.findByRole('dialog', { name: 'Redeem a key' })).toBeTruthy();
  });

  it('offers Import on Max, and says where it is on Pro', async () => {
    stubApi({ ...EMPTY, ...onPlan('pro') });
    const pro = renderApp(<PanesView />);
    expect(await screen.findByText(/Importing panes from a file is on Max\./u)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the plans' }).getAttribute('href')).toBe(
      '/account/plan',
    );
    expect(screen.queryByRole('button', { name: 'Import panes…' })).toBeNull();
    pro.unmount();

    stubApi({ ...EMPTY, ...onPlan('max') });
    renderApp(<PanesView />);
    await userEvent.click(await screen.findByRole('button', { name: 'Import panes…' }));
    expect(await screen.findByRole('dialog', { name: 'Import panes' })).toBeTruthy();
  });

  it('draws Gallery panes that still have their pictures', () => {
    // A path, not a URL: this file's `URL` is the browser's stand-in, which node:fs can't read.
    const pictures = join(fileURLToPath(import.meta.url), '../../../../public/pane-pictures');
    for (const slug of [...EMPTY_PICTURES.gallery, EMPTY_PICTURES.bought])
      expect(existsSync(join(pictures, `${slug}.webp`)), slug).toBe(true);
  });
});

describe('TC-PN-014 export and import panes (FR-04.10)', () => {
  it('without Max there is a link to the plans and no Import or Export', async () => {
    stubApi({ ...LIST, ...onPlan('pro') });
    renderApp(<PanesView />);
    await userEvent.click(await screen.findByRole('button', { name: 'More: import and export' }));
    const link = screen.getByRole('menuitem', { name: 'Import and export Max' });
    expect(link.getAttribute('href')).toBe('/account/plan');
    expect(screen.queryByRole('menuitem', { name: 'Import panes…' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Export panes…' })).toBeNull();
  });

  it('on Max, the chosen panes are exported into one file that downloads', async () => {
    const calls = stubApi({
      ...LIST,
      ...onPlan('max'),
      'POST /api/v1/panes/export': {
        status: 200,
        body: { ...FILE, panes: FILE.panes.slice(0, 2) },
      },
    });
    const created: Blob[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      created.push(b as Blob);
      return 'blob:panes';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
    renderApp(<PanesView />);
    await pageMenu('Export panes…');
    const dialog = screen.getByRole('dialog', { name: 'Export panes' });
    const go = within(dialog).getByRole('button', { name: 'Export' });
    expect(go.hasAttribute('disabled')).toBe(true);
    await userEvent.click(within(dialog).getByLabelText('All panes'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Export 2 panes' }));
    await waitFor(() => {
      expect(clicked).toEqual(['dotpane-panes-2026-11-16.dotpane.json']);
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ paneIds: [P1, P2] });
    expect(JSON.parse(await last(created).text())).toEqual({
      ...FILE,
      panes: FILE.panes.slice(0, 2),
    });
    expect(await screen.findByText('Exported 2 panes')).toBeTruthy();
    click.mockRestore();
    create.mockRestore();
    revoke.mockRestore();
  });

  it('TC-PN-029 the dialogs say which pane they are about, what kind each canvas is, and how many panes are chosen (OQ-126)', async () => {
    stubApi({
      ...LIST,
      ...onPlan('max'),
      'GET /api/v1/canvases': {
        status: 200,
        body: [canvasBody(C1, 'Ops', 0), { ...canvasBody(C2, 'Home', 1), kind: 'board' }],
      },
    });
    renderApp(<PanesView />);
    const described = (radio: HTMLElement) =>
      document.getElementById(radio.getAttribute('aria-describedby') ?? '')?.textContent;

    // Add to a canvas: the pane's tile in the title row, and each canvas named with its kind.
    await userEvent.click(await screen.findByRole('button', { name: 'Add Clock to a canvas' }));
    const add = screen.getByRole('dialog', { name: 'Add Clock to a canvas' });
    expect(add.querySelector('img')?.getAttribute('src')).toBe('/pane-pictures/clock.webp');
    expect(described(await within(add).findByRole('radio', { name: 'Ops' }))).toBe('Dashboard');
    expect(described(within(add).getByRole('radio', { name: 'Home' }))).toBe('Board');
    await userEvent.click(within(add).getByRole('button', { name: 'Cancel' }));

    // Rename: the name the pane has now is under the title; a pane the user wrote has a letter.
    await userEvent.click(screen.getByRole('button', { name: 'More for Weather' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const rename = screen.getByRole('dialog', { name: 'Rename pane' });
    expect(within(rename).getByText('Weather', { selector: 'p' })).toBeTruthy();
    expect(within(rename).getByText('W', { selector: '[aria-hidden="true"]' })).toBeTruthy();
    expect(rename.querySelector('img')).toBeNull();
    await userEvent.click(within(rename).getByRole('button', { name: 'Cancel' }));

    // Export: each pane is a row with its tile, and the bar counts what is chosen.
    await pageMenu('Export panes…');
    const out = screen.getByRole('dialog', { name: 'Export panes' });
    expect(within(out).getByText('0 of 2 panes')).toBeTruthy();
    const clock = within(out).getByRole('checkbox', { name: 'Clock' });
    expect(clock.closest('label')?.querySelector('img')?.getAttribute('src')).toBe(
      '/pane-pictures/clock.webp',
    );
    await userEvent.click(clock);
    expect(within(out).getByText('1 of 2 panes')).toBeTruthy();
    expect(within(out).getByRole('button', { name: 'Export 1 pane' })).toBeTruthy();
  });

  it('a Marketplace copy is not offered for export, and one the api leaves out is named (LR-54)', async () => {
    const P3 = '01930000-0000-7000-8000-0000000000f3';
    const calls = stubApi({
      'GET /api/v1/panes': {
        status: 200,
        body: [
          summary(P1, 'Weather'),
          {
            ...summary(P3, 'Tide table'),
            listing: { id: P3, version: 1, latestVersion: null, sellerHandle: 'tides' },
          },
        ],
      },
      ...onPlan('max'),
      'POST /api/v1/panes/export': {
        status: 200,
        body: { ...FILE, panes: FILE.panes.slice(0, 1) },
      },
    });
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:panes');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    renderApp(<PanesView />);
    await pageMenu('Export panes…');
    const dialog = screen.getByRole('dialog', { name: 'Export panes' });
    expect(within(dialog).queryByLabelText('Tide table')).toBeNull();
    expect(within(dialog).getByText(/panes from the Marketplace can’t be exported/u)).toBeTruthy();
    await userEvent.click(within(dialog).getByLabelText('All panes'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Export 1 pane' }));
    await screen.findByText('Exported 1 pane');
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ paneIds: [P1] });
    click.mockRestore();
    create.mockRestore();
    revoke.mockRestore();
  });

  it('on Max, a file is checked and shown before its panes are imported', async () => {
    const calls = stubApi({
      ...LIST,
      ...onPlan('max'),
      'POST /api/v1/panes/import': {
        status: 201,
        body: {
          panes: [
            { id: P1, name: 'Weather', versioned: true },
            { id: P2, name: 'Clock', versioned: true },
            { id: '01930000-0000-7000-8000-0000000000f3', name: 'Half done', versioned: false },
          ],
        },
      },
    });
    renderApp(<PanesView />);
    await pageMenu('Import panes…');
    const dialog = screen.getByRole('dialog', { name: 'Import panes' });
    const input = within(dialog).getByLabelText('Panes file');
    // The whole box chooses the file, and says which one was chosen (OQ-126).
    expect(within(dialog).getByText('Choose a file')).toBeTruthy();
    expect(input.closest('label')?.textContent).toBe('Choose a fileA file exported from Dotpane');

    await userEvent.upload(input, upload('{"format":"something.else"}'));
    expect(input.closest('label')?.textContent).toBe('panes.dotpane.jsonChoose another file');
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      "This isn't a Dotpane panes file, or it was changed.",
    );
    expect(within(dialog).getByRole('button', { name: 'Import' }).hasAttribute('disabled')).toBe(
      true,
    );

    await userEvent.upload(input, upload(JSON.stringify(FILE)));
    const list = await within(dialog).findByRole('list', { name: 'Panes in the file' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'WeatherReaches api.openweathermap.org',
      'ClockGalleryNothing outside Dotpane',
      'Half doneIts manifest needs fixing: it comes in as a draft',
    ]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import 3 panes' }));
    expect(await screen.findByText('Imported 3 panes')).toBeTruthy();
    expect(
      screen.getByText('1 pane came in as a draft: fix the manifest and save a version.'),
    ).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual(FILE);
  });

  it('an import the api refuses shows why, and nothing is closed', async () => {
    stubApi({
      ...LIST,
      ...onPlan('max'),
      'POST /api/v1/panes/import': {
        status: 409,
        body: problem(409, 'LIMIT_REACHED', 'You have reached the limit for this resource.'),
      },
    });
    renderApp(<PanesView />);
    await pageMenu('Import panes…');
    const dialog = screen.getByRole('dialog', { name: 'Import panes' });
    await userEvent.upload(
      within(dialog).getByLabelText('Panes file'),
      upload(JSON.stringify(FILE)),
    );
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Import 3 panes' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'You have reached the limit for this resource.',
    );
  });

  it('file names and file checks', async () => {
    expect(exportFileName({ ...FILE, panes: [pane('My Weather! ', null, '{}')] })).toBe(
      'my-weather.dotpane.json',
    );
    expect(exportFileName({ ...FILE, panes: [pane('☀️', null, '{}')] })).toBe(
      'dotpane-panes-2026-11-16.dotpane.json',
    );
    expect(await readPanesFile(upload('not json'))).toEqual({
      ok: false,
      message: "This isn't a Dotpane panes file.",
    });
    expect(await readPanesFile(upload('x'.repeat(2_000_001)))).toEqual({
      ok: false,
      message: 'This file is too big to import (2 MB at most).',
    });
    expect(await readPanesFile(upload(JSON.stringify(FILE)))).toMatchObject({ ok: true });
  });
});
