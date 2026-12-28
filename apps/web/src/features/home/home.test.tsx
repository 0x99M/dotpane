// @vitest-environment happy-dom
// `/`: open the last-used canvas, else the first; with none, the first-canvas page (OQ-119).
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  canvasBody,
  ids,
  meBody,
  problem,
  renderApp,
  setupDom,
  stubApi,
} from '../../test/render.tsx';
import { SAMPLE_SLUGS } from './FirstCanvas.tsx';
import { HomeView, startCanvas } from './HomeView.tsx';

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => nav,
}));

setupDom();
beforeEach(() => {
  nav.push.mockReset();
  nav.replace.mockReset();
});

describe('startCanvas', () => {
  const list = [{ id: 'a' }, { id: 'b' }];
  it('prefers the last canvas while it exists, else the first, else none', () => {
    expect(startCanvas('b', list)).toBe('b');
    expect(startCanvas('gone', list)).toBe('a');
    expect(startCanvas(null, list)).toBe('a');
    expect(startCanvas(null, [])).toBeUndefined();
  });
});

describe('HomeView', () => {
  it('redirects to the last canvas', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody({ lastCanvasId: ids.canvasB }) },
      'GET /api/v1/canvases': {
        status: 200,
        body: [canvasBody(ids.canvasA, 'A', 0), canvasBody(ids.canvasB, 'B', 1)],
      },
    });
    renderApp(<HomeView />);
    await waitFor(() => {
      expect(nav.replace).toHaveBeenCalledWith(`/c/${ids.canvasB}`);
    });
  });

  it('TC-RT-057 `/?safe=1` opens the last canvas without its panes (LR-56)', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody({ lastCanvasId: ids.canvasB }) },
      'GET /api/v1/canvases': {
        status: 200,
        body: [canvasBody(ids.canvasA, 'A', 0), canvasBody(ids.canvasB, 'B', 1)],
      },
    });
    renderApp(<HomeView safe />);
    await waitFor(() => {
      expect(nav.replace).toHaveBeenCalledWith(`/c/${ids.canvasB}?safe=1`);
    });
  });

  it('TC-AU-036 after sign-in, goes back to the page that asked for it, once', async () => {
    localStorage.setItem('dp:return-to', JSON.stringify({ path: '/gallery/x', at: Date.now() }));
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody({ lastCanvasId: ids.canvasB }) },
      'GET /api/v1/canvases': { status: 200, body: [canvasBody(ids.canvasB, 'B', 0)] },
    });
    renderApp(<HomeView />);
    await waitFor(() => {
      expect(nav.replace).toHaveBeenCalledWith('/gallery/x');
    });
    expect(nav.replace).not.toHaveBeenCalledWith(`/c/${ids.canvasB}`);
    expect(localStorage.getItem('dp:return-to')).toBeNull();
  });

  it('TC-CV-009 with no canvases, the first one is made on the page, with a sample that follows the form (OQ-119)', async () => {
    const calls = stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      'GET /api/v1/canvases': { status: 200, body: [] },
      'POST /api/v1/canvases': { status: 201, body: canvasBody(ids.canvasC, 'Ops', 0) },
    });
    renderApp(<HomeView />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Create your first canvas' }),
    ).toBeTruthy();
    expect(nav.replace).not.toHaveBeenCalled();
    // No dialog: the form is the page.
    expect(screen.queryByRole('dialog')).toBeNull();

    // The sample starts as a dashboard with no name, and says it is a sample.
    const dashboard = screen.getByRole('img', { name: /^A sample dashboard/u });
    expect(
      [...dashboard.querySelectorAll('img')].map((picture) => picture.getAttribute('src')),
    ).toEqual(SAMPLE_SLUGS.map((slug) => `/pane-pictures/${slug}.webp`));
    expect(screen.getByText('Your canvas')).toBeTruthy();
    expect(
      screen.getByText('A sample dashboard. Yours starts empty: you add the panes.'),
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Dashboard' })).toHaveProperty('checked', true);

    // It carries the name as typed, and follows the kind.
    await userEvent.type(screen.getByLabelText('Name'), '  Ops  ');
    expect(screen.getByText('Ops')).toBeTruthy();
    expect(screen.queryByText('Your canvas')).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Board' }));
    expect(screen.getByRole('img', { name: /^A sample board/u })).toBeTruthy();
    expect(screen.queryByRole('img', { name: /^A sample dashboard/u })).toBeNull();
    expect(
      screen.getByText('A sample board. Yours starts empty: you place the panes where you like.'),
    ).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Create canvas' }));
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledWith(`/c/${ids.canvasC}`);
    });
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/v1/canvases')?.body).toEqual({
      name: 'Ops',
      kind: 'board',
    });
  });

  it('TC-CV-009 a blank name is not sent, and the api’s refusal shows at the name', async () => {
    const calls = stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      'GET /api/v1/canvases': { status: 200, body: [] },
      'POST /api/v1/canvases': {
        status: 409,
        body: problem(409, 'LIMIT_REACHED', 'You can have at most 20 canvases.'),
      },
    });
    renderApp(<HomeView />);
    const name = await screen.findByLabelText('Name');
    await userEvent.type(name, '   ');
    fireEvent.submit(screen.getByRole('button', { name: 'Create canvas' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.type(name, 'Home');
    await userEvent.click(screen.getByRole('button', { name: 'Create canvas' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'You can have at most 20 canvases.',
    );
    // A dashboard is the api's default, so the kind is not sent.
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'Home' });
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('TC-CV-009 the other ways in: the Gallery and writing a pane, on every plan (OQ-136)', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody({ plan: 'free' }) },
      'GET /api/v1/canvases': { status: 200, body: [] },
    });
    const free = renderApp(<HomeView />);
    expect(
      (await screen.findByRole('link', { name: /^Browse the Gallery/u })).getAttribute('href'),
    ).toBe('/gallery');
    // Free writes panes too.
    expect(screen.getByRole('link', { name: /^Write your own pane/u }).getAttribute('href')).toBe(
      '/panes',
    );
    free.unmount();

    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody({ plan: 'pro' }) },
      'GET /api/v1/canvases': { status: 200, body: [] },
    });
    renderApp(<HomeView />);
    expect(
      (await screen.findByRole('link', { name: /^Write your own pane/u })).getAttribute('href'),
    ).toBe('/panes');
    expect(screen.getByRole('link', { name: /^Browse the Gallery/u })).toBeTruthy();
  });

  it('TC-CV-009 the sample’s panes are Gallery panes with a picture, and the Gallery is as large as the page says', () => {
    // The repository's root, five folders up. (`import.meta.url` is the page's here, not the file's.)
    const root = join(import.meta.dirname, '../../../../..');
    for (const slug of SAMPLE_SLUGS) {
      expect(existsSync(join(root, 'packages/gallery/panes', slug, 'gallery.json')), slug).toBe(
        true,
      );
      expect(existsSync(join(root, 'apps/site/public/gallery', `${slug}.webp`)), slug).toBe(true);
    }
    // "More than 400 ready-made panes": each pane also has a Max version, which is not counted.
    const panes = readdirSync(join(root, 'packages/gallery/panes')).filter(
      (slug) => !slug.endsWith('-max'),
    );
    expect(panes.length).toBeGreaterThan(400);
  });

  it('load errors show a retry', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      'GET /api/v1/canvases': { status: 503, body: problem(503, 'INTERNAL') },
    });
    renderApp(<HomeView />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong on our side. Try again.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
