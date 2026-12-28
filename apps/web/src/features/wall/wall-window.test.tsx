// @vitest-environment happy-dom
// The wall window (OQ-147): today's wall alone, for the public site to show inside its landing
// page. What it shows, what it tells the page around it, and what it never does. The headers
// that let the site frame it are TC-HDR-013 and TC-HDR-014; the real browsers, TC-E2E-068.
import { screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { WallWindowView } from './WallWindowView.tsx';

const SITE = 'https://dotpane.com';

// No layout engine in happy-dom: a desktop-wide window, measured.
const width = { value: 1180 };
vi.mock('../../lib/dom-hooks.ts', () => ({
  NARROW_QUERY: '(max-width: 767.98px)',
  useElementWidth: () => width.value,
  useMediaQuery: () => false,
}));
// The frame is the sandbox's business (frame-host's own tests); here it shows what it was given
// and says when it runs.
const frames = { run: true };
vi.mock('../panes/PaneFrame.tsx', () => ({
  PaneFrame: (p: {
    title: string;
    network: readonly string[];
    pictures: string;
    links?: string;
    above?: string;
    interactive: boolean;
    onHost?: (host: { on: (event: string, listener: () => void) => () => void } | null) => void;
  }) => {
    const { onHost } = p;
    useEffect(() => {
      onHost?.({
        on: (event, listener) => {
          if (event === 'ready' && frames.run) listener();
          return () => undefined;
        },
      });
    }, [onHost]);
    return (
      <div
        data-testid="pane-frame"
        data-title={p.title}
        data-hosts={p.network.length}
        data-pictures={p.pictures}
        data-links={p.links}
        data-above={p.above}
        data-interactive={String(p.interactive)}
      />
    );
  },
}));

setupDom();

const A = '01930000-0000-7000-8000-0000000000a1';
const B = '01930000-0000-7000-8000-0000000000b2';
const C = '01930000-0000-7000-8000-0000000000c3';
const card = (id: string, name: string, w: number, h: number) => ({
  id,
  name,
  by: name,
  tagline: 'What it is, in a line.',
  link: 'https://www.example.com/',
  categories: ['saas'],
  w,
  h,
  onWall: true,
});
const counts = {
  saas: 3,
  'developer-tools': 0,
  ai: 0,
  design: 0,
  portfolios: 0,
  'open-source': 0,
  newsletters: 0,
  games: 0,
  services: 0,
  shops: 0,
  education: 0,
};
const today = (total: number, drawn = 3) => ({
  day: '2026-11-30',
  nextDrawAt: new Date(Date.now() + 7 * 60 * 60_000 + 30_000).toISOString(),
  rows: 4,
  placements: [
    { id: A, x: 0, y: 0, w: 4, h: 2 },
    { id: B, x: 4, y: 0, w: 4, h: 4 },
    { id: C, x: 8, y: 0, w: 2, h: 2 },
  ].slice(0, drawn),
  panes: [card(A, 'Pipekin', 4, 2), card(B, 'Sara Kaya', 4, 4), card(C, 'daykit', 2, 2)].slice(
    0,
    drawn,
  ),
  total,
  counts,
});
const code = { status: 200, body: { html: '<p>hi</p>', css: '', js: '' } };

function routes(wall: unknown) {
  return stubApi({
    'GET /api/v1/wall': { status: 200, body: wall },
    [`GET /api/v1/wall/panes/${A}/code`]: code,
    [`GET /api/v1/wall/panes/${B}/code`]: code,
    [`GET /api/v1/wall/panes/${C}/code`]: code,
  });
}

/** The page is inside another: what it posts to the page around it, and to which origin. */
function framed(): { message: unknown; to: string }[] {
  const posted: { message: unknown; to: string }[] = [];
  vi.spyOn(window, 'parent', 'get').mockReturnValue({
    postMessage: (message: unknown, to: string) => {
      posted.push({ message, to });
    },
  } as unknown as Window);
  return posted;
}

afterEach(() => {
  width.value = 1180;
  frames.run = true;
  vi.restoreAllMocks();
});

describe('the wall window (OQ-147, SEC-17, SEC-35)', () => {
  it('TC-WL-039 enough public panes: today’s wall, running with no way out, and every click leaves for the public canvas in the whole tab', async () => {
    const posted = framed();
    const calls = routes(today(20));
    renderApp(<WallWindowView siteOrigin={SITE} minPanes={20} />);
    expect(await screen.findByRole('heading', { name: 'The public canvas' })).toBeTruthy();
    expect(screen.getByText(/20 panes on the wall · a new order in 7 h/)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByTestId('pane-frame')).toHaveLength(3);
    });
    // SEC-35 as on the public canvas, and each frame asks for the site above the app. The panes
    // take no clicks themselves.
    for (const frame of screen.getAllByTestId('pane-frame'))
      expect([
        frame.dataset['hosts'],
        frame.dataset['pictures'],
        frame.dataset['links'],
        frame.dataset['above'],
        frame.dataset['interactive'],
      ]).toEqual(['0', 'declared', 'never', 'site', 'false']);
    // Every link opens the public canvas in the whole tab; there is no button and no form.
    const links = screen.getAllByRole('link');
    expect(links.map((a) => [a.getAttribute('href'), a.getAttribute('target')])).toEqual([
      ['/wall', '_top'],
      [`/wall?pane=${A}`, '_top'],
      [`/wall?pane=${B}`, '_top'],
      [`/wall?pane=${C}`, '_top'],
    ]);
    expect(screen.getByRole('link', { name: 'Open Sara Kaya on the public canvas' })).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(document.querySelector('form, input, textarea, select')).toBeNull();
    // It asks the api for the wall and the panes' code and nothing else: nothing of an account.
    expect(calls.map((c) => `${c.method} ${c.url}`).sort()).toEqual(
      [
        'GET /api/v1/wall',
        `GET /api/v1/wall/panes/${A}/code`,
        `GET /api/v1/wall/panes/${B}/code`,
        `GET /api/v1/wall/panes/${C}/code`,
      ].sort(),
    );
    // The page around it is told once a pane runs: to the site's origin and no other.
    await waitFor(() => {
      expect(posted.at(-1)?.message).toMatchObject({ type: 'dotpane:wall-window', show: true });
    });
    expect(new Set(posted.map((p) => p.to))).toEqual(new Set([SITE]));
    for (const { message } of posted)
      expect(Object.keys(message as object).sort()).toEqual(['height', 'show', 'type']);
  });

  it('TC-WL-039 a narrow window shows the phone’s first rows', async () => {
    width.value = 358;
    routes(today(20));
    renderApp(<WallWindowView siteOrigin={SITE} minPanes={20} />);
    // Three panes make three rows on a phone; the window shows two.
    await waitFor(() => {
      expect(screen.getAllByTestId('pane-frame')).toHaveLength(2);
    });
    expect(screen.getAllByTestId('pane-frame').map((f) => f.dataset['title'])).toEqual([
      'Pipekin',
      'Sara Kaya',
    ]);
  });

  it('TC-WL-040 too few public panes, or no wall today: nothing is shown, no pane is loaded, and the site is told to keep its demo', async () => {
    for (const wall of [today(19), today(40, 0)]) {
      const posted = framed();
      const calls = routes(wall);
      const { unmount } = renderApp(<WallWindowView siteOrigin={SITE} minPanes={20} />);
      await waitFor(() => {
        expect(posted.length).toBeGreaterThan(0);
      });
      expect(posted.map((p) => p.message)).toEqual([
        { type: 'dotpane:wall-window', show: false, height: 0 },
      ]);
      expect(screen.queryByRole('heading')).toBeNull();
      expect(screen.queryAllByTestId('pane-frame')).toEqual([]);
      // No pane's code is asked for, so none is counted as shown (FR-21.10).
      expect(calls.map((c) => c.url)).toEqual(['/api/v1/wall']);
      unmount();
      vi.restoreAllMocks();
    }
    // The owner can set the number (WALL_WINDOW_MIN_PANES): three is enough here.
    routes(today(3));
    renderApp(<WallWindowView siteOrigin={SITE} minPanes={3} />);
    expect(await screen.findByRole('heading', { name: 'The public canvas' })).toBeTruthy();
  });

  it('TC-WL-040 panes that never run are never shown; the api failing, the same; and opened by itself it tells nobody', async () => {
    // Its frames can't load (the pane host does not know the site): the site keeps its demo.
    frames.run = false;
    let posted = framed();
    routes(today(20));
    const first = renderApp(<WallWindowView siteOrigin={SITE} minPanes={20} />);
    await waitFor(() => {
      expect(screen.getAllByTestId('pane-frame')).toHaveLength(3);
    });
    expect(posted.length).toBeGreaterThan(0);
    expect(posted.map((p) => (p.message as { show: boolean }).show)).not.toContain(true);
    first.unmount();
    vi.restoreAllMocks();

    posted = framed();
    stubApi({ 'GET /api/v1/wall': { status: 500, body: { code: 'INTERNAL' } } });
    const second = renderApp(<WallWindowView siteOrigin={SITE} minPanes={20} />);
    await waitFor(() => {
      expect(posted.map((p) => p.message)).toEqual([
        { type: 'dotpane:wall-window', show: false, height: 0 },
      ]);
    });
    second.unmount();
    vi.restoreAllMocks();

    // Not inside another page: there is no page around it to tell.
    frames.run = true;
    const spy = vi.spyOn(window, 'postMessage');
    routes(today(20));
    renderApp(<WallWindowView siteOrigin={SITE} minPanes={20} />);
    await waitFor(() => {
      expect(screen.getAllByTestId('pane-frame')).toHaveLength(3);
    });
    expect(spy).not.toHaveBeenCalled();
  });
});
