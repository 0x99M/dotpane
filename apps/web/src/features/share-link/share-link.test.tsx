// @vitest-environment happy-dom
// TC-SH-016 (FR-17.2, FR-17.3): the read-only link's transport and the Share dialog's link
// section. The api side is TC-SH-010…014.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ApiClient, type FetchLike } from '../../lib/api/client.ts';
import { problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { LinkSection } from './LinkSection.tsx';
import { createShareHostApi } from './share-host-api.ts';
import { TV_RETRY_MS } from '../tv/TvShell.tsx';
import { SharedCanvasView } from './SharedCanvasView.tsx';

// No layout engine in happy-dom: a desktop-wide board, measured.
vi.mock('../../lib/dom-hooks.ts', () => ({
  NARROW_QUERY: '(max-width: 767.98px)',
  useElementWidth: () => 1200,
  useMediaQuery: () => false,
}));

setupDom();

const TOKEN = `${'a'.repeat(32)}${'B'.repeat(22)}`;
const ID = '01930000-0000-7000-8000-00000000000a';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('the link’s transport (FR-17.3)', () => {
  it('TC-SH-016 posts dash.fetch to the link’s proxy route; storage stays in memory, per pane', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fetch: FetchLike = (url, init) => {
      calls.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
      return Promise.resolve(
        json(200, {
          status: 200,
          statusText: 'OK',
          headers: [],
          body: 'hi',
          bodyEncoding: 'text',
          fromCache: true,
          durationMs: 1,
        }),
      );
    };
    const host = createShareHostApi(new ApiClient({ fetch }), TOKEN);
    const request = {
      method: 'GET' as const,
      url: 'https://api.example.org/x',
      headers: [] as [string, string][],
      body: null,
      bodyEncoding: 'text' as const,
      cache: 0,
    };
    expect(
      (await host.proxy({ context: { type: 'instance', instanceId: ID }, request })).body,
    ).toBe('hi');
    expect(calls).toEqual([
      { url: `/api/v1/shares/${TOKEN}/proxy`, body: { instanceId: ID, request } },
    ]);
    await expect(
      host.proxy({ context: { type: 'preview', paneId: ID }, request }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Storage never reaches the network, is a copy, and is kept per placement.
    await host.storage.set(ID, 'k', { n: 1 });
    const read = await host.storage.get(ID, 'k');
    expect(read).toEqual({ n: 1 });
    (read as { n: number }).n = 2;
    expect(await host.storage.get(ID, 'k')).toEqual({ n: 1 });
    expect(await host.storage.get('other', 'k')).toBeUndefined();
    expect(await host.storage.keys(ID)).toEqual(['k']);
    await host.storage.remove(ID, 'k');
    expect(await host.storage.keys(ID)).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});

const CANVAS = '01930000-0000-7000-8000-0000000000c1';
const URL_ = `https://app.dotpane.com/v/${TOKEN}`;
const AT = '2026-11-19T10:00:00.000Z';
const route = `/api/v1/canvases/${CANVAS}/share`;

describe('the Share dialog’s link section (FR-17.1)', () => {
  it('TC-SH-017 on Free it points at the plans; with no link, Make a link makes one', async () => {
    stubApi({ [`GET ${route}`]: { status: 200, body: { share: null, available: false } } });
    const free = renderApp(<LinkSection canvasId={CANVAS} />);
    expect(await screen.findByText(/Pro and up can share a live, read-only link/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make a link' })).toBeNull();
    free.unmount();

    const calls = stubApi({
      [`GET ${route}`]: { status: 200, body: { share: null, available: true } },
      [`POST ${route}`]: {
        status: 201,
        body: { share: { url: URL_, blur: true, createdAt: AT }, available: true },
      },
    });
    renderApp(<LinkSection canvasId={CANVAS} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Make a link' }));
    expect(await screen.findByRole('textbox', { name: 'Read-only link' })).toHaveProperty(
      'value',
      URL_,
    );
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ blur: true });
    expect(screen.getByRole('switch', { name: /Blur private values on the link/ })).toHaveProperty(
      'checked',
      true,
    );
  });

  it('TC-SH-017 blurring, a new link (after asking) and turning it off', async () => {
    const calls = stubApi({
      [`GET ${route}`]: {
        status: 200,
        body: { share: { url: URL_, blur: true, createdAt: AT }, available: true },
      },
      [`PATCH ${route}`]: {
        status: 200,
        body: { share: { url: URL_, blur: false, createdAt: AT }, available: true },
      },
      [`POST ${route}`]: {
        status: 201,
        body: { share: { url: `${URL_}x`, blur: false, createdAt: AT }, available: true },
      },
      [`DELETE ${route}`]: { status: 204 },
    });
    renderApp(<LinkSection canvasId={CANVAS} />);
    await userEvent.click(await screen.findByRole('switch', { name: /Blur private values/ }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ blur: false });
    });
    await userEvent.click(screen.getByRole('button', { name: 'New link' }));
    expect(screen.getByText('The old link stops working.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Make a new link' }));
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Read-only link' })).toHaveProperty(
        'value',
        `${URL_}x`,
      );
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ blur: false });
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText('The link is off. It no longer opens.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make a link' })).toBeTruthy();
  });
});

