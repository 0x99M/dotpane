// @vitest-environment happy-dom
// TC-GS-010…TC-GS-016 (FR-20): the web side of sharing with people. The api side, and what each
// person can reach, is TC-GS-001…009.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  choose,
  meBody,
  optionsOf,
  problem,
  renderApp,
  setupDom,
  stubApi,
} from '../../test/render.tsx';
import { LinkSection } from '../share-link/LinkSection.tsx';
import { SharedCanvasView } from '../share-link/SharedCanvasView.tsx';
import { GroupsView, namesText, parseAddresses } from './GroupsView.tsx';
import { PeopleSection } from './PeopleSection.tsx';
import { ownerName, sharedBy, SharedWithYouView } from './SharedWithYou.tsx';
import { secretNameFor, ViewerCanvasView, whoseData } from './ViewerCanvasView.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/shared',
}));
// No layout engine in happy-dom: a desktop-wide board, measured.
vi.mock('../../lib/dom-hooks.ts', () => ({
  NARROW_QUERY: '(max-width: 767.98px)',
  useElementWidth: () => 1200,
  useMediaQuery: () => false,
}));

setupDom();

const CANVAS = '01930000-0000-7000-8000-0000000000c1';
const GROUP = '01930000-0000-7000-8000-0000000000a1';
const SHARE = '01930000-0000-7000-8000-0000000000b1';
const INSTANCE = '01930000-0000-7000-8000-0000000000d1';
const SECRET = '01930000-0000-7000-8000-0000000000e1';
const AT = '2026-11-20T10:00:00.000Z';
const TOKEN = `${'a'.repeat(32)}${'B'.repeat(22)}`;
const people = `/api/v1/canvases/${CANVAS}/people`;
const groupsBody = {
  available: true,
  maxGroups: 5,
  maxPeople: 25,
  groups: [
    {
      id: GROUP,
      name: 'Ops team',
      members: [
        { email: 'lee@example.com', opened: true },
        { email: 'sam@example.com', opened: false },
      ],
    },
  ],
};
const canvas = {
  name: 'Ops',
  kind: 'dashboard',
  columns: 12,
  cellHeight: 64,
  sections: [],
  blur: true,
  instances: [
    {
      id: INSTANCE,
      paneName: 'Sign-ups',
      versionNumber: null,
      x: 0,
      y: 0,
      w: 4,
      h: 2,
      shown: true,
    },
  ],
};
const viewer = (over: Record<string, unknown> = {}) => ({
  id: SHARE,
  kind: 'people',
  ownerEmail: 'dana@example.com',
  keys: 'owner',
  paused: false,
  canvas,
  minRefreshSeconds: 60,
  slots: [],
  hosts: [],
  newHosts: [],
  keysReady: false,
  ...over,
});

