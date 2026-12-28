// @vitest-environment happy-dom
// The Gallery (FR-13): search by name and tag, "Use this pane", the canvas's Gallery tab, and a
// locked copy in My panes and the editor.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  canvasBody,
  choose,
  chosenIn,
  meBody,
  problem,
  renderApp,
  setupDom,
  stubApi,
} from '../../test/render.tsx';
import { AddPaneDialog } from '../canvas/AddPaneDialog.tsx';
import { EditorView } from '../editor/EditorView.tsx';
import { PanesView } from '../panes/PanesView.tsx';
import { GalleryPaneView } from './GalleryPaneView.tsx';
import { countText, GalleryView } from './GalleryView.tsx';
import { EMPTY_QUERY, matches, search } from './search.ts';
import { TOPICS, topicCounts } from './topics.ts';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => '/gallery',
}));

setupDom();
beforeEach(() => {
  nav.push.mockReset();
});

const C1 = '01930000-0000-7000-8000-0000000000c1';
const C2 = '01930000-0000-7000-8000-0000000000c2';
const S1 = '01930000-0000-7000-8000-0000000000a1';
const P1 = '01930000-0000-7000-8000-0000000000f1';
const I1 = '01930000-0000-7000-8000-0000000000b1';
const NOW = '2026-11-15T10:00:00.000Z';

const TABLE = {
  slug: 'sortable-table',
  plan: 'pro',
  extends: null,
  note: null as string | null,
  extendedBy: [] as string[],
  available: true,
  name: 'Sortable table',
  summary: 'Recent deploys, sorted by any column.',
  tags: ['github', 'devops'],
  refresh: 'Every minute',
  steps: [{ head: 'Ask.', text: 'GitHub, every minute.' }],
  manifest: {
    name: 'Sortable table',
    size: { default: [6, 4] },
    props: { repo: { type: 'string', label: 'Repository (owner/repo)', default: 'owner/repo' } },
    secrets: {
      GITHUB_TOKEN: { label: 'GitHub token', hosts: ['api.github.com'], required: true },
    },
    network: ['api.github.com'],
  },
};
const PADDLE = {
  slug: 'paddle-revenue',
  plan: 'pro',
  extends: null,
  note: null as string | null,
  extendedBy: [] as string[],
  available: true,
  name: 'Paddle revenue',
  summary: 'Sales and earnings.',
  tags: ['paddle', 'payments'],
  refresh: 'Every 15 minutes',
  steps: [{ head: 'Ask.', text: 'Paddle.' }],
  manifest: {
    name: 'Paddle revenue',
    size: { default: [4, 3] },
    secrets: { PADDLE_KEY: { label: 'Paddle key', hosts: ['api.paddle.com'], required: true } },
    network: ['api.paddle.com'],
  },
};
const CLOCK = {
  slug: 'clock',
  plan: 'pro',
  extends: null,
  note: null as string | null,
  extendedBy: [] as string[],
  available: true,
  name: 'Clock',
  summary: 'The current time.',
  tags: ['productivity', 'time'],
  refresh: null,
  steps: [{ head: 'Tick.', text: 'Every second.' }],
  manifest: {
    name: 'Clock',
    size: { default: [3, 4] },
    props: { timeZone: { type: 'string', label: 'Time zone', default: '' } },
  },
};
const ENTRIES = [TABLE, PADDLE, CLOCK];
// The shapes the client sees (manifest defaults applied), for the pure search functions.
const PARSED = ENTRIES.map((e) => ({
  ...e,
  manifest: {
    props: {},
    secrets: {},
    network: [],
    ...e.manifest,
    size: { default: e.manifest.size.default as [number, number] },
  },
})) as unknown as Parameters<typeof search>[0];

const secret = {
  id: S1,
  name: 'GITHUB',
  hint: 'ghp_…9c2e',
  weak: false,
  allowedHosts: ['api.github.com'],
  placement: 'header',
  bindingCount: 0,
  lastUsedAt: null,
};

// The Gallery's services, as `GET /secrets/services` lists them.
const SERVICES = [
  {
    name: 'GitHub',
    hosts: ['api.github.com'],
    slots: [{ name: 'GITHUB_TOKEN', label: 'GitHub key', varies: true }],
    panes: 15,
    slugs: ['sortable-table'],
  },
  {
    name: 'Paddle',
    hosts: ['api.paddle.com'],
    slots: [{ name: 'PADDLE_KEY', label: 'Paddle key', varies: false }],
    panes: 4,
    slugs: ['paddle-revenue'],
  },
];
function routes(extra: Parameters<typeof stubApi>[0] = {}) {
  return stubApi({
    'GET /api/v1/gallery': { status: 200, body: ENTRIES },
    'GET /api/v1/canvases': {
      status: 200,
      body: [canvasBody(C1, 'Ops', 0), canvasBody(C2, 'Home', 1)],
    },
    'GET /api/v1/secrets': { status: 200, body: [secret] },
    'POST /api/v1/gallery/sortable-table/use': {
      status: 201,
      body: { paneId: P1, instanceId: I1 },
    },
    'POST /api/v1/gallery/clock/use': { status: 201, body: { paneId: P1, instanceId: I1 } },
    ...extra,
  });
}

