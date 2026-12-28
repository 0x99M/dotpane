// @vitest-environment happy-dom
// TC-LY-022 (OQ-141): on a computer a dashboard has no top bar. Its name and actions are drawn in
// the side menu's slot, under the names they had in the bar. A board, a phone and a page with no
// side menu keep the bar.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CanvasSlot } from '../../components/shell/canvas-slot.tsx';
import { renderApp, setupDom } from '../../test/render.tsx';
import { CanvasHeader, type CanvasHeaderProps } from './CanvasHeader.tsx';

setupDom();

beforeEach(() => {
  window.localStorage.clear();
});

const props = (over: Partial<CanvasHeaderProps> = {}): CanvasHeaderProps => ({
  title: <button type="button">Day (rename)</button>,
  name: 'Day',
  dock: true,
  mode: 'view',
  onMode: vi.fn(),
  narrow: false,
  status: 'Saved',
  canShare: true,
  onShare: vi.fn(),
  tvHref: '/tv/c1',
  onAdd: vi.fn(),
  onSettings: vi.fn(),
  ...over,
});

/** The side menu's slot beside the page, as the app's shell lays them out. */
const page = (p: CanvasHeaderProps) =>
  renderApp(
    <>
      <nav aria-label="Main">
        <CanvasSlot />
      </nav>
      <main>
        <CanvasHeader {...p} />
      </main>
    </>,
  );

describe('TC-LY-022 a dashboard’s name and actions are in the side menu (OQ-141)', () => {
  it('draws no bar: the page keeps its heading, and the side menu has the name, Edit, Share and TV mode', async () => {
    const p = props();
    page(p);
    const main = within(screen.getByRole('main'));
    expect(screen.queryByRole('banner')).toBeNull();
    expect(main.getByRole('heading', { level: 1, name: 'Day' })).toBeTruthy();
    expect(main.queryByRole('button')).toBeNull();

    const side = within(
      within(screen.getByRole('navigation')).getByRole('region', { name: 'This canvas' }),
    );
    expect(side.getByRole('button', { name: 'Day (rename)' })).toBeTruthy();
    expect(side.getByRole('link', { name: 'TV mode' }).getAttribute('href')).toBe('/tv/c1');
    // Editing's own actions are not there while viewing.
    expect(side.queryByRole('button', { name: 'Add pane' })).toBeNull();
    expect(side.queryByRole('group', { name: 'Mode' })).toBeNull();
    await userEvent.click(side.getByRole('button', { name: 'Share' }));
    expect(p.onShare).toHaveBeenCalledTimes(1);
    await userEvent.click(side.getByRole('button', { name: 'Edit' }));
    expect(p.onMode).toHaveBeenCalledWith('edit');
  });

  it('while editing: the View / Edit switch, Add pane, Canvas settings and what was saved', async () => {
    const p = props({ mode: 'edit', canShare: false });
    page(p);
    const side = within(screen.getByRole('region', { name: 'This canvas' }));
    const modes = within(side.getByRole('group', { name: 'Mode' }));
    expect(modes.getByRole('button', { name: 'Edit' }).getAttribute('aria-pressed')).toBe('true');
    expect(side.getByText('Saved')).toBeTruthy();
    // Nothing to share on an empty canvas.
    expect(side.getByRole<HTMLButtonElement>('button', { name: 'Share' }).disabled).toBe(true);
    await userEvent.click(side.getByRole('button', { name: 'Add pane' }));
    await userEvent.click(side.getByRole('button', { name: 'Canvas settings' }));
    await userEvent.click(modes.getByRole('button', { name: 'View' }));
    expect([p.onAdd, p.onSettings].map((f) => vi.mocked(f).mock.calls.length)).toEqual([1, 1]);
    expect(p.onMode).toHaveBeenCalledWith('view');
  });

  it('with the side menu collapsed: the same actions as icons with their names, and no room for the name', async () => {
    window.localStorage.setItem('dp.sidebar', 'collapsed');
    const p = props({ mode: 'edit' });
    page(p);
    const side = within(screen.getByRole('region', { name: 'This canvas' }));
    expect(side.queryByRole('button', { name: 'Day (rename)' })).toBeNull();
    for (const name of ['View', 'Edit', 'Add pane', 'Canvas settings', 'Share'])
      expect(side.getByRole('button', { name }), name).toBeTruthy();
    expect(side.getByRole('link', { name: 'TV mode' })).toBeTruthy();
    await userEvent.click(side.getByRole('button', { name: 'View' }));
    expect(p.onMode).toHaveBeenCalledWith('view');
  });

  it('keeps the bar on a board, on a phone, and where there is no side menu', () => {
    const bar = (rendered: { unmount: () => void }) => {
      expect(screen.getByRole('banner')).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'This canvas' })).toBeNull();
      rendered.unmount();
    };
    bar(page(props({ dock: false })));
    bar(page(props({ narrow: true })));
    bar(renderApp(<CanvasHeader {...props()} />));
  });
});