describe('the Share dialog’s People tab (FR-20.1–FR-20.3)', () => {
  it('TC-GS-010 below Max it points at the plans; on Max it shares with groups and addresses on the chosen keys', async () => {
    stubApi({
      [`GET ${people}`]: { status: 200, body: { share: null, available: false, maxPeople: 0 } },
    });
    const pro = renderApp(<PeopleSection canvasId={CANVAS} />);
    expect(await screen.findByText(/Max and Ultra can share this canvas with people/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    pro.unmount();

    const calls = stubApi({
      [`GET ${people}`]: { status: 200, body: { share: null, available: true, maxPeople: 25 } },
      'GET /api/v1/groups': { status: 200, body: groupsBody },
      [`PUT ${people}`]: {
        status: 200,
        body: {
          share: {
            keys: 'viewer',
            blur: true,
            groupIds: [GROUP],
            emails: ['kim@example.com'],
            people: 3,
            createdAt: AT,
          },
          available: true,
          maxPeople: 25,
        },
      },
      [`DELETE ${people}`]: { status: 204 },
    });
    renderApp(<PeopleSection canvasId={CANVAS} />);
    const share = await screen.findByRole('button', { name: 'Share' });
    expect(share).toHaveProperty('disabled', true);
    await userEvent.click(await screen.findByRole('checkbox', { name: /Ops team/ }));
    await userEvent.type(screen.getByLabelText('People'), 'not-an-address');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText('Enter an email address.')).toBeTruthy();
    await userEvent.clear(screen.getByLabelText('People'));
    await userEvent.type(screen.getByLabelText('People'), 'Kim@Example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(
      within(screen.getByRole('list', { name: 'People added' })).getByText('kim@example.com'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: /Each person’s own/ }));
    await userEvent.click(share);
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        keys: 'viewer',
        blur: true,
        groupIds: [GROUP],
        emails: ['kim@example.com'],
      });
    });
    expect(await screen.findByText('Shared with 3 people.')).toBeTruthy();
    expect(screen.getByText('Shared. Everyone new gets an email.')).toBeTruthy();

    // Stopping asks first.
    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing…' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE' && c.url === people)).toBe(true);
    });
  });

  it('TC-GS-011 a link’s key choice: on the owner’s keys, then each viewer’s own', async () => {
    const route = `/api/v1/canvases/${CANVAS}/share`;
    const calls = stubApi({
      [`GET ${route}`]: {
        status: 200,
        body: {
          share: { url: `https://app.dotpane.com/v/${TOKEN}`, blur: true, createdAt: AT },
          available: true,
        },
      },
      [`GET ${route}/keys`]: { status: 200, body: { keys: 'owner' } },
      [`PUT ${route}/keys`]: { status: 200, body: { keys: 'viewer' } },
    });
    renderApp(<LinkSection canvasId={CANVAS} />);
    expect(await screen.findByRole('radio', { name: /Mine · no sign-in/ })).toHaveProperty(
      'checked',
      true,
    );
    await userEvent.click(screen.getByRole('radio', { name: /Each viewer’s own/ }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ keys: 'viewer' });
    });
    expect(await screen.findByText('Viewers now sign in and use their own keys.')).toBeTruthy();
    expect(screen.getByText(/Viewers sign in, add their own keys/)).toBeTruthy();
  });
});