const cardNames = () =>
  within(screen.getByRole('list', { name: 'Gallery panes' }))
    .getAllByRole('article')
    .map((a) => a.getAttribute('aria-labelledby'));

describe('gallery search (FR-13.2)', () => {
  it('TC-GL-009 matches names, summaries and tags; chosen tags must all match', () => {
    expect(search(PARSED, { ...EMPTY_QUERY, text: '#GitHub' }).map((e) => e.slug)).toEqual([
      'sortable-table',
    ]);
    expect(search(PARSED, { ...EMPTY_QUERY, text: 'sales' }).map((e) => e.slug)).toEqual([
      'paddle-revenue',
    ]);
    expect(search(PARSED, { ...EMPTY_QUERY, tags: ['github', 'paddle'] })).toEqual([]);
    expect(search(PARSED, { ...EMPTY_QUERY, setupOnly: true }).map((e) => e.slug)).toEqual([
      'clock',
    ]);
    expect(PARSED.every((e) => matches(e, EMPTY_QUERY))).toBe(true);
    // Topics are chosen by hand and keep their order; a pane the account can't add isn't counted.
    expect(
      topicCounts([...PARSED, ...PARSED, ...PARSED.map((e) => ({ ...e, available: false }))]),
    ).toEqual([
      { tag: 'productivity', name: 'Productivity', count: 2 },
      { tag: 'devops', name: 'DevOps', count: 2 },
    ]);
    expect(TOPICS.slice(0, 6).map((t) => t.name)).toEqual([
      'Productivity',
      'DevOps',
      'Finance',
      'Games',
      'Science',
      'Home',
    ]);
    expect(countText(73, 'tag:devops', '', 68)).toBe('73 panes in DevOps, and 68 more on Max');
    expect(countText(3, 'all', '')).toBe('3 panes');
    expect(countText(1, 'tag:real-estate', ' stripe ')).toBe(
      '1 pane in Real estate, matching “stripe”',
    );
    expect(countText(2, 'no-key', '')).toBe('2 panes that work without a key');
    expect(countText(1200, 'all', 'x')).toBe('1,200 panes matching “x”');
  });

  it('TC-GL-030 every chosen topic holds panes of the real Gallery that every plan can add', () => {
    // The repository's root, five folders up. (`import.meta.url` is the page's here, not the file's.)
    const panes = join(import.meta.dirname, '../../../../..', 'packages/gallery/panes');
    const counts = new Map<string, number>();
    for (const slug of readdirSync(panes).filter((name) => !name.endsWith('-max'))) {
      const { tags } = JSON.parse(readFileSync(join(panes, slug, 'gallery.json'), 'utf8')) as {
        tags: string[];
      };
      for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    // A topic with a handful of panes is not worth a place on the left.
    for (const { tag } of TOPICS) expect(counts.get(tag) ?? 0, tag).toBeGreaterThanOrEqual(5);
    expect(new Set(TOPICS.map((t) => t.tag)).size).toBe(TOPICS.length);
  });
});

describe('GalleryView (FR-13.1, FR-13.2)', () => {
  it('TC-GL-010 cards show the pane, its line and what it needs; search and the left side narrow them', async () => {
    routes({ 'GET /api/v1/secrets/services': { status: 200, body: { services: SERVICES } } });
    renderApp(<GalleryView />);
    expect(await screen.findByRole('heading', { name: 'Sortable table' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('3 panes');
    expect(screen.getByText('3 ready-made panes')).toBeTruthy();
    // Each card: the pane's picture, served by the app itself, what it needs by service, and a
    // link to its page. Never code, and no button that adds it unseen.
    const table = screen.getByRole('article', { name: 'Sortable table' });
    expect(table.querySelector('img')?.getAttribute('src')).toBe(
      '/pane-pictures/sortable-table.webp',
    );
    expect(await within(table).findByText('Uses your GitHub key')).toBeTruthy();
    expect(within(table).getByText('Every minute')).toBeTruthy();
    expect(within(table).getByRole('link', { name: 'Sortable table' }).getAttribute('href')).toBe(
      '/gallery/sortable-table',
    );
    expect(within(table).queryByRole('button')).toBeNull();
    expect(
      within(screen.getByRole('article', { name: 'Paddle revenue' })).getByText(
        'Needs a Paddle key',
      ),
    ).toBeTruthy();
    const clock = screen.getByRole('article', { name: 'Clock' });
    expect(within(clock).getByText('No key needed')).toBeTruthy();
    // A picture that can't be had leaves the pane's letter, not a broken image.
    const picture = clock.querySelector('img');
    if (picture === null) throw new Error('the card has no picture');
    fireEvent.error(picture);
    expect(clock.querySelector('img')).toBeNull();
    expect(clock.textContent).toContain('C');

    const narrow = within(screen.getByRole('navigation', { name: 'Narrow the Gallery' }));
    const pressed = () =>
      narrow
        .getAllByRole('button')
        .filter((b) => b.getAttribute('aria-pressed') === 'true')
        .map((b) => b.textContent);
    expect(pressed()).toEqual(['Everything']);
    await userEvent.click(narrow.getByRole('button', { name: 'Works without a key' }));
    expect(cardNames()).toEqual(['gallery-clock']);
    expect(screen.getByRole('status').textContent).toBe('1 pane that work without a key');
    await userEvent.click(narrow.getByRole('button', { name: 'Uses a key I have' }));
    expect(cardNames()).toEqual(['gallery-sortable-table']);
    // Topics, chosen by hand (OQ-120), with how many panes of each the account can add.
    await userEvent.click(narrow.getByRole('button', { name: 'DevOps 1' }));
    expect(cardNames()).toEqual(['gallery-sortable-table']);
    expect(pressed()).toEqual(['DevOps1']);
    expect(screen.getByRole('status').textContent).toBe('1 pane in DevOps');

    // Search narrows what the left side chose; nothing left says so, with a way back.
    const field = screen.getByRole('searchbox', { name: 'Search the Gallery' });
    await userEvent.type(field, 'clock');
    expect(screen.getByText('Nothing in the Gallery matches that yet.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(cardNames()).toHaveLength(3);
    expect(pressed()).toEqual(['Everything']);
    await userEvent.type(field, 'sales');
    expect(cardNames()).toEqual(['gallery-paddle-revenue']);
  });

  it('TC-GL-010 six topics show, and "More topics…" shows the rest', async () => {
    // The first eight of the chosen topics, in their order.
    const tags = TOPICS.slice(0, 8).map((t) => t.tag);
    stubApi({
      'GET /api/v1/gallery': {
        status: 200,
        body: tags.map((tag, n) => ({
          ...CLOCK,
          slug: `clock-${tag}`,
          name: `Clock ${String(n)}`,
          tags: [tag],
        })),
      },
    });
    renderApp(<GalleryView initialTag="travel" />);
    const narrow = within(await screen.findByRole('navigation', { name: 'Narrow the Gallery' }));
    await screen.findByRole('heading', { name: 'Clock 7' });
    // The first six, and the one the link asked for.
    expect(narrow.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Everything',
      'Works without a key',
      'Uses a key I have',
      ...['Productivity1', 'DevOps1', 'Finance1', 'Games1', 'Science1', 'Home1', 'Travel1'],
      'More topics…',
    ]);
    await userEvent.click(narrow.getByRole('button', { name: 'More topics…' }));
    expect(narrow.getByRole('button', { name: 'Developer 1' })).toBeTruthy();
    expect(narrow.queryByRole('button', { name: 'More topics…' })).toBeNull();
  });

  it('TC-GL-020 shows 48 panes at a time; Show more adds the rest; a new search starts over', async () => {
    const many = Array.from({ length: 50 }, (_, n) => ({
      ...CLOCK,
      slug: `clock-${String(n)}`,
      name: `Clock ${String(n)}`,
    }));
    stubApi({ 'GET /api/v1/gallery': { status: 200, body: many } });
    renderApp(<GalleryView />);
    expect(await screen.findByRole('heading', { name: 'Clock 0' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('50 panes');
    expect(cardNames()).toHaveLength(48);
    expect(screen.getByText('48 of 50 shown')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(cardNames()).toHaveLength(50);
    expect(screen.queryByRole('button', { name: /^Show \d+ more$/u })).toBeNull();
    // A new search shows its first page again.
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the Gallery' }), 'clock');
    expect(cardNames()).toHaveLength(48);
    expect(screen.getByRole('button', { name: 'Show 2 more' })).toBeTruthy();
  });

  it('TC-GL-020 the canvas’s Add pane dialog pages the Gallery the same way', async () => {
    const many = Array.from({ length: 50 }, (_, n) => ({
      ...CLOCK,
      slug: `clock-${String(n)}`,
      name: `Clock ${String(n)}`,
    }));
    stubApi({
      'GET /api/v1/gallery': { status: 200, body: many },
      'GET /api/v1/panes': { status: 200, body: [] },
      'GET /api/v1/canvases': { status: 200, body: [canvasBody(C2, 'Home', 0)] },
    });
    renderApp(
      <AddPaneDialog
        open
        onOpenChange={vi.fn()}
        onAdd={vi.fn()}
        adding={false}
        canvasId={C2}
        beforeGalleryUse={vi.fn(() => Promise.resolve())}
        onGalleryUsed={vi.fn()}
      />,
    );
    // With no panes of their own, the dialog opens on the Gallery.
    const list = await screen.findByRole('list', { name: 'Gallery panes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(48);
    await userEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(50);
  });

  it('TC-GL-010 a ?tag link opens the Gallery filtered by that tag', async () => {
    routes();
    renderApp(<GalleryView initialTag="time" />);
    expect(await screen.findByRole('heading', { name: 'Clock' })).toBeTruthy();
    expect(cardNames()).toEqual(['gallery-clock']);
  });
});

describe('Use this pane (FR-13.3)', () => {
  it('TC-GL-011 a pane is set up on its own page: the first canvas, its settings, and the key that fits already chosen', async () => {
    const calls = routes({
      'GET /api/v1/gallery/sortable-table': { status: 200, body: TABLE },
      'GET /api/v1/secrets/services': { status: 200, body: { services: SERVICES } },
    });
    renderApp(<GalleryPaneView slug="sortable-table" />);
    const canvasSelect = await screen.findByLabelText('Put it on');
    await waitFor(() => {
      expect(chosenIn(canvasSelect)).toBe(C1);
    });
    // The user's GitHub key fits the slot, so it is chosen without asking.
    expect(chosenIn(await screen.findByLabelText('GITHUB_TOKEN (required)'))).toBe(S1);
    const repo = screen.getByLabelText('Repository (owner/repo)');
    await userEvent.clear(repo);
    await userEvent.type(repo, 'acme/web');
    await userEvent.click(screen.getByRole('button', { name: 'Use this pane' }));
    expect(await screen.findByText('Sortable table is on your canvas')).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Sortable table',
      canvasId: C1,
      props: { repo: 'acme/web' },
      slots: { GITHUB_TOKEN: S1 },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Open canvas' }));
    expect(nav.push).toHaveBeenCalledWith(`/c/${C1}`);
  });

  it('TC-GL-011 "Only My panes" adds it to no canvas; a refusal stays on the page', async () => {
    const calls = routes({
      'GET /api/v1/gallery/clock': { status: 200, body: CLOCK },
      'POST /api/v1/gallery/clock/use': (call) =>
        (call.body as { name: string }).name === 'Twice'
          ? {
              status: 409,
              body: problem(409, 'LIMIT_REACHED', 'You have reached the limit for this resource.'),
            }
          : { status: 201, body: { paneId: P1, instanceId: null } },
    });
    renderApp(<GalleryPaneView slug="clock" />);
    const canvas = await screen.findByLabelText('Put it on');
    await waitFor(() => {
      expect(chosenIn(canvas)).toBe(C1);
    });
    expect(screen.getByLabelText('Time zone')).toBeTruthy();
    await choose(canvas, '');
    expect(screen.queryByLabelText('Time zone')).toBeNull();
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Twice');
    await userEvent.click(screen.getByRole('button', { name: 'Use this pane' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You have reached the limit for this resource.',
    );
    await userEvent.clear(name);
    await userEvent.type(name, 'Desk clock');
    await userEvent.click(screen.getByRole('button', { name: 'Use this pane' }));
    expect(await screen.findByText('Clock is in My panes')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual({
      name: 'Desk clock',
      canvasId: null,
    });
  });

  it('TC-GL-012 one pane: its picture, the facts, how it works, and no code', async () => {
    routes({ 'GET /api/v1/gallery/sortable-table': { status: 200, body: TABLE } });
    renderApp(<GalleryPaneView slug="sortable-table" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Sortable table' })).toBeTruthy();
    expect(
      screen
        .getByRole('img', { name: 'Sortable table, as it looks with sample data' })
        .getAttribute('src'),
    ).toBe('/pane-pictures/sortable-table.webp');
    const fact = (label: string) =>
      screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
    // The services aren't loaded in this test: the pane's own words name the key.
    expect(fact('Needs')).toBe('GitHub token (you have one)');
    expect(fact('Calls')).toBe('api.github.com and nothing else');
    expect(fact('Updates')).toBe('Every minute');
    expect(fact('Size')).toBe('6 × 4 on the grid');
    expect(fact('Settings')).toBe('Repository (owner/repo)');
    expect(screen.getByRole('heading', { name: 'How it works' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Github' }).getAttribute('href')).toBe(
      '/gallery?tag=github',
    );
    expect(screen.getByRole('link', { name: 'Gallery' }).getAttribute('href')).toBe('/gallery');
    expect(screen.getByText(/On the Max plan you can also open its code/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the plans' }).getAttribute('href')).toBe(
      '/account/plan',
    );
    expect(await screen.findByRole('button', { name: 'Use this pane' })).toBeTruthy();
  });

  it('TC-GL-021 says what the pane depends on outside Dotpane, with its note', async () => {
    const NOTE = 'Several repositories at once needs a fine-grained token.';
    const PUBLIC = {
      ...CLOCK,
      slug: 'quakes',
      name: 'Quakes',
      refresh: 'Every 10 minutes',
      manifest: { ...CLOCK.manifest, name: 'Quakes', network: ['earthquake.usgs.gov'] },
    };
    stubApi({
      'GET /api/v1/gallery/sortable-table': { status: 200, body: { ...TABLE, note: NOTE } },
      'GET /api/v1/gallery/quakes': { status: 200, body: PUBLIC },
      'GET /api/v1/gallery/clock': { status: 200, body: CLOCK },
      'GET /api/v1/canvases': { status: 200, body: [canvasBody(C1, 'Ops', 0)] },
      'GET /api/v1/secrets': { status: 200, body: [secret] },
    });
    const how = async () =>
      (await screen.findByRole('region', { name: 'How it works' })).textContent;
    // A pane with a key: the user's own account there, with its plan, limits and terms. Said
    // once, beside how it works, before anything is added.
    const { unmount } = renderApp(<GalleryPaneView slug="sortable-table" />);
    const account = await how();
    expect(account).toContain('your own account with the service it calls');
    expect(account).toContain('plan, limits, charges and terms apply to you');
    expect(account).toContain(`Good to know: ${NOTE}`);
    expect(screen.getAllByText(/your own account with the service it calls/u)).toHaveLength(1);
    unmount();

    // A keyless pane: a free public service Dotpane doesn't run.
    const second = renderApp(<GalleryPaneView slug="quakes" />);
    const open = await how();
    expect(open).toContain('a free public service, with no key');
    expect(open).toContain('shows older data or stops working');
    expect(open).not.toContain('Good to know');
    second.unmount();

    // A pane that never calls out and has no note says nothing about a service.
    renderApp(<GalleryPaneView slug="clock" />);
    const none = await how();
    expect(none).not.toContain('service');
    expect(screen.getByText('Calls', { selector: 'dt' }).nextElementSibling?.textContent).toBe(
      'Nothing outside Dotpane',
    );
  });

  it('TC-GL-012 a slug that is not in the Gallery', async () => {
    stubApi({});
    renderApp(<GalleryPaneView slug="nope" />);
    expect(await screen.findByText("There's no such pane in the Gallery")).toBeTruthy();
  });
});

describe('Add pane → Gallery (FR-13.6)', () => {
  function dialog(calls = routes()) {
    const onGalleryUsed = vi.fn();
    const beforeGalleryUse = vi.fn(() => Promise.resolve());
    renderApp(
      <AddPaneDialog
        open
        onOpenChange={vi.fn()}
        onAdd={vi.fn()}
        adding={false}
        canvasId={C2}
        beforeGalleryUse={beforeGalleryUse}
        onGalleryUsed={onGalleryUsed}
      />,
    );
    return { calls, onGalleryUsed, beforeGalleryUse };
  }

  it('TC-GL-013 a Gallery pane is chosen, set up and added without leaving the dialog (OQ-116)', async () => {
    const { calls, onGalleryUsed, beforeGalleryUse } = dialog(
      routes({ 'GET /api/v1/panes': { status: 200, body: [] } }),
    );
    const list = await screen.findByRole('list', { name: 'Gallery panes' });
    // The right side opens with the chosen pane (OQ-120).
    const chosen = () => screen.getByRole('region', { name: 'Chosen pane' });
    expect(screen.queryByRole('region', { name: 'Chosen pane' })).toBeNull();
    await userEvent.type(screen.getByLabelText('Search your panes and the Gallery'), 'time');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await userEvent.click(within(list).getByRole('button', { name: 'Clock' }));
    let panel = chosen();
    expect(within(panel).getByText('Doesn’t use the internet')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'How it works' }).getAttribute('href')).toBe(
      '/gallery/clock',
    );
    await userEvent.click(within(panel).getByRole('button', { name: 'Add to canvas' }));
    await waitFor(() => {
      expect(onGalleryUsed).toHaveBeenCalled();
    });
    expect(beforeGalleryUse).toHaveBeenCalled();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Clock',
      canvasId: C2,
      props: {},
      slots: {},
    });

    // One with a key: its keys and settings are on the right, and the canvas isn't asked for.
    await userEvent.clear(screen.getByLabelText('Search your panes and the Gallery'));
    await userEvent.click(screen.getByRole('button', { name: 'Sortable table' }));
    panel = chosen();
    expect(within(panel).getByText('Updates every minute · calls api.github.com')).toBeTruthy();
    expect(within(panel).queryByLabelText('Add to canvas')).toBeNull();
    // The user's key for api.github.com is already chosen.
    expect(chosenIn(await within(panel).findByLabelText('GITHUB_TOKEN (required)'))).toBe(S1);
    await userEvent.click(within(panel).getByRole('button', { name: 'Add to canvas' }));
    await waitFor(() => {
      expect(onGalleryUsed).toHaveBeenCalledTimes(2);
    });
    expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual({
      name: 'Sortable table',
      canvasId: C2,
      props: {},
      slots: { GITHUB_TOKEN: S1 },
    });
  });

  it('TC-GL-027 the left side narrows the Gallery, and each pane says what it needs by service', async () => {
    dialog(
      routes({
        'GET /api/v1/panes': { status: 200, body: [] },
        'GET /api/v1/secrets/services': {
          status: 200,
          body: {
            services: [
              {
                name: 'GitHub',
                hosts: ['api.github.com'],
                slots: [{ name: 'GITHUB_TOKEN', label: 'GitHub key', varies: true }],
                panes: 15,
                slugs: ['sortable-table'],
              },
            ],
          },
        },
      }),
    );
    const names = () =>
      within(screen.getByRole('list', { name: 'Gallery panes' }))
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label'));
    await waitFor(() => {
      expect(names()).toEqual(['Sortable table', 'Paddle revenue', 'Clock']);
    });
    const list = screen.getByRole('list', { name: 'Gallery panes' });
    // The user has a key that goes to api.github.com, and none for Paddle.
    expect(await within(list).findByText('Uses your GitHub key')).toBeTruthy();
    // A service the catalogue doesn't have goes by the pane's own words.
    expect(within(list).getByText('Needs: Paddle key')).toBeTruthy();
    const look = within(screen.getByRole('navigation', { name: 'Where to look' }));
    // Each place to look says how many panes it holds (OQ-120).
    await userEvent.click(look.getByRole('button', { name: 'Works without a key 1' }));
    expect(names()).toEqual(['Clock']);
    await userEvent.click(look.getByRole('button', { name: 'Uses a key I have 1' }));
    expect(names()).toEqual(['Sortable table']);
    // A topic is one of the chosen tags of the Gallery's own.
    await userEvent.click(look.getByRole('button', { name: 'DevOps 1' }));
    expect(names()).toEqual(['Sortable table']);
    await userEvent.click(look.getByRole('button', { name: 'My panes 0' }));
    expect(screen.queryByRole('list', { name: 'Gallery panes' })).toBeNull();
    expect(screen.getByText(/You have no saved panes yet/)).toBeTruthy();
  });

  it('TC-GL-028 a new key is pasted where it is needed: saved for the slot’s hosts, in a header only, and chosen', async () => {
    const NEW = '01930000-0000-7000-8000-0000000000a9';
    const { calls } = dialog(
      routes({
        'GET /api/v1/panes': { status: 200, body: [] },
        'POST /api/v1/secrets': (call) => ({
          status: 201,
          body: { ...secret, id: NEW, name: (call.body as { name: string }).name },
        }),
        'POST /api/v1/gallery/paddle-revenue/use': {
          status: 201,
          body: { paneId: P1, instanceId: I1 },
        },
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Paddle revenue' }));
    const panel = screen.getByRole('region', { name: 'Chosen pane' });
    // "Paste a new key…", by its value.
    await choose(await within(panel).findByLabelText('PADDLE_KEY (required)'), '__new__');
    const field = within(panel).getByLabelText<HTMLInputElement>('New key for PADDLE_KEY');
    expect(field.type).toBe('password');
    expect(
      within(panel).getByText('Kept in Keys and only ever sent to api.paddle.com.'),
    ).toBeTruthy();
    await userEvent.type(field, 'pdl_test_value_0123456789');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save key' }));
    await waitFor(() => {
      expect(within(panel).queryByLabelText('New key for PADDLE_KEY')).toBeNull();
    });
    expect(calls.find((c) => c.url === '/api/v1/secrets' && c.method === 'POST')?.body).toEqual({
      name: 'PADDLE_KEY',
      value: 'pdl_test_value_0123456789',
      allowedHosts: ['api.paddle.com'],
      placement: 'header',
    });
    expect(document.body.textContent).not.toContain('pdl_test_value_0123456789');
    await userEvent.click(within(panel).getByRole('button', { name: 'Add to canvas' }));
    const used = () => calls.find((c) => c.url === '/api/v1/gallery/paddle-revenue/use');
    await waitFor(() => {
      expect(used()).toBeDefined();
    });
    expect(used()?.body).toMatchObject({ slots: { PADDLE_KEY: NEW } });
  });

  it('TC-GL-029 panes are cards with their picture, each place to look says how many it holds, and the right side opens with a chosen pane (OQ-120)', async () => {
    const own = {
      latestVersionNumber: 2,
      updatedAt: NOW,
      usedOnCanvases: 0,
      locked: false,
      listing: null,
    };
    dialog(
      routes({
        'GET /api/v1/panes': {
          status: 200,
          body: [
            { ...own, id: P1, name: 'Team clock', gallerySlug: 'clock', locked: true },
            { ...own, id: I1, name: 'Sales', gallerySlug: null },
            // Never saved as a version: not a pane that can be added, so not counted.
            { ...own, id: C1, name: 'Draft', gallerySlug: null, latestVersionNumber: null },
          ],
        },
      }),
    );
    const look = within(screen.getByRole('navigation', { name: 'Where to look' }));
    await waitFor(() => {
      expect(look.getAllByRole('button').map((b) => b.textContent)).toEqual([
        'My panes2',
        'Everything3',
        'Works without a key1',
        'Uses a key I have1',
        ...['Productivity1', 'DevOps1'],
      ]);
    });
    // The list's heading says the same number.
    expect(screen.getByRole('heading', { name: 'My panes' }).parentElement?.textContent).toBe(
      'My panes2 panes',
    );

    // One of the user's own: the Gallery's picture for a copy of a Gallery pane, a letter otherwise.
    const mine = within(screen.getByRole('list', { name: 'Panes' }));
    const copy = mine.getByRole('button', { name: /Team clock/ });
    expect(copy.querySelector('img')?.getAttribute('src')).toBe('/pane-pictures/clock.webp');
    const written = mine.getByRole('button', { name: /Sales/ });
    expect(written.querySelector('img')).toBeNull();
    expect(written.textContent).toContain('Yours · version 2');

    // A Gallery pane: its picture, its line, and what it needs.
    await userEvent.click(look.getByRole('button', { name: 'Everything 3' }));
    expect(screen.getByRole('heading', { name: 'The Gallery' }).parentElement?.textContent).toBe(
      'The Gallery3 panes',
    );
    const clock = within(screen.getByRole('list', { name: 'Gallery panes' })).getByRole('button', {
      name: 'Clock',
    });
    expect(clock.querySelector('img')?.getAttribute('src')).toBe('/pane-pictures/clock.webp');
    expect(within(clock).getByText('The current time.')).toBeTruthy();
    expect(within(clock).getByText('No key needed')).toBeTruthy();

    // Nothing is chosen, so there is no right side; choosing opens it, choosing again closes it.
    expect(screen.queryByRole('region', { name: 'Chosen pane' })).toBeNull();
    await userEvent.click(clock);
    expect(clock.getAttribute('aria-pressed')).toBe('true');
    const panel = screen.getByRole('region', { name: 'Chosen pane' });
    expect(within(panel).getByRole('heading', { name: 'Clock' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Add to canvas' })).toBeTruthy();
    await userEvent.click(clock);
    expect(clock.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Chosen pane' })).toBeNull();
  });
});

describe('a locked Gallery copy (FR-13.5)', () => {
  const locked = {
    id: P1,
    name: 'Clock',
    gallerySlug: 'clock',
    locked: true,
    listing: null,
    draft: null,
    draftUpdatedAt: null,
    versions: [{ number: 1, createdAt: NOW, sizeBytes: 900 }],
    usages: [{ canvasId: C1, canvasName: 'Ops' }],
    previewBindings: {},
  };

  it('TC-GL-014 My panes marks it, and its page says the code stays closed instead of an editor', async () => {
    stubApi({
      'GET /api/v1/panes': {
        status: 200,
        body: [
          {
            id: P1,
            name: 'Clock',
            latestVersionNumber: 1,
            updatedAt: NOW,
            usedOnCanvases: 1,
            gallerySlug: 'clock',
            locked: true,
            listing: null,
          },
        ],
      },
    });
    renderApp(<PanesView />);
    const row = (await screen.findByRole('link', { name: 'Clock' })).closest('li') as HTMLElement;
    expect(within(row).getByText('Gallery')).toBeTruthy();
  });

  it('TC-GL-014 the editor page shows where it runs, and it can be renamed and deleted', async () => {
    const calls = stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      [`GET /api/v1/panes/${P1}?frame=1`]: { status: 200, body: { ...locked, pictures: 'any' } },
      [`DELETE /api/v1/panes/${P1}`]: { status: 204 },
    });
    renderApp(<EditorView paneId={P1} />);
    expect(
      await screen.findByRole('heading', { name: "This pane's code stays closed" }),
    ).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByRole('link', { name: 'Ops' }).getAttribute('href')).toBe(`/c/${C1}`);
    expect(screen.getByRole('link', { name: 'See it in the Gallery' }).getAttribute('href')).toBe(
      '/gallery/clock',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete Clock?' })).getByRole('button', {
        name: 'Delete pane',
      }),
    );
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledWith('/panes');
    });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
    // The editor's code routes were never called.
    expect(calls.some((c) => /draft|versions/.test(c.url))).toBe(false);
  });
});

describe('Max panes (FR-13.7, OQ-88)', () => {
  const CLOCK_PLUS = { ...CLOCK, extendedBy: ['clock-max'] };
  const WORLD = {
    ...CLOCK,
    slug: 'clock-max',
    name: 'World clocks',
    summary: 'Several cities at once.',
    plan: 'max',
    extends: 'clock',
    available: false,
    manifest: { ...CLOCK.manifest, name: 'World clocks', size: { default: [6, 4] } },
  };

  it('TC-GL-019 a Max pane has a Max mark on its card', async () => {
    stubApi({ 'GET /api/v1/gallery': { status: 200, body: [CLOCK_PLUS, WORLD] } });
    renderApp(<GalleryView />);
    const card = await screen.findByRole('article', { name: /^World clocks/u });
    expect(within(card).getByText('Max')).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'World clocks' }).getAttribute('href')).toBe(
      '/gallery/clock-max',
    );
    const clock = screen.getByRole('article', { name: 'Clock' });
    expect(within(clock).queryByText('Max')).toBeNull();
    // "max" finds the Max panes.
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the Gallery' }), 'max');
    expect(cardNames()).toEqual(['gallery-clock-max']);
  });

  it('TC-GL-019 the pages of a Max pane and of the pane it extends link to each other', async () => {
    stubApi({
      'GET /api/v1/gallery/clock-max': { status: 200, body: WORLD },
      'GET /api/v1/gallery/clock': { status: 200, body: CLOCK_PLUS },
    });
    const { unmount } = renderApp(<GalleryPaneView slug="clock-max" />);
    expect(await screen.findByText(/An extended pane for the Max plan/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'in the Gallery for every plan' }).getAttribute('href'),
    ).toBe('/gallery/clock');
    expect(screen.getByRole('link', { name: 'Get Max to use it' }).getAttribute('href')).toBe(
      '/account/plan',
    );
    expect(screen.queryByRole('button', { name: 'Use this pane' })).toBeNull();
    unmount();

    renderApp(<GalleryPaneView slug="clock" />);
    expect(
      (await screen.findByRole('link', { name: 'See what Max adds' })).getAttribute('href'),
    ).toBe('/gallery/clock-max');
    expect(await screen.findByRole('button', { name: 'Use this pane' })).toBeTruthy();
  });

  it('TC-GL-019 Add pane shows a Max pane as on Max, with nothing to add', async () => {
    stubApi({
      'GET /api/v1/gallery': { status: 200, body: [CLOCK_PLUS, WORLD] },
      'GET /api/v1/panes': { status: 200, body: [] },
      'GET /api/v1/canvases': { status: 200, body: [canvasBody(C2, 'Home', 0)] },
    });
    renderApp(
      <AddPaneDialog
        open
        onOpenChange={vi.fn()}
        onAdd={vi.fn()}
        adding={false}
        canvasId={C2}
        beforeGalleryUse={vi.fn(() => Promise.resolve())}
        onGalleryUsed={vi.fn()}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'World clocks' }));
    const panel = screen.getByRole('region', { name: 'Chosen pane' });
    expect(within(panel).getByText('This is an extended pane, on the Max plan.')).toBeTruthy();
    expect(
      within(panel).getByRole('link', { name: 'See it in the Gallery' }).getAttribute('href'),
    ).toBe('/gallery/clock-max');
    expect(within(panel).queryByRole('button', { name: 'Add to canvas' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clock' }));
    expect(within(panel).getByRole('button', { name: 'Add to canvas' })).toBeTruthy();
  });

  it('TC-GL-030 a count is of panes the account can add; the Max ones a list shows are said after it (OQ-120)', async () => {
    stubApi({
      'GET /api/v1/gallery': { status: 200, body: [CLOCK_PLUS, WORLD] },
      'GET /api/v1/panes': { status: 200, body: [] },
      'GET /api/v1/canvases': { status: 200, body: [canvasBody(C2, 'Home', 0)] },
      'GET /api/v1/secrets': { status: 200, body: [] },
    });
    const { unmount } = renderApp(
      <AddPaneDialog
        open
        onOpenChange={vi.fn()}
        onAdd={vi.fn()}
        adding={false}
        canvasId={C2}
        beforeGalleryUse={vi.fn(() => Promise.resolve())}
        onGalleryUsed={vi.fn()}
      />,
    );
    // Two panes carry the topic and one is on Max: this account can add one.
    const look = within(screen.getByRole('navigation', { name: 'Where to look' }));
    await waitFor(() => {
      expect(look.getAllByRole('button').map((b) => b.textContent)).toEqual([
        'My panes0',
        'Everything1',
        'Works without a key1',
        'Uses a key I have0',
        'Productivity1',
      ]);
    });
    await userEvent.click(look.getByRole('button', { name: 'Productivity 1' }));
    // Both cards show, and the heading says which of them count.
    expect(
      within(screen.getByRole('list', { name: 'Gallery panes' })).getAllByRole('button'),
    ).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Productivity' }).parentElement?.textContent).toBe(
      'Productivity1 pane, and 1 more on Max',
    );
    unmount();

    // The Gallery page says the same.
    renderApp(<GalleryView initialTag="productivity" />);
    const narrow = within(await screen.findByRole('navigation', { name: 'Narrow the Gallery' }));
    expect(await narrow.findByRole('button', { name: 'Productivity 1' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(
      '1 pane in Productivity, and 1 more on Max',
    );
  });
});
