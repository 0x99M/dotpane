// @vitest-environment happy-dom
// The public canvas in the web app (FR-21): the page anyone opens, a pane opened, the owner's
// page, and the picture's layout. The api side is TC-WL-010…024; the real browsers, TC-E2E-067.
import { ManifestSchema } from '@dotpane/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { choose, optionsOf, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { layoutWallPicture, linkHost, phoneRows, untilText } from './wall-picture.ts';
import { createWallHostApi } from './wall-host.ts';
import { WallMineView } from './WallMineView.tsx';
import { WallView } from './WallView.tsx';

// No layout engine in happy-dom: a desktop-wide page, measured (a test may make it a phone's).
const measured = vi.hoisted(() => ({ width: 1380 }));
vi.mock('../../lib/dom-hooks.ts', () => ({
  NARROW_QUERY: '(max-width: 767.98px)',
  useElementWidth: () => measured.width,
  useMediaQuery: () => false,
}));
// The frame is the sandbox's business (frame-host's own tests); here it shows what it was given.
vi.mock('../panes/PaneFrame.tsx', () => ({
  PaneFrame: (p: {
    title: string;
    code: { html: string };
    network: readonly string[];
    pictures: string;
    links?: string;
    interactive: boolean;
    props: Record<string, unknown>;
  }) => (
    <div
      data-testid="pane-frame"
      data-title={p.title}
      data-hosts={p.network.length}
      data-pictures={p.pictures}
      data-links={p.links}
      data-interactive={String(p.interactive)}
      data-files={Object.keys(p.code).sort().join(' ')}
      data-props={JSON.stringify(p.props)}
    >
      {p.code.html}
    </div>
  ),
}));

setupDom();

/** The value, which the test needs to be there. */
function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected a value');
  return value;
}

const A = '01930000-0000-7000-8000-0000000000a1';
const B = '01930000-0000-7000-8000-0000000000b2';
const C = '01930000-0000-7000-8000-0000000000c3';
const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: 'Pipekin',
  by: 'Pipekin',
  tagline: 'A CRM for teams of one to five.',
  link: 'https://www.pipekin.example/pricing',
  categories: ['saas'],
  w: 4,
  h: 2,
  onWall: true,
  ...over,
});
const sara = card(B, {
  name: 'Sara Kaya',
  by: 'Sara Kaya',
  categories: ['portfolios', 'design'],
  w: 4,
  h: 4,
});
const quiet = card(C, {
  name: 'daykit',
  by: 'Lina P.',
  categories: ['open-source'],
  w: 2,
  h: 2,
  onWall: false,
});
const counts = {
  saas: 1,
  'developer-tools': 0,
  ai: 0,
  design: 1,
  portfolios: 1,
  'open-source': 1,
  newsletters: 0,
  games: 0,
  services: 0,
  shops: 0,
  education: 0,
};
const today = {
  day: '2026-11-29',
  nextDrawAt: new Date(Date.now() + (9 * 60 + 12) * 60_000 + 30_000).toISOString(),
  rows: 4,
  placements: [
    { id: A, x: 0, y: 0, w: 4, h: 2 },
    { id: B, x: 4, y: 0, w: 4, h: 4 },
  ],
  panes: [card(A), sara],
  total: 3,
  counts,
};
const NO_COUNTS = {
  today: { shown: 0, opened: 0, clicks: 0 },
  week: { shown: 0, opened: 0, clicks: 0 },
};
const page = (panes: unknown[]) => ({ panes, total: panes.length, page: 1, pages: 1 });
const code = (text: string) => ({ status: 200, body: { html: `<p>${text}</p>`, css: '', js: '' } });

function wallRoutes(extra: Record<string, { status: number; body?: unknown }> = {}) {
  return stubApi({
    'GET /api/v1/wall': { status: 200, body: today },
    'GET /api/v1/wall/panes': { status: 200, body: page([quiet, card(A), sara]) },
    'GET /api/v1/wall/panes?category=portfolios': { status: 200, body: page([sara]) },
    'GET /api/v1/wall/panes?q=day': { status: 200, body: page([quiet]) },
    [`GET /api/v1/wall/panes/${A}/code`]: code('pipekin code'),
    [`GET /api/v1/wall/panes/${B}/code`]: code('sara code'),
    [`GET /api/v1/wall/panes/${C}/code`]: code('daykit code'),
    ...extra,
  });
}