describe('Settings → People and groups (FR-20.2)', () => {
  it('TC-GS-012 lists who opened what; makes a group from typed addresses; adds and removes people; deletes after asking', async () => {
    expect(parseAddresses('a@example.com, B@example.com\nnope a@example.com')).toEqual({
      emails: ['a@example.com', 'b@example.com'],
      bad: ['nope'],
    });
    const calls = stubApi({
      'GET /api/v1/groups': { status: 200, body: groupsBody },
      'POST /api/v1/groups': {
        status: 201,
        body: { id: GROUP, name: 'Investors', members: [] },
      },
      [`PATCH /api/v1/groups/${GROUP}`]: { status: 200, body: groupsBody.groups[0] },
      [`DELETE /api/v1/groups/${GROUP}`]: { status: 204 },
      // OQ-116: which canvases the group sees.
      'GET /api/v1/groups/canvases': {
        status: 200,
        body: {
          groups: [
            {
              groupId: GROUP,
              canvases: [
                { id: CANVAS, name: 'Launch plan' },
                { id: GROUP, name: 'Server status' },
              ],
            },
          ],
        },
      },
    });
    renderApp(<GroupsView />);
    const list = await screen.findByRole('list', { name: 'People in Ops team' });
    // Each person is a chip that says whether they opened something.
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['lee@example.comopened', 'sam@example.comnot opened yet']);
    // Nothing says whether someone has an account (OQ-107).
    expect(screen.queryByText(/account yet/i)).toBeNull();
    // The card says how many people it has and which canvases it sees.
    const card = screen.getByRole('region', { name: 'Ops team' });
    expect(
      await within(card).findByText('2 people · sees Launch plan and Server status'),
    ).toBeTruthy();
    expect(namesText(['A'])).toBe('A');
    expect(namesText(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more');
    expect(screen.getByText(/^1 of 5 groups · 2 people in them, up to 25 a group/u)).toBeTruthy();

    // A new group is made in a dialog.
    await userEvent.click(screen.getByRole('button', { name: 'New group' }));
    const dialog = screen.getByRole('dialog', { name: 'New group' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Investors');
    await userEvent.type(within(dialog).getByLabelText('People'), 'x@example.com, wrong');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make group' }));
    expect(within(dialog).getByText('Not an email address: wrong')).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText('People'));
    await userEvent.type(within(dialog).getByLabelText('People'), 'x@example.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make group' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        name: 'Investors',
        emails: ['x@example.com'],
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Several addresses at once; one already in the group is left out, a wrong one stops it.
    const add = screen.getByLabelText('Add people to Ops team');
    await userEvent.type(add, 'new@example.com wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(within(card).getByText('Not an email address: wrong')).toBeTruthy();
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await userEvent.clear(add);
    await userEvent.type(add, 'new@example.com, SAM@example.com; third@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        emails: ['lee@example.com', 'sam@example.com', 'new@example.com', 'third@example.com'],
      });
    });
    await userEvent.click(screen.getByRole('button', { name: 'Remove sam@example.com' }));
    await waitFor(() => {
      expect(calls.filter((c) => c.method === 'PATCH')[1]?.body).toEqual({
        emails: ['lee@example.com'],
      });
    });
    await userEvent.click(screen.getByRole('button', { name: 'Delete group…' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
    });
  });
});

describe('Settings → People and groups: what a group sees (OQ-116)', () => {
  it('TC-GS-012 a group no canvas is shared with says so; without the answer it says nothing', async () => {
    stubApi({
      'GET /api/v1/groups': { status: 200, body: groupsBody },
      'GET /api/v1/groups/canvases': { status: 200, body: { groups: [] } },
    });
    const first = renderApp(<GroupsView />);
    const card = await screen.findByRole('region', { name: 'Ops team' });
    expect(await within(card).findByText('2 people · no canvas shared with it yet')).toBeTruthy();
    first.unmount();

    // The answer can't be had: the card keeps its people and claims nothing.
    stubApi({ 'GET /api/v1/groups': { status: 200, body: groupsBody } });
    renderApp(<GroupsView />);
    const plain = await screen.findByRole('region', { name: 'Ops team' });
    expect(within(plain).getByText('2 people')).toBeTruthy();
    expect(within(plain).queryByText(/no canvas shared/u)).toBeNull();
  });
});

describe('Shared with you (FR-20.4, FR-20.8)', () => {
  // The side menu's half of TC-GS-013 is in components/shell/shell.test.tsx.
  it('TC-GS-013 the list says who each is from, whose data, its state and one action; the rest is in its menu, and Leave asks first', async () => {
    const KEYS = '01930000-0000-7000-8000-0000000000b3';
    const shares = [
      {
        id: SHARE,
        kind: 'people',
        canvasName: 'Ops',
        ownerEmail: 'dana@example.com',
        keys: 'owner',
        isNew: true,
        paused: false,
      },
      {
        id: KEYS,
        kind: 'people',
        canvasName: 'Sales board',
        ownerEmail: 'priya@example.com',
        keys: 'viewer',
        isNew: false,
        paused: false,
      },
      {
        id: GROUP,
        kind: 'link',
        canvasName: 'Revenue',
        ownerEmail: null,
        keys: 'viewer',
        isNew: true,
        paused: true,
      },
    ];
    const calls = stubApi({
      'GET /api/v1/shared': { status: 200, body: { shares } },
      // OQ-116: which of them wait for the viewer's keys (a paused one is told so, and isn't shown as waiting).
      'GET /api/v1/shared/needs': {
        status: 200,
        body: {
          shares: [
            { id: SHARE, needsKeys: false },
            { id: KEYS, needsKeys: true },
            { id: GROUP, needsKeys: true },
          ],
        },
      },
      [`POST /api/v1/shared/${SHARE}/leave`]: { status: 204 },
    });
    renderApp(<SharedWithYouView />);
    const list = await screen.findByRole('list', { name: 'Shared with you' });
    const ops = within(list).getByRole('listitem', { name: 'Ops' });
    expect(within(ops).getByText('From dana@example.com · shows their data')).toBeTruthy();
    expect(within(ops).getByText('New')).toBeTruthy();
    expect(within(ops).getByRole('link', { name: 'Open: Ops' }).getAttribute('href')).toBe(
      `/s/${SHARE}`,
    );
    const sales = within(list).getByRole('listitem', { name: 'Sales board' });
    expect(within(sales).getByText('From priya@example.com · uses your own keys')).toBeTruthy();
    expect(await within(sales).findByText('Needs your keys')).toBeTruthy();
    expect(
      within(sales).getByRole('link', { name: 'Add keys: Sales board' }).getAttribute('href'),
    ).toBe(`/s/${KEYS}`);
    const revenue = within(list).getByRole('listitem', { name: 'Revenue' });
    expect(
      within(revenue).getByText('From a link · paused: their plan no longer includes sharing'),
    ).toBeTruthy();
    expect(within(revenue).getByText('Paused')).toBeTruthy();
    expect(within(revenue).queryByText('Needs your keys')).toBeNull();
    expect(within(revenue).getByRole('link', { name: 'Open: Revenue' })).toBeTruthy();

    // TV mode, Report and Leave are in the row's menu; a paused canvas has no TV mode.
    await userEvent.click(within(revenue).getByRole('button', { name: 'More for Revenue' }));
    expect(screen.queryByRole('menuitem', { name: 'Open in TV mode' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(ops).getByRole('button', { name: 'More for Ops' }));
    expect(screen.getByRole('menuitem', { name: 'Open in TV mode' }).getAttribute('href')).toBe(
      `/tv/shared/${SHARE}`,
    );
    expect(
      decodeURIComponent(
        screen.getByRole('menuitem', { name: 'Report this canvas' }).getAttribute('href') ?? '',
      ),
    ).toContain(`/s/${SHARE}`);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Leave…' }));
    const dialog = screen.getByRole('dialog', { name: 'Leave “Ops”?' });
    expect(
      within(dialog).getByText(
        'It goes from your list. Your keys stay in Keys. Dana can share it with you again.',
      ),
    ).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Leave' }));
    await waitFor(() => {
      expect(calls.some((c) => c.url === `/api/v1/shared/${SHARE}/leave`)).toBe(true);
    });
    expect(sharedBy({ ownerEmail: null, keys: 'owner', paused: false })).toBe(
      'From a link · shows their data',
    );
    expect(ownerName(null)).toBe('The owner');
    expect(ownerName('SAM@example.com')).toBe('Sam');
    expect(ownerName('ops-team+alerts2@example.com')).toBe('The owner');
  });

  it('TC-GS-013 nothing shared says what will show up; without the keys answer a new share on your own keys still says Add keys', async () => {
    stubApi({ 'GET /api/v1/shared': { status: 200, body: { shares: [] } } });
    const empty = renderApp(<SharedWithYouView />);
    expect(
      await screen.findByRole('heading', { name: 'Nothing is shared with you yet' }),
    ).toBeTruthy();
    expect(screen.getByText(/and you get an email\.$/u)).toBeTruthy();
    empty.unmount();

    stubApi({
      'GET /api/v1/shared': {
        status: 200,
        body: {
          shares: [
            {
              id: SHARE,
              kind: 'people',
              canvasName: 'Ops',
              ownerEmail: 'dana@example.com',
              keys: 'viewer',
              isNew: true,
              paused: false,
            },
          ],
        },
      },
    });
    renderApp(<SharedWithYouView />);
    expect(await screen.findByRole('link', { name: 'Add keys: Ops' })).toBeTruthy();
  });
});

describe('a shared canvas (FR-20.4–FR-20.6, FR-20.10)', () => {
  it('TC-GS-014 on the owner’s keys it runs at once, read-only; paused and no-access say why', async () => {
    stubApi({ [`GET /api/v1/shared/${SHARE}`]: { status: 200, body: viewer() } });
    const shown = renderApp(<ViewerCanvasView id={SHARE} />);
    expect(await screen.findByRole('heading', { name: 'Ops' })).toBeTruthy();
    expect(screen.getByText('Read-only')).toBeTruthy();
    expect(screen.getByText('from dana@example.com')).toBeTruthy();
    // One line above the panes: whose data, that it is blurred, the warning and Report it.
    expect(
      screen.getByText(
        /^You see what Dana’s panes load, refreshed about once a minute\. Dana chose to blur private values\. Never type a password or key into a pane here\./u,
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Report it' })).toBeTruthy();
    // On a phone the line is short, so the canvas starts near the top.
    expect(whoseData(viewer() as never, true)).toBe('Dana’s data, refreshed about once a minute.');
    expect(whoseData(viewer({ keys: 'viewer' }) as never, true)).toBe('Loaded with your own keys.');
    // Leave is in the menu, and asks first.
    expect(screen.queryByRole('button', { name: /^Leave/u })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'More for Ops' }));
    expect(screen.queryByRole('menuitem', { name: 'Change your keys' })).toBeNull();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Leave…' }));
    expect(screen.getByRole('dialog', { name: 'Leave “Ops”?' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.getByRole('link', { name: 'TV mode' }).getAttribute('href')).toBe(
      `/tv/shared/${SHARE}`,
    );
    expect(await screen.findByText('This pane has no saved version yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Edit|Add pane|Settings|Share/ })).toBeNull();
    shown.unmount();

    stubApi({
      [`GET /api/v1/shared/${SHARE}`]: {
        status: 200,
        body: viewer({ paused: true, canvas: null }),
      },
    });
    const paused = renderApp(<ViewerCanvasView id={SHARE} />);
    expect(await screen.findByText('This canvas is paused')).toBeTruthy();
    expect(
      screen.getByText(
        'Dana’s plan no longer includes sharing with people. Nothing was deleted; it comes back when they’re on a plan that has it.',
      ),
    ).toBeTruthy();
    paused.unmount();

    stubApi({
      [`GET /api/v1/shared/${SHARE}`]: { status: 404, body: problem(404, 'NOT_FOUND') },
    });
    renderApp(<ViewerCanvasView id={SHARE} />);
    expect(await screen.findByRole('heading', { name: 'You don’t have access' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Shared with you' }).getAttribute('href')).toBe(
      '/shared',
    );
  });

  it('TC-GS-015 on the viewer’s own keys: Add your keys first, with the hosts and the plan; a new host asks for a review', async () => {
    const slot = {
      slot: 'STRIPE_KEY',
      hosts: ['api.stripe.com'],
      panes: ['Payments'],
      secretId: null,
    };
    const calls = stubApi({
      'GET /api/v1/me': { status: 200, body: meBody({ plan: 'free' }) },
      'GET /api/v1/secrets': {
        status: 200,
        body: [
          {
            id: SECRET,
            name: 'STRIPE_KEY',
            hint: '••••4242',
            weak: false,
            allowedHosts: ['api.stripe.com'],
            placement: 'header',
            bindingCount: 0,
            lastUsedAt: null,
          },
        ],
      },
      [`GET /api/v1/shared/${SHARE}`]: {
        status: 200,
        body: viewer({
          keys: 'viewer',
          minRefreshSeconds: 300,
          slots: [slot],
          hosts: ['api.stripe.com', 'cdn.example.com'],
          newHosts: ['api.stripe.com', 'cdn.example.com'],
        }),
      },
      [`PUT /api/v1/shared/${SHARE}/keys`]: {
        status: 200,
        body: viewer({
          keys: 'viewer',
          slots: [{ ...slot, secretId: SECRET }],
          hosts: ['api.stripe.com', 'cdn.example.com'],
          keysReady: true,
        }),
      },
    });
    renderApp(<ViewerCanvasView id={SHARE} />);
    expect(await screen.findByRole('heading', { name: 'Add your keys to see “Ops”' })).toBeTruthy();
    expect(screen.getByText(/^Dana set this canvas to use each viewer’s own keys\./u)).toBeTruthy();
    // "Key", not "secret", in what a person reads (OQ-116, screen 14).
    expect(document.body.textContent).not.toMatch(/secret/iu);
    expect(screen.getByText('Sent only to api.stripe.com.')).toBeTruthy();
    const hosts = screen.getByRole('list', { name: 'Hosts the panes can reach' });
    expect(within(hosts).getByText('cdn.example.com')).toBeTruthy();
    expect(await screen.findByText(/panes refresh at most every 5 min/)).toBeTruthy();
    const use = screen.getByRole('button', { name: 'Use these keys' });
    expect(use).toHaveProperty('disabled', true);
    const keyFor = screen.getByLabelText('Key for STRIPE_KEY');
    await waitFor(async () => {
      expect(await optionsOf(keyFor)).toEqual([
        'Choose a key…',
        'STRIPE_KEY · ••••4242',
        'Add a new key…',
      ]);
    });
    await choose(keyFor, SECRET);
    await userEvent.click(use);
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        keys: [{ slot: 'STRIPE_KEY', secretId: SECRET }],
        hosts: ['api.stripe.com', 'cdn.example.com'],
      });
    });
    expect(
      await screen.findByText(/^The panes load with your own keys, within your plan’s limits\./u),
    ).toBeTruthy();
    // The keys can be changed from the menu.
    await userEvent.click(screen.getByRole('button', { name: 'More for Ops' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Change your keys' }));
    expect(screen.getByRole('button', { name: 'Use these keys' })).toBeTruthy();
  });

  it('TC-GS-015 a new host after approval is marked and must be approved again', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      'GET /api/v1/secrets': { status: 200, body: [] },
      [`GET /api/v1/shared/${SHARE}`]: {
        status: 200,
        body: viewer({
          keys: 'viewer',
          slots: [{ slot: 'T', hosts: ['a.example.com'], panes: ['P'], secretId: SECRET }],
          hosts: ['a.example.com', 'data.example.org'],
          newHosts: ['data.example.org'],
        }),
      },
    });
    renderApp(<ViewerCanvasView id={SHARE} />);
    expect(await screen.findByRole('heading', { name: 'Review what changed' })).toBeTruthy();
    const hosts = screen.getByRole('list', { name: 'Hosts the panes can reach' });
    expect(within(hosts).getAllByText('New')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Approve and use my keys' })).toBeTruthy();
  });

  it('TC-GS-016 a link on viewers’ own keys: signed out it asks to sign in and come back; signed in it opens under Shared with you', async () => {
    expect(secretNameFor('STRIPE_KEY', new Set(['STRIPE_KEY', 'STRIPE_KEY_2']))).toBe(
      'STRIPE_KEY_3',
    );
    stubApi({
      [`GET /api/v1/shares/${TOKEN}/keys`]: { status: 200, body: { keys: 'viewer' } },
      [`POST /api/v1/shares/${TOKEN}/join`]: {
        status: 401,
        body: problem(401, 'UNAUTHENTICATED'),
      },
    });
    const out = renderApp(<SharedCanvasView token={TOKEN} />);
    expect(await screen.findByText('Sign in to see this canvas')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      `/sign-in?next=${encodeURIComponent(`/v/${TOKEN}`)}`,
    );
    // LR-73: the app's signed-out handling isn't set off (it would leave without the link), and
    // the link is remembered for after sign-in.
    expect(out.onUnauthenticated).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('dp:return-to') ?? '{}')).toMatchObject({
      path: `/v/${TOKEN}`,
    });
    out.unmount();

    const replace = vi.fn();
    vi.stubGlobal('location', { pathname: `/v/${TOKEN}`, replace });
    stubApi({
      [`GET /api/v1/shares/${TOKEN}/keys`]: { status: 200, body: { keys: 'viewer' } },
      [`POST /api/v1/shares/${TOKEN}/join`]: { status: 200, body: { id: SHARE } },
    });
    renderApp(<SharedCanvasView token={TOKEN} />);
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(`/s/${SHARE}`);
    });
  });
});
