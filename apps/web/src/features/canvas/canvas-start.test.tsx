// @vitest-environment happy-dom
// TC-CV-012 (OQ-149): the empty dashboard. Three ways to put a first pane on it, and four
// Gallery panes that are added in one click. CanvasView's own tests hold that it is what an
// empty canvas shows, and that it asks the api for nothing until the user acts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { CanvasStart, STARTERS } from './CanvasStart.tsx';

setupDom();

const CANVAS = '01930000-0000-7000-8000-0000000000c1';
const USED = {
  paneId: '01930000-0000-7000-8000-0000000000f1',
  instanceId: '01930000-0000-7000-8000-0000000000a1',
};

function start() {
  const order: string[] = [];
  const onBrowse = vi.fn();
  const before = vi.fn(() => {
    order.push('layout saved');
    return Promise.resolve();
  });
  const onAdded = vi.fn(() => {
    order.push('canvas read again');
    return Promise.resolve();
  });
  renderApp(
    <CanvasStart
      canvasId={CANVAS}
      canvasName="Office"
      onBrowse={onBrowse}
      before={before}
      onAdded={onAdded}
    />,
  );
  return { onBrowse, before, onAdded, order };
}

describe('the empty canvas (OQ-149)', () => {
  it('TC-CV-012 the four starters are Gallery panes by those names that need no key, no host and no setting', () => {
    expect(STARTERS.map((s) => s.name)).toEqual([
      'Clock',
      'Month calendar',
      'Markdown note',
      'Focus timer',
    ]);
    for (const { slug, name } of STARTERS) {
      // The repository's own Gallery files (the tests run from its root).
      const manifest = JSON.parse(
        readFileSync(join(process.cwd(), 'packages/gallery/panes', slug, 'manifest.json'), 'utf8'),
      ) as {
        name: string;
        secrets?: Record<string, unknown>;
        network?: string[];
        props?: Record<string, { default?: unknown; required?: boolean }>;
      };
      expect(manifest.name, slug).toBe(name);
      expect(Object.keys(manifest.secrets ?? {}), slug).toEqual([]);
      expect(manifest.network ?? [], slug).toEqual([]);
      // Added with no settings: every one of them has a default.
      for (const [key, prop] of Object.entries(manifest.props ?? {})) {
        expect(prop.default, `${slug}.${key}`).not.toBeUndefined();
        expect(prop.required === true, `${slug}.${key}`).toBe(false);
      }
    }
  });

  it('TC-CV-012 says the canvas is empty by its name and offers three ways, without asking the api for anything', async () => {
    const calls = stubApi({});
    const { onBrowse } = start();
    expect(screen.getByRole('heading', { level: 2, name: 'Start your canvas' })).toBeTruthy();
    expect(
      screen.getByText('Office is empty. Add a pane and it takes a place on this grid.'),
    ).toBeTruthy();
    const ways = screen.getByRole('list', { name: 'Ways to add a pane' });
    expect(
      within(ways)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Add from the Gallery', 'Write your own', 'Use one of My panes']);
    await userEvent.click(within(ways).getByRole('button', { name: 'Browse the Gallery' }));
    await userEvent.click(within(ways).getByRole('button', { name: 'Choose from My panes' }));
    expect(onBrowse.mock.calls).toEqual([['all'], ['mine']]);
    expect(within(ways).getByRole('link', { name: 'Write a pane' }).getAttribute('href')).toBe(
      '/panes',
    );
    // The starters with their pictures, by name; nothing was asked of the api to show them.
    const starters = screen.getByRole('region', { name: 'Good ones to start with' });
    expect(
      within(starters)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Add Clock', 'Add Month calendar', 'Add Markdown note', 'Add Focus timer']);
    expect([...starters.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(
      STARTERS.map((s) => `/pane-pictures/${s.slug}.webp`),
    );
    expect(calls).toEqual([]);
  });

  it('TC-CV-012 "Add" puts that Gallery pane on this canvas in one call, after the layout is saved', async () => {
    const calls = stubApi({ 'POST /api/v1/gallery/focus-timer/use': { status: 201, body: USED } });
    const { order, onAdded } = start();
    await userEvent.click(screen.getByRole('button', { name: 'Add Focus timer' }));
    await waitFor(() => {
      expect(onAdded).toHaveBeenCalledTimes(1);
    });
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      [
        'POST',
        '/api/v1/gallery/focus-timer/use',
        { name: 'Focus timer', canvasId: CANVAS, props: {}, slots: {} },
      ],
    ]);
    expect(order).toEqual(['layout saved', 'canvas read again']);
  });

  it('TC-CV-012 a pane that can’t be added says why, and the others can still be tried', async () => {
    stubApi({
      'POST /api/v1/gallery/clock/use': {
        status: 409,
        body: problem(409, 'LIMIT_EXCEEDED', 'Your plan allows 12 panes on a canvas.'),
      },
    });
    const { onAdded } = start();
    await userEvent.click(screen.getByRole('button', { name: 'Add Clock' }));
    expect(await screen.findByText('Couldn’t add Clock')).toBeTruthy();
    expect(onAdded).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add Month calendar' })).toHaveProperty(
        'disabled',
        false,
      );
    });
  });
});