describe('the page anyone opens (FR-21.5, FR-21.6, FR-21.8)', () => {
  it('TC-WL-031 signed out: today’s wall, every pane running with no way out, and the list under it', async () => {
    // No layout here, so nothing would ever come "on screen": everything is, at once.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        readonly #seen: (entries: { isIntersecting: boolean; target: Element }[]) => void;
        constructor(seen: (entries: { isIntersecting: boolean; target: Element }[]) => void) {
          this.#seen = seen;
        }
        observe(target: Element) {
          this.#seen([{ isIntersecting: true, target }]);
        }
        unobserve() {
          return undefined;
        }
        disconnect() {
          return undefined;
        }
      },
    );
    const calls = wallRoutes();
    renderApp(<WallView signedIn={false} />);
    expect(await screen.findByRole('heading', { name: 'The public canvas' })).toBeTruthy();
    expect(await screen.findByText(/3 panes on the wall · a new order in 9 h 12 min/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add your pane' }).getAttribute('href')).toBe(
      '/wall/mine',
    );
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();

    const wall = screen.getByRole('region', { name: 'Today’s wall' });
    // OQ-160: every public pane is on the wall, in the day's order.
    await waitFor(() => {
      expect(within(wall).getAllByTestId('pane-frame')).toHaveLength(3);
    });
    // SEC-35: no hosts, pictures from nowhere else, and links refused.
    for (const frame of within(wall).getAllByTestId('pane-frame'))
      expect([frame.dataset['hosts'], frame.dataset['pictures'], frame.dataset['links']]).toEqual([
        '0',
        'declared',
        'never',
      ]);
    // The order laid out as wide as the page (1380 px: twelve columns), each at its own size:
    // the 2 × 2 first, then the 4 × 2 two cells right (232 px), the 4 × 4 six cells right (696 px).
    expect(wall.querySelector<HTMLElement>('[data-wall-cols]')?.dataset['wallCols']).toBe('12');
    const places = [...wall.querySelectorAll<HTMLElement>('.absolute')].map((el) => [
      el.style.left,
      el.style.top,
    ]);
    expect(places).toEqual(
      expect.arrayContaining([
        ['0px', '0px'],
        ['232px', '0px'],
        ['696px', '0px'],
      ]),
    );
    // Fewer than 20 panes: the free places invite one, the first as a link to the owner's page.
    expect(within(wall).getByRole('link', { name: 'Your pane here' }).getAttribute('href')).toBe(
      '/wall/mine',
    );

    // Only the categories that have panes, with their counts.
    const chips = within(screen.getByRole('group', { name: 'Categories' })).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual([
      'All3',
      'SaaS1',
      'Design1',
      'Portfolios1',
      'Open source1',
    ]);

    // The list: every public pane, the ones on the wall marked.
    const list = await screen.findByRole('heading', { name: /All public panes · 3/ });
    const cards = within(must(list.closest('section')))
      .getAllByRole('listitem')
      .filter((li) => li.querySelector('h3'));
    expect(cards.map((li) => li.querySelector('h3')?.textContent)).toEqual([
      'daykit',
      'Pipekin',
      'Sara Kaya',
    ]);
    expect(cards.map((li) => li.textContent.includes('In the first rows today'))).toEqual([
      false,
      true,
      true,
    ]);
    expect(cards[0]?.textContent).toContain('2 × 2');
    // A card's small picture of the pane takes no clicks: the card opens it.
    await waitFor(() => {
      expect(within(must(cards[0])).getByTestId('pane-frame').dataset['interactive']).toBe('false');
    });
    // Signed out, nothing of an account is asked for.
    expect(calls.some((c) => c.url.includes('/wall/mine'))).toBe(false);
  });

  it('TC-WL-042 the wall fits the screen, and only what is near the screen runs (OQ-160)', async () => {
    // A phone: 358 px holds three columns.
    measured.width = 358;
    type Seen = (entries: { isIntersecting: boolean; target: Element }[]) => void;
    const observers: { seen: Seen; margin: string; targets: Element[]; off: boolean }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        readonly #me: { seen: Seen; margin: string; targets: Element[]; off: boolean };
        constructor(seen: Seen, options?: { rootMargin?: string }) {
          this.#me = { seen, margin: options?.rootMargin ?? '', targets: [], off: false };
          observers.push(this.#me);
        }
        observe(target: Element) {
          this.#me.targets.push(target);
        }
        unobserve() {
          return undefined;
        }
        disconnect() {
          this.#me.off = true;
        }
      },
    );
    /** Tells every live observer with that margin that its elements are (or aren't) in reach. */
    const reach = (margin: string, isIntersecting: boolean) => {
      act(() => {
        for (const o of observers.filter((x) => x.margin === margin && !x.off))
          o.seen(o.targets.map((target) => ({ isIntersecting, target })));
      });
    };
    try {
      const calls = wallRoutes();
      renderApp(<WallView signedIn={false} />);
      const wall = await screen.findByRole('region', { name: 'Today’s wall' });
      await waitFor(() => {
        expect(wall.querySelector<HTMLElement>('[data-wall-cols]')?.dataset['wallCols']).toBe('3');
      });
      // The 4 × 4 pane is drawn at the wall's width, its shape kept: 452 px in 336.
      const sara = must(wall.querySelector<HTMLElement>(`[data-wall-pane="${B}"]`));
      expect(sara.style.width).toBe('336px');
      // Nothing runs before it comes near the screen.
      expect(within(wall).queryAllByTestId('pane-frame')).toHaveLength(0);
      reach('400px', true);
      await waitFor(() => {
        expect(within(wall).getAllByTestId('pane-frame')).toHaveLength(3);
      });
      // Far from the screen again: a pane stops, except today's first rows (the picture's).
      reach('1200px', false);
      await waitFor(() => {
        expect(
          within(wall)
            .getAllByTestId('pane-frame')
            .map((f) => f.dataset['title']),
        ).toEqual(['Pipekin', 'Sara Kaya']);
      });
      // Near again, it runs again; its code was read once (FR-21.10 counts it shown once).
      reach('400px', true);
      await waitFor(() => {
        expect(within(wall).getAllByTestId('pane-frame')).toHaveLength(3);
      });
      expect(calls.filter((c) => c.url === `/api/v1/wall/panes/${C}/code`)).toHaveLength(1);
    } finally {
      measured.width = 1380;
      vi.unstubAllGlobals();
    }
  });

  it('TC-WL-046 a young wall: one invitation, then Gallery panes up to a dozen, marked and kept apart (OQ-161)', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        readonly #seen: (entries: { isIntersecting: boolean; target: Element }[]) => void;
        constructor(seen: (entries: { isIntersecting: boolean; target: Element }[]) => void) {
          this.#seen = seen;
        }
        observe(target: Element) {
          this.#seen([{ isIntersecting: true, target }]);
        }
        unobserve() {
          return undefined;
        }
        disconnect() {
          return undefined;
        }
      },
    );
    try {
      const gallery = {
        day: '2026-11-29',
        panes: [
          { slug: 'tally', name: 'Tally', summary: 'Counts.', w: 2, h: 2, props: { step: 1 } },
          { slug: 'quote', name: 'Quote', summary: 'A quote.', w: 4, h: 2, props: {} },
          { slug: 'sky', name: 'Night sky', summary: 'Stars.', w: 4, h: 4, props: {} },
        ],
      };
      const calls = wallRoutes({
        'GET /api/v1/wall/gallery': { status: 200, body: gallery },
        'GET /api/v1/wall/gallery/tally/code': code('tally code'),
        'GET /api/v1/wall/gallery/quote/code': code('quote code'),
        'GET /api/v1/wall/gallery/sky/code': code('sky code'),
      });
      renderApp(<WallView signedIn={false} />);
      const wall = await screen.findByRole('region', { name: 'Today’s wall' });
      // Twelve columns: the three public panes, then one invitation in the first free place
      // (10, 0), then the Gallery's in the day's order where they fit, the 4 × 4 below the four
      // rows (fewer than a dozen panes, so the wall grows for it).
      await waitFor(() => {
        expect(within(wall).getAllByTestId('pane-frame')).toHaveLength(6);
      });
      expect(within(wall).getAllByRole('link', { name: 'Your pane here' })).toHaveLength(1);
      const place = (el: Element | null) => {
        const box = must(el?.closest<HTMLElement>('.absolute'));
        return [box.style.left, box.style.top];
      };
      expect(place(within(wall).getByRole('link', { name: 'Your pane here' }))).toEqual([
        '1160px',
        '0px',
      ]);
      expect(place(wall.querySelector('[data-wall-gallery="tally"]'))).toEqual(['0px', '232px']);
      expect(place(wall.querySelector('[data-wall-gallery="quote"]'))).toEqual(['232px', '232px']);
      expect(place(wall.querySelector('[data-wall-gallery="sky"]'))).toEqual(['0px', '464px']);
      expect(wall.querySelector<HTMLElement>('[data-wall-cols]')?.style.height).toBe('916px');
      // The places still free invite too, as a drawing: one link only.
      expect(wall.querySelectorAll('[aria-hidden="true"].rounded-pane').length).toBeGreaterThan(0);
      // They run as public panes do (SEC-35), with their Gallery settings.
      const tally = must(
        within(wall)
          .getAllByTestId('pane-frame')
          .find((f) => f.dataset['title'] === 'Tally'),
      );
      expect([tally.dataset['hosts'], tally.dataset['links'], tally.dataset['props']]).toEqual([
        '0',
        'never',
        '{"step":1}',
      ]);
      // Marked as the Gallery's, with a way to its page; not public panes, so no "Open".
      expect(
        within(wall)
          .getByRole('link', { name: 'Tally, from the Gallery: see it in the Gallery' })
          .getAttribute('href'),
      ).toBe('/gallery/tally');
      expect(within(wall).queryByRole('button', { name: 'Open Tally' })).toBeNull();
      expect(screen.getByText(/3 panes on the wall/)).toBeTruthy();
      // A category fades them, as it does every pane not in it.
      await userEvent.click(screen.getByRole('button', { name: /^SaaS/ }));
      await waitFor(() => {
        expect(
          must(wall.querySelector('[data-wall-gallery="tally"]')).closest<HTMLElement>(
            '[data-faded]',
          )?.dataset['faded'],
        ).toBe('true');
      });
      // Their code comes from the gallery route, never the public panes' (nothing is counted).
      expect(calls.some((c) => c.url.includes('/wall/panes/tally'))).toBe(false);
      expect(calls.filter((c) => c.url === '/api/v1/wall/gallery/tally/code')).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('TC-WL-032 a category fades the other panes and moves nothing; the list and the search ask the api', async () => {
    const calls = wallRoutes();
    renderApp(<WallView signedIn={false} />);
    const wall = await screen.findByRole('region', { name: 'Today’s wall' });
    const faded = () =>
      [...wall.querySelectorAll<HTMLElement>('[data-faded]')].map((el) => el.dataset['faded']);
    const places = () =>
      [...wall.querySelectorAll<HTMLElement>('.absolute')].map((el) => el.style.left);
    await waitFor(() => {
      expect(faded()).toEqual(['false', 'false', 'false']);
    });
    const before = places();
    await userEvent.click(screen.getByRole('button', { name: /Portfolios/ }));
    expect(faded()).toEqual(['true', 'true', 'false']);
    expect(places()).toEqual(before);
    expect(await screen.findByRole('heading', { name: /Portfolios · 1/ })).toBeTruthy();
    expect(calls.some((c) => c.url === '/api/v1/wall/panes?category=portfolios')).toBe(true);
    // The same chip again shows everything.
    await userEvent.click(screen.getByRole('button', { name: /Portfolios/ }));
    expect(faded()).toEqual(['false', 'false', 'false']);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the public panes' }), 'day');
    await waitFor(() => {
      expect(calls.some((c) => c.url === '/api/v1/wall/panes?q=day')).toBe(true);
    });
  });

  it('TC-WL-033 a pane opened: its one link, with no opener, and a report', async () => {
    const calls = wallRoutes({
      [`POST /api/v1/wall/panes/${A}/report`]: { status: 204 },
      [`POST /api/v1/wall/panes/${A}/hit`]: { status: 204 },
    });
    renderApp(<WallView signedIn={false} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Open Pipekin' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pipekin' });
    expect(dialog.textContent).toContain('by Pipekin');
    expect(dialog.textContent).toContain('A CRM for teams of one to five.');
    expect(dialog.textContent).toContain('In the first rows today.');
    const link = within(dialog).getByRole('link', { name: /Visit pipekin\.example/ });
    expect([
      link.getAttribute('href'),
      link.getAttribute('target'),
      link.getAttribute('rel'),
    ]).toEqual([
      'https://www.pipekin.example/pricing',
      '_blank',
      'noopener noreferrer nofollow ugc',
    ]);
    expect(dialog.textContent).toContain('Dotpane has not checked that site.');
    // FR-21.10: the opening is counted once, and a followed link when it is followed.
    const hits = () =>
      calls.filter((c) => c.url.endsWith('/hit')).map((c) => (c.body as { kind: string }).kind);
    await waitFor(() => {
      expect(hits()).toEqual(['open']);
    });
    link.addEventListener('click', (event) => {
      event.preventDefault(); // happy-dom can't open tabs
    });
    await userEvent.click(link);
    await waitFor(() => {
      expect(hits()).toEqual(['open', 'click']);
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Report this pane' }));
    const send = within(dialog).getByRole('button', { name: 'Send report' });
    expect(send).toHaveProperty('disabled', true);
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'What is wrong with this pane?' }),
      'It asks for card numbers.',
    );
    await userEvent.click(send);
    await waitFor(() => {
      expect(calls.find((c) => c.url.endsWith('/report'))?.body).toEqual({
        reason: 'It asks for card numbers.',
      });
    });
    expect(await screen.findByText('Reported. Thank you.')).toBeTruthy();
  });

  it('TC-WL-034 signed in with a pane: "Your pane"; an empty canvas invites the first one', async () => {
    wallRoutes({
      'GET /api/v1/wall/mine': {
        status: 200,
        body: {
          plan: 'pro',
          size: { w: 4, h: 2 },
          drawnToday: 2,
          entry: {
            id: A,
            paneId: null,
            paneName: null,
            details: {
              name: 'Pipekin',
              by: 'Pipekin',
              tagline: '',
              link: 'https://pipekin.example',
              categories: ['saas'],
            },
            state: 'public',
            isPublic: true,
            onWallToday: true,
            note: null,
            sentAt: null,
            publicSince: '2026-11-28T10:00:00.000Z',
            stats: NO_COUNTS,
          },
        },
      },
    });
    const first = renderApp(<WallView signedIn />);
    expect(await screen.findByRole('link', { name: 'Your pane' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    first.unmount();

    stubApi({
      'GET /api/v1/wall': {
        status: 200,
        body: {
          ...today,
          rows: 0,
          placements: [],
          panes: [],
          total: 0,
          counts: Object.fromEntries(Object.keys(counts).map((k) => [k, 0])),
        },
      },
      'GET /api/v1/wall/panes': { status: 200, body: page([]) },
    });
    renderApp(<WallView signedIn={false} />);
    expect(
      await screen.findByRole('heading', { name: 'Nothing is on the wall yet.' }),
    ).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Categories' })).toBeNull();
    // The wall, waiting (OQ-156): no count of nothing, no picture to save, and how a pane gets on.
    expect(screen.getByText(/No panes yet · a new order in 9 h 12 min/)).toBeTruthy();
    expect(screen.queryByText(/panes on the wall/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Save a picture/ })).toBeNull();
    const steps = screen.getByRole('list', { name: 'How a pane gets onto the wall' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('2 × 2 cells on Free, up to 6 × 4 on Ultra.')).toBeTruthy();
    expect(
      screen.getAllByRole('link', { name: 'Add your pane' }).map((a) => a.getAttribute('href')),
    ).toEqual(['/wall/mine', '/wall/mine']);
  });
});

describe('your public pane (FR-21.1 to FR-21.4)', () => {
  const PANE = '01930000-0000-7000-8000-0000000000d4';
  const CALLING = '01930000-0000-7000-8000-0000000000e5';
  const paneRow = (id: string, name: string) => ({
    id,
    name,
    latestVersionNumber: 1,
    updatedAt: '2026-11-28T10:00:00.000Z',
    usedOnCanvases: 0,
    gallerySlug: null,
    locked: false,
    listing: null,
  });
  const version = (network: string[]) => ({
    number: 1,
    html: '<p>mine</p>',
    css: '',
    js: '',
    manifest: ManifestSchema.parse({ name: 'P', size: { default: [4, 2] }, network }),
    createdAt: '2026-11-28T10:00:00.000Z',
  });
  const mine = (entry: unknown) => ({ plan: 'pro', size: { w: 4, h: 2 }, drawnToday: 2, entry });
  const entry = (over: Record<string, unknown> = {}) => ({
    id: A,
    paneId: PANE,
    paneName: 'Promo',
    details: {
      name: 'Pipekin',
      by: 'Pipekin',
      tagline: '',
      link: 'https://pipekin.example',
      categories: ['saas'],
    },
    state: 'draft',
    isPublic: false,
    onWallToday: false,
    note: null,
    sentAt: null,
    publicSince: null,
    stats: NO_COUNTS,
    ...over,
  });

  it('TC-WL-041 the page says what is on the wall today and leads to it (FR-21.14)', async () => {
    stubApi({
      'GET /api/v1/wall/mine': { status: 200, body: mine(null) },
      'GET /api/v1/panes': { status: 200, body: [] },
      'GET /api/v1/wall': { status: 200, body: today },
    });
    const first = renderApp(<WallMineView />);
    const card = await screen.findByRole('region', { name: 'Today’s wall' });
    expect(card.textContent).toContain('3 panes on the wall · a new order in 9 h 12 min');
    expect(
      within(card).getByRole('link', { name: 'See today’s wall →' }).getAttribute('href'),
    ).toBe('/wall');
    first.unmount();

    // A day with no wall says so; a wall that can't be read shows no card at all.
    stubApi({
      'GET /api/v1/wall/mine': { status: 200, body: mine(null) },
      'GET /api/v1/panes': { status: 200, body: [] },
      'GET /api/v1/wall': { status: 200, body: { ...today, placements: [], panes: [], total: 0 } },
    });
    const second = renderApp(<WallMineView />);
    expect((await screen.findByRole('region', { name: 'Today’s wall' })).textContent).toContain(
      'Nothing is on the wall yet.',
    );
    second.unmount();
    stubApi({
      'GET /api/v1/wall/mine': { status: 200, body: mine(null) },
      'GET /api/v1/panes': { status: 200, body: [] },
    });
    renderApp(<WallMineView />);
    await screen.findByRole('combobox', { name: 'The pane to show' });
    expect(screen.queryByRole('region', { name: 'Today’s wall' })).toBeNull();
  });

  it('TC-WL-036 choose a pane, say what it is, send it: saved, then sent, then waiting', async () => {
    const calls = stubApi({
      'GET /api/v1/wall/mine': { status: 200, body: mine(null) },
      'GET /api/v1/panes': {
        status: 200,
        body: [
          paneRow(PANE, 'Promo'),
          { ...paneRow(CALLING, 'Gallery copy'), gallerySlug: 'clock' },
        ],
      },
      [`GET /api/v1/panes/${PANE}/versions/1`]: { status: 200, body: version([]) },
      'PUT /api/v1/wall/mine': { status: 200, body: mine(entry()) },
      'POST /api/v1/wall/mine/send': {
        status: 200,
        body: mine(entry({ state: 'pending', sentAt: '2026-11-29T10:00:00.000Z' })),
      },
    });
    renderApp(<WallMineView />);
    const select = await screen.findByRole('combobox', { name: 'The pane to show' });
    // FR-21.15: the owner is told when a pane stops being shown.
    expect(
      screen.getByText(
        'Your pane is shown while you keep using Dotpane. After 90 days away it waits until you sign in again.',
      ),
    ).toBeTruthy();
    // Only the user's own panes can be chosen: a Gallery copy is Dotpane's code.
    await waitFor(async () => {
      expect(await optionsOf(select)).toEqual(['Choose a pane', 'Promo']);
    });
    const send = screen.getByRole('button', { name: 'Send for review' });
    expect(send).toHaveProperty('disabled', true);
    // The size is the plan's, the others shown beside it.
    const sizes = within(screen.getByRole('list', { name: 'Sizes by plan' })).getAllByRole(
      'listitem',
    );
    expect(sizes.map((li) => li.textContent)).toEqual([
      'Free · 2 × 2Smaller',
      'Pro · 4 × 2Your plan',
      'Max · 4 × 4On Max',
      'Ultra · 6 × 4On Ultra',
    ]);

    await choose(select, PANE);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Promo');
    const preview = await screen.findByTestId('pane-frame');
    expect(preview.textContent).toBe('<p>mine</p>');
    // SEC-09: the frame is given the three files and nothing else of the saved version.
    expect(preview.dataset['files']).toBe('css html js');
    await userEvent.type(screen.getByRole('textbox', { name: 'By' }), 'Pipekin');
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Where a click goes' }),
      'https://pipekin.example',
    );
    expect(send).toHaveProperty('disabled', true);
    // Up to three categories: a fourth can't be chosen.
    for (const name of ['SaaS', 'AI', 'Design'])
      await userEvent.click(screen.getByRole('button', { name }));
    expect(screen.getByText('3 of 3 chosen')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Games' })).toHaveProperty('disabled', true);
    await userEvent.click(screen.getByRole('button', { name: 'Design' }));
    await userEvent.click(send);
    expect(await screen.findByRole('heading', { name: 'Waiting for review' })).toBeTruthy();
    expect(calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url}`)).toEqual([
      'PUT /api/v1/wall/mine',
      'POST /api/v1/wall/mine/send',
    ]);
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      paneId: PANE,
      name: 'Promo',
      by: 'Pipekin',
      tagline: '',
      link: 'https://pipekin.example',
      categories: ['saas', 'ai'],
    });
    expect(screen.getByRole('button', { name: 'Take it back' })).toBeTruthy();
  });

  it('TC-WL-037 where it stands: sent back with the note, in the first rows today, and a pane that calls out', async () => {
    stubApi({
      'GET /api/v1/wall/mine': {
        status: 200,
        body: mine(entry({ state: 'rejected', isPublic: true, note: 'Remove the giveaway line.' })),
      },
      'GET /api/v1/panes': { status: 200, body: [paneRow(PANE, 'Promo')] },
      [`GET /api/v1/panes/${PANE}/versions/1`]: { status: 200, body: version(['api.example.org']) },
    });
    const first = renderApp(<WallMineView />);
    const standing = await screen.findByRole('region', { name: 'Where your pane stands' });
    expect(standing.textContent).toContain('Sent back');
    expect(standing.textContent).toContain('Dotpane’s note: Remove the giveaway line.');
    expect(standing.textContent).toContain('Your earlier version stays public until then.');
    expect(
      within(standing)
        .getByRole('link', { name: /See it on the wall/ })
        .getAttribute('href'),
    ).toBe(`/wall?pane=${A}`);
    // The chosen pane names a host: it can't be sent.
    expect(await screen.findByText(/This pane names a host or a key in its manifest/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send the change for review' })).toHaveProperty(
      'disabled',
      true,
    );
    first.unmount();

    stubApi({
      'GET /api/v1/wall/mine': {
        status: 200,
        body: mine(
          entry({
            state: 'public',
            isPublic: true,
            onWallToday: true,
            stats: {
              today: { shown: 40, opened: 3, clicks: 1 },
              week: { shown: 1204, opened: 87, clicks: 31 },
            },
          }),
        ),
      },
      'GET /api/v1/panes': { status: 200, body: [paneRow(PANE, 'Promo')] },
      [`GET /api/v1/panes/${PANE}/versions/1`]: { status: 200, body: version([]) },
    });
    renderApp(<WallMineView />);
    const today = await screen.findByRole('region', { name: 'Where your pane stands' });
    expect(today.textContent).toContain('In the first rows today');
    expect(within(today).getByRole('link', { name: /See it on the wall/ })).toBeTruthy();
    // FR-21.10: the last seven days, with today's on hover.
    const counts = within(today).getByLabelText('The last seven days');
    expect(counts.textContent).toBe('1,204Shown · 7 days87Opened · 7 days31Clicks · 7 days');
    expect(counts.getAttribute('title')).toBe('Today: shown 40, opened 3, 1 clicks');
  });
});

describe('pure parts', () => {
  it('TC-WL-030 the page’s transport: no calls out, no alerts, storage in this tab only', async () => {
    const host = createWallHostApi();
    await expect(
      host.proxy({
        context: { type: 'instance', instanceId: A },
        request: {
          method: 'GET',
          url: 'https://api.example.org/x',
          headers: [],
          body: null,
          bodyEncoding: 'text',
          cache: 0,
        },
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'A pane on the public canvas can’t call out.',
    });
    expect(Object.hasOwn(host, 'alert')).toBe(false);
    await host.storage.set(A, 'score', 7);
    expect(await host.storage.get(A, 'score')).toBe(7);
    expect(await host.storage.get(B, 'score')).toBeUndefined();
  });

  it('TC-WL-038 the picture: every pane at its place, one in focus, or one alone', () => {
    const placements = today.placements;
    const whole = layoutWallPicture(placements, 'wall', 'wall', undefined);
    expect([whole.width, whole.height]).toEqual([1380 + 80, 452 + 80 + 64]);
    expect(whole.panes.map((p) => [p.id, p.x, p.y, p.width, p.height, p.blurred, p.ring])).toEqual([
      [A, 40, 40, 452, 220, false, false],
      [B, 504, 40, 452, 452, false, false],
    ]);
    const focus = layoutWallPicture(placements, 'focus', 'wall', B);
    expect(focus.panes.map((p) => [p.blurred, p.ring])).toEqual([
      [true, false],
      [false, true],
    ]);
    const alone = layoutWallPicture(placements, 'alone', 'wall', B);
    expect(alone.panes.map((p) => [p.id, p.x, p.y, p.width, p.height])).toEqual([
      [B, 40, 40, 904, 904],
    ]);
    expect([alone.width, alone.height]).toEqual([904 + 80, 904 + 80 + 64]);
    // A fixed shape fits the wall to its width and keeps every pane inside.
    for (const shape of ['square', 'tall'] as const) {
      const fixed = layoutWallPicture(placements, 'wall', shape, undefined);
      expect(fixed.width).toBe(1080);
      for (const p of fixed.panes)
        expect(
          p.x >= 0 &&
            p.y >= 0 &&
            p.x + p.width <= fixed.width &&
            p.y + p.height <= fixed.height - 64,
          shape,
        ).toBe(true);
    }
    expect(layoutWallPicture(placements, 'alone', 'wall', undefined).panes).toEqual([]);
  });

  it('TC-WL-038 a phone’s rows, the time to the next draw, and a link’s host', () => {
    const rows = phoneRows([{ w: 6 }, { w: 2 }, { w: 2 }, { w: 2 }, { w: 4 }, { w: 2 }]);
    expect(rows.map((r) => r.map((p) => p.w))).toEqual([[6], [2, 2], [2], [4], [2]]);
    const from = new Date('2026-11-29T14:48:00Z');
    expect(untilText(new Date('2026-11-30T00:00:00Z'), from)).toBe('9 h 12 min');
    expect(untilText(new Date('2026-11-29T15:00:00Z'), from)).toBe('12 min');
    expect(untilText(new Date('2026-11-29T16:48:00Z'), from)).toBe('2 h');
    expect(untilText(new Date('2026-11-29T14:48:20Z'), from)).toBe('less than a minute');
    expect(untilText(new Date('2026-11-29T10:00:00Z'), from)).toBe('less than a minute');
    expect(linkHost('https://www.pipekin.example/pricing?x=1')).toBe('pipekin.example');
    expect(linkHost('not a link')).toBe('');
  });
});