describe('the read-only page (FR-17.2, FR-17.4)', () => {
  it('TC-SH-018 a link that doesn’t work says so; a Marketplace pane shows a card, not its code', async () => {
    stubApi({ [`GET /api/v1/shares/${TOKEN}`]: { status: 404, body: problem(404, 'NOT_FOUND') } });
    const gone = renderApp(<SharedCanvasView token={TOKEN} />);
    // One answer for every bad link, with a way on.
    expect(await screen.findByRole('heading', { name: 'This link doesn’t work' })).toBeTruthy();
    expect(screen.getByText(/Ask them for a new one\.$/u)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to dotpane.com' })).toHaveProperty(
      'href',
      'https://dotpane.com/',
    );
    gone.unmount();

    const calls = stubApi({
      [`GET /api/v1/shares/${TOKEN}`]: {
        status: 200,
        body: {
          name: 'Team metrics',
          kind: 'dashboard',
          columns: 12,
          cellHeight: 64,
          sections: [],
          blur: true,
          instances: [
            { id: ID, paneName: 'Bought', versionNumber: 1, x: 0, y: 0, w: 4, h: 2, shown: false },
          ],
        },
      },
    });
    renderApp(<SharedCanvasView token={TOKEN} />);
    expect(await screen.findByRole('heading', { name: 'Team metrics' })).toBeTruthy();
    expect(screen.getByText('Read-only')).toBeTruthy();
    expect(await screen.findByText('This pane isn’t shown on shared links.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Make your own' })).toHaveProperty(
      'href',
      'https://dotpane.com/',
    );
    expect(screen.getByRole('link', { name: 'TV mode' }).getAttribute('href')).toBe(
      `/v/${TOKEN}?tv=1`,
    );
    // Nothing to edit, and the hidden pane's code is never asked for: the page reads the canvas
    // and how its panes' extended views open (FR-23.5), and nothing else.
    expect(screen.queryByRole('button', { name: /Edit|Add pane|Settings/ })).toBeNull();
    await waitFor(() => {
      expect(calls.map((c) => c.url)).toEqual([
        `/api/v1/shares/${TOKEN}`,
        `/api/v1/shares/${TOKEN}/view`,
      ]);
    });
  });
});

describe('a link in TV mode (FR-18.1)', () => {
  it('TC-TV-005 shows the canvas alone, with a way back to the link', async () => {
    stubApi({
      [`GET /api/v1/shares/${TOKEN}`]: {
        status: 200,
        body: {
          name: 'Office screen',
          kind: 'dashboard',
          columns: 12,
          cellHeight: 64,
          sections: [],
          blur: false,
          instances: [
            { id: ID, paneName: 'Bought', versionNumber: 1, x: 0, y: 0, w: 4, h: 2, shown: false },
          ],
        },
      },
    });
    renderApp(<SharedCanvasView token={TOKEN} tv />);
    expect(await screen.findByRole('main', { name: 'Office screen' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Exit TV mode' }).getAttribute('href')).toBe(
      `/v/${TOKEN}`,
    );
    expect(screen.queryByText('Read-only')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Make your own' })).toBeNull();
  });

  it('TC-TV-006 a link’s TV that can’t load says so inside the TV, and tries again by itself (LR-79)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let down = true;
      stubApi({
        [`GET /api/v1/shares/${TOKEN}`]: () =>
          down
            ? { status: 503, body: problem(503, 'SERVICE_BUSY') }
            : {
                status: 200,
                body: {
                  name: 'Office screen',
                  kind: 'dashboard',
                  columns: 12,
                  cellHeight: 64,
                  sections: [],
                  blur: false,
                  instances: [],
                },
              },
      });
      renderApp(<SharedCanvasView token={TOKEN} tv />);
      await vi.advanceTimersByTimeAsync(10_000); // the query's own two retries
      expect(await screen.findByText('This canvas couldn’t be loaded.')).toBeTruthy();
      // Inside the TV: its controls (and its timers) are still there.
      expect(screen.getByRole('link', { name: 'Exit TV mode' })).toBeTruthy();
      down = false;
      await vi.advanceTimersByTimeAsync(TV_RETRY_MS);
      expect(await screen.findByRole('main', { name: 'Office screen' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
