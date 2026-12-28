// @vitest-environment happy-dom
// TC-LY-019: BoardView (FR-03.8–FR-03.10) with a stand-in card: what runs at each zoom, the
// pane list, keyboard, the remembered view, dragging and sections; and LayoutSaver carrying
// sections with the layout.
import { BOARD, type Section } from '@dotpane/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setupDom } from '../../../test/render.tsx';
import type { GridItem } from '../grid.ts';
import { LayoutSaver } from '../layout-saver.ts';
import type { Instance } from '../PaneCard.tsx';
import { BoardView, type BoardViewProps, type CentreCell } from './BoardView.tsx';

setupDom();

const SIZE = { width: 1000, height: 600 };

/** Reports SIZE as soon as an element is observed (happy-dom has no layout). */
class FixedResizeObserver {
  readonly #callback: ResizeObserverCallback;
  observed = 0;
  constructor(callback: ResizeObserverCallback) {
    this.#callback = callback;
  }
  observe() {
    this.observed += 1;
    this.#callback([{ contentRect: SIZE } as unknown as ResizeObserverEntry], this);
  }
  disconnect() {
    this.observed = 0;
  }
  unobserve() {
    this.observed -= 1;
  }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FixedResizeObserver);
  window.localStorage.clear();
  if (!('setPointerCapture' in HTMLElement.prototype))
    Object.assign(HTMLElement.prototype, { setPointerCapture: () => undefined });
});

const id = (n: number) => `01930000-0000-7000-8000-${String(n).padStart(12, '0')}`;

function pane(n: number, name: string, x: number, y: number, w = 4, h = 3): Instance {
  return {
    id: id(n),
    paneId: id(900),
    paneName: name,
    versionNumber: 1,
    x,
    y,
    w,
    h,
    props: {},
    bindings: {},
  };
}

function setup(
  instances: Instance[],
  options: Partial<BoardViewProps> & { view?: { z: number; x: number; y: number } } = {},
) {
  if (options.view !== undefined)
    window.localStorage.setItem(`dotpane.board.${id(1)}`, JSON.stringify(options.view));
  const onCommit = vi.fn<(items: GridItem[], sections?: Section[]) => void>();
  const centreRef = createRef<CentreCell | null>() as { current: CentreCell | null };
  // What the top bar's "+ Section" calls (OQ-116).
  const sectionRef = { current: null as (() => void) | null };
  const items: GridItem[] = instances.map((i) => ({ i: i.id, x: i.x, y: i.y, w: i.w, h: i.h }));
  const props: BoardViewProps = {
    canvasId: id(1),
    cellHeight: 64,
    items,
    instances,
    sections: [],
    editing: false,
    compact: false,
    boundsOf: () => ({ min: [2, 2], max: [8, 8] }),
    renderCard: (instance) => (
      <article data-card={instance.paneName}>
        <span className="dp-drag-handle" data-testid={`grip-${instance.paneName}`} />
        {instance.paneName}
      </article>
    ),
    onCommit,
    centreRef,
    sectionRef,
    ...options,
  };
  const result = render(<BoardView {...props} />);
  return {
    ...result,
    onCommit,
    centreRef,
    sectionRef,
    rerender: (next: Partial<BoardViewProps>) => {
      result.rerender(<BoardView {...props} {...next} />);
    },
  };
}

const board = () => screen.getByRole('region', { name: 'Board' });
const zoom = () => Number(board().dataset['zoom']);
const live = () =>
  [...document.querySelectorAll('[data-card]')].map((e) => e.getAttribute('data-card'));

describe('TC-LY-019 BoardView', () => {
  it('opens on everything (Fit all), with each pane running; one dock holds the zoom, and the map stays closed until asked for', async () => {
    setup([pane(10, 'Revenue', -6, -2), pane(11, 'Deploys', 8, 4)]);
    expect(zoom()).toBeLessThan(1);
    expect(zoom()).toBeGreaterThanOrEqual(BOARD.lightZoom);
    expect(live()).toEqual(['Revenue', 'Deploys']);
    // The map opens from the dock, and gives way to the panes list (one at a time).
    expect(screen.queryByRole('button', { name: /Map of the board/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Map' }));
    expect(screen.getByRole('button', { name: /Map of the board/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Panes' }));
    expect(screen.queryByRole('button', { name: /Map of the board/ })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Panes on this board' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Map' }));
    expect(screen.queryByRole('navigation', { name: 'Panes on this board' })).toBeNull();
    // The zoom level is a menu of sizes and Fit all.
    await userEvent.click(screen.getByRole('button', { name: /^Zoom \d+%: choose another$/ }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      '50%',
      '75%',
      '100%',
      '150%',
      'Fit all',
    ]);
    await userEvent.click(screen.getByRole('menuitem', { name: '100%' }));
    expect(zoom()).toBe(1);
  });

  it('on a phone a board starts at its first pane, large enough to read, with a dock of zoom only (OQ-116)', () => {
    // A view from before, zoomed out to light cards, doesn't count on a phone.
    const view = setup([pane(11, 'Second', 30, 9), pane(10, 'First', -6, -2)], {
      compact: true,
      view: { z: 0.2, x: 5, y: 5 },
    });
    expect(zoom()).toBe(0.6);
    expect(live()).toContain('First');
    expect(screen.queryByRole('button', { name: 'Panes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Map' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fit all' })).toBeTruthy();
    view.unmount();

    // One the user chose with running panes is kept.
    setup([pane(10, 'First', 0, 0)], { compact: true, view: { z: 0.8, x: 0, y: 0 } });
    expect(zoom()).toBe(0.8);
  });

  it('FR-03.9: zoomed out past 45% every pane is a light card with no frame; zooming in runs them again', async () => {
    setup([pane(10, 'Revenue', 0, 0), pane(11, 'Deploys', 5, 0)], { view: { z: 1, x: 0, y: 0 } });
    expect(live()).toEqual(['Revenue', 'Deploys']);
    for (let i = 0; i < 4; i += 1)
      await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(zoom()).toBeLessThan(BOARD.lightZoom);
    expect(live()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Revenue: go to it' })).toBeTruthy();
    expect(screen.getByText(/Zoomed out: panes rest/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Fit all' }));
    expect(live()).toEqual(['Revenue', 'Deploys']);
  });

  it('FR-03.9: a pane more than a screen away is unloaded; the pane list goes to it and runs it', async () => {
    setup([pane(10, 'Near', 0, 0), pane(11, 'Far', 400, 0)], { view: { z: 1, x: 0, y: 0 } });
    expect(live()).toEqual(['Near']);
    await userEvent.click(screen.getByRole('button', { name: 'Panes' }));
    const list = screen.getByRole('navigation', { name: 'Panes on this board' });
    await userEvent.click(within(list).getByRole('button', { name: 'Far' }));
    expect(live()).toEqual(['Far']);
    expect(zoom()).toBe(1);
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Panes on this board' })).toBeNull();
  });

  it('FR-03.8: the keyboard moves around and zooms; the view is remembered for this board', async () => {
    setup([pane(10, 'Revenue', 0, 0)], { view: { z: 1, x: 0, y: 0 } });
    const region = board();
    region.focus();
    fireEvent.keyDown(region, { key: '+' });
    expect(zoom()).toBe(1.25);
    fireEvent.keyDown(region, { key: '0' });
    expect(zoom()).toBe(1);
    fireEvent.keyDown(region, { key: 'ArrowRight' });
    const world = region.querySelector<HTMLElement>('.origin-top-left');
    expect(world?.style.transform).toContain('translate(-80px, 0px)');
    fireEvent.keyDown(region, { key: '-' });
    expect(zoom()).toBe(0.8);
    await waitFor(() => {
      expect(
        JSON.parse(window.localStorage.getItem(`dotpane.board.${id(1)}`) ?? '{}'),
      ).toMatchObject({
        z: 0.8,
      });
    });
  });

  it('the cell under the middle of the screen is where "Add pane" aims', () => {
    const { centreRef } = setup([pane(10, 'Revenue', 0, 0)], { view: { z: 1, x: 0, y: 0 } });
    // 1000 × 600 at 100% from the origin: the middle is 500 / 96, 300 / 64.
    expect(centreRef.current?.()).toEqual({ x: 5, y: 5 });
  });

  it('Edit: dragging a grip moves the pane by whole cells; onto another pane nothing moves', () => {
    const { onCommit } = setup([pane(10, 'A', 0, 0), pane(11, 'B', 6, 0)], {
      editing: true,
      view: { z: 1, x: 0, y: 0 },
    });
    const region = board();
    const drag = (name: string, dx: number, dy: number) => {
      fireEvent.pointerDown(screen.getByTestId(`grip-${name}`), {
        pointerId: 1,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      fireEvent.pointerMove(region, { pointerId: 1, clientX: 10 + dx, clientY: 10 + dy });
      fireEvent.pointerUp(region, { pointerId: 1, clientX: 10 + dx, clientY: 10 + dy });
    };
    drag('A', -96 * 3, 64 * 2);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]?.[0].find((i) => i.i === id(10))).toMatchObject({ x: -3, y: 2 });
    expect(onCommit.mock.calls[0]?.[1]).toBeUndefined();
    drag('A', 96 * 5, 0);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/overlaps another pane, so nothing moved/)).toBeTruthy();
  });

  it('View: dragging empty space pans; a pane can’t be dragged', () => {
    const { onCommit } = setup([pane(10, 'A', 0, 0)], { view: { z: 1, x: 0, y: 0 } });
    const region = board();
    fireEvent.pointerDown(region, { pointerId: 1, button: 0, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(region, { pointerId: 1, clientX: 560, clientY: 470 });
    fireEvent.pointerUp(region, { pointerId: 1, clientX: 560, clientY: 470 });
    const world = region.querySelector<HTMLElement>('.origin-top-left');
    expect(world?.style.transform).toContain('translate(60px, -30px)');
    expect(screen.queryByTestId('grip-A')).toBeTruthy();
    fireEvent.pointerDown(screen.getByTestId('grip-A'), {
      pointerId: 2,
      button: 0,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerUp(region, { pointerId: 2, clientX: 300, clientY: 0 });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('FR-03.10: sections are added, renamed, recoloured, moved with their panes, and deleted', async () => {
    const instances = [pane(10, 'Inside', 0, 0, 2, 2), pane(11, 'Outside', 20, 0, 2, 2)];
    const view = setup(instances, { editing: true, view: { z: 1, x: 0, y: 0 } });
    // "+ Section" is one of the top bar's Edit tools; the board gives it what to do.
    expect(screen.queryByRole('button', { name: 'Section' })).toBeNull();
    act(() => {
      view.sectionRef.current?.();
    });
    const added = view.onCommit.mock.calls.at(-1)?.[1]?.[0];
    expect(added).toMatchObject({ name: 'Section 1', color: 'lime', w: 8, h: 6 });
    if (added === undefined) throw new Error('no section');

    const section: Section = { ...added, x: -1, y: -1 };
    view.rerender({ sections: [section] });
    const editor = screen.getByRole('group', { name: 'Section' });
    const name = within(editor).getByRole('textbox', { name: 'Name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Money{Enter}');
    expect(view.onCommit.mock.calls.at(-1)?.[1]).toEqual([{ ...section, name: 'Money' }]);
    await userEvent.click(within(editor).getByRole('radio', { name: 'blue' }));
    expect(view.onCommit.mock.calls.at(-1)?.[1]).toEqual([{ ...section, color: 'blue' }]);

    // Drag the label two cells right: the pane inside goes with it, the other stays.
    const label = screen.getByRole('button', { name: /Section Section 1: drag to move/ });
    fireEvent.pointerDown(label, { pointerId: 3, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(board(), { pointerId: 3, clientX: 192, clientY: 0 });
    fireEvent.pointerUp(board(), { pointerId: 3, clientX: 192, clientY: 0 });
    const [items, sections] = view.onCommit.mock.calls.at(-1) ?? [];
    expect(sections).toEqual([{ ...section, x: 1 }]);
    expect(items?.find((i) => i.i === id(10))).toMatchObject({ x: 2, y: 0 });
    expect(items?.find((i) => i.i === id(11))).toMatchObject({ x: 20, y: 0 });

    await userEvent.click(
      within(screen.getByRole('group', { name: 'Section' })).getByRole('button', {
        name: 'Delete',
      }),
    );
    expect(view.onCommit.mock.calls.at(-1)?.[1]).toEqual([]);
  });

  it('the pane list groups panes by the section they sit in', async () => {
    const section: Section = { id: id(50), name: 'Money', color: 'lime', x: -1, y: -1, w: 8, h: 6 };
    setup([pane(10, 'Revenue', 0, 0, 2, 2), pane(11, 'Weather', 30, 0, 2, 2)], {
      sections: [section],
      view: { z: 1, x: 0, y: 0 },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Panes' }));
    const list = screen.getByRole('navigation', { name: 'Panes on this board' });
    expect(list.textContent).toBe('MoneyRevenueElsewhereWeather');
  });

  it('an empty board says how to start', () => {
    setup([]);
    expect(screen.getByText('This board is empty.')).toBeTruthy();
  });
});

describe('TC-LY-019 LayoutSaver and sections', () => {
  it('sends sections with the layout, keeps them pending across item-only changes, and reports them', async () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn((_items: unknown, version: number) => Promise.resolve(version + 1));
      const onSaved = vi.fn();
      const saver = new LayoutSaver({ version: () => 3, save, onSaved, delayMs: 10 });
      const item = { instanceId: id(10), x: -2, y: 0, w: 2, h: 2 };
      const section: Section = { id: id(50), name: 'S', color: 'gray', x: 0, y: 0, w: 4, h: 4 };
      saver.schedule([item], [section]);
      saver.schedule([{ ...item, x: -3 }]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(save).toHaveBeenCalledWith([{ ...item, x: -3 }], 3, [section]);
      expect(onSaved).toHaveBeenCalledWith(4, [{ ...item, x: -3 }], [section]);
      saver.schedule([item]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(save).toHaveBeenLastCalledWith([item], 3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TC-LY-020 choosing several panes in Edit (FR-03.12)', () => {
  const grip = (name: string) => screen.getByTestId(`grip-${name}`);
  const press = (el: Element, shiftKey = false, dx = 0, dy = 0) => {
    fireEvent.pointerDown(el, { pointerId: 7, button: 0, clientX: 10, clientY: 10, shiftKey });
    fireEvent.pointerMove(board(), { pointerId: 7, clientX: 10 + dx, clientY: 10 + dy });
    fireEvent.pointerUp(board(), { pointerId: 7, clientX: 10 + dx, clientY: 10 + dy });
  };
  const chosenNames = () =>
    [...document.querySelectorAll('[data-chosen]')].map((e) =>
      e.querySelector('[data-card]')?.getAttribute('data-card'),
    );
  const three = () => [
    pane(10, 'A', 0, 2, 2, 2),
    pane(11, 'B', 4, 0, 2, 2),
    pane(12, 'C', 8, 1, 2, 2),
  ];

  it('a press chooses a pane, Shift adds and removes, empty space and Escape let go', () => {
    setup(three(), { editing: true, view: { z: 1, x: 0, y: 0 } });
    press(grip('A'));
    expect(chosenNames()).toEqual(['A']);
    press(grip('B'), true);
    press(grip('C'), true);
    expect(chosenNames()).toEqual(['A', 'B', 'C']);
    expect(screen.getByRole('toolbar', { name: 'Chosen panes' }).textContent).toContain('3 chosen');
    press(grip('B'), true);
    expect(chosenNames()).toEqual(['A', 'C']);
    press(board());
    expect(chosenNames()).toEqual([]);
    expect(screen.queryByRole('toolbar', { name: 'Chosen panes' })).toBeNull();
    press(grip('A'));
    fireEvent.keyDown(board(), { key: 'Escape' });
    expect(chosenNames()).toEqual([]);
  });

  it('Shift + drag on empty space draws a box that chooses what it touches', () => {
    setup(three(), { editing: true, view: { z: 1, x: 0, y: 0 } });
    const region = board();
    fireEvent.pointerDown(region, {
      pointerId: 8,
      button: 0,
      clientX: 0,
      clientY: 0,
      shiftKey: true,
    });
    fireEvent.pointerMove(region, { pointerId: 8, clientX: 500, clientY: 200 });
    expect(screen.getByTestId('board-marquee')).toBeTruthy();
    fireEvent.pointerUp(region, { pointerId: 8, clientX: 500, clientY: 200 });
    // 500 px reaches into cell 5 (B at 4–5), not C at 8.
    expect(chosenNames()).toEqual(['A', 'B']);
    expect(screen.queryByTestId('board-marquee')).toBeNull();
  });

  it('dragging one of the chosen moves them all; into another pane nothing moves', () => {
    const view = setup(three(), { editing: true, view: { z: 1, x: 0, y: 0 } });
    press(grip('A'));
    press(grip('B'), true);
    press(grip('A'), false, 0, 64 * 3);
    const moved = view.onCommit.mock.calls.at(-1)?.[0];
    expect(moved?.map((i) => [i.x, i.y])).toEqual([
      [0, 5],
      [4, 3],
      [8, 1],
    ]);
    const calls = view.onCommit.mock.calls.length;
    // The board still shows the first positions (onCommit is a stand-in): 8 cells right puts A
    // on C.
    press(grip('A'), false, 96 * 8, 0);
    expect(view.onCommit.mock.calls.length).toBe(calls);
    expect(screen.getByText(/overlaps another pane, so nothing moved/)).toBeTruthy();
  });

  it('Align tops, Align left edges (refused when it would overlap), Make a section, Zoom to them', async () => {
    const view = setup(three(), { editing: true, view: { z: 1, x: 0, y: 0 } });
    press(grip('A'));
    press(grip('B'), true);
    press(grip('C'), true);
    const bar = screen.getByRole('toolbar', { name: 'Chosen panes' });
    await userEvent.click(within(bar).getByRole('button', { name: 'Align tops' }));
    expect(view.onCommit.mock.calls.at(-1)?.[0].map((i) => i.y)).toEqual([0, 0, 0]);

    const calls = view.onCommit.mock.calls.length;
    await userEvent.click(within(bar).getByRole('button', { name: 'Align left edges' }));
    expect(view.onCommit.mock.calls.length).toBe(calls);
    expect(screen.getByText(/Lining them up would overlap a pane/)).toBeTruthy();

    await userEvent.click(within(bar).getByRole('button', { name: 'Make a section' }));
    const [, sections] = view.onCommit.mock.calls.at(-1) ?? [];
    expect(sections).toHaveLength(1);
    expect(sections?.[0]).toMatchObject({ name: 'Section 1', x: -1, y: -1, w: 12, h: 6 });

    await userEvent.click(within(bar).getByRole('button', { name: 'Zoom to them' }));
    // 10 cells (960 px) across into 1000 px less 48 px each side.
    expect(zoom()).toBeCloseTo(904 / 960, 2);
    await userEvent.click(within(bar).getByRole('button', { name: 'Let go of the chosen panes' }));
    expect(chosenNames()).toEqual([]);
  });

  it('zoomed out to light cards, Edit still moves and chooses panes', () => {
    const view = setup([pane(10, 'A', 0, 0, 2, 2), pane(11, 'B', 10, 0, 2, 2)], {
      editing: true,
      view: { z: 0.25, x: 0, y: 0 },
    });
    expect(live()).toEqual([]);
    const a = screen.getByRole('button', { name: 'A: drag to move, press to choose' });
    expect(a.getAttribute('aria-pressed')).toBe('false');
    press(a);
    expect(a.getAttribute('aria-pressed')).toBe('true');
    // 4 cells at 25%: 96 × 4 × 0.25 = 96 screen px.
    press(a, false, 96, 0);
    expect(view.onCommit.mock.calls.at(-1)?.[0].find((i) => i.i === id(10))).toMatchObject({
      x: 4,
      y: 0,
    });
    // The keyboard chooses too.
    const b = screen.getByRole('button', { name: 'B: drag to move, press to choose' });
    fireEvent.keyDown(b, { key: 'Enter', shiftKey: true });
    expect(b.getAttribute('aria-pressed')).toBe('true');
  });

  it('the Panes list has a checkbox per pane in Edit, none in View', async () => {
    const view = setup(three(), { editing: true, view: { z: 1, x: 0, y: 0 } });
    await userEvent.click(screen.getByRole('button', { name: 'Panes' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Choose B' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Choose C' }));
    expect(chosenNames()).toEqual(['B', 'C']);
    view.rerender({ editing: false });
    expect(screen.queryByRole('checkbox', { name: 'Choose B' })).toBeNull();
    expect(chosenNames()).toEqual([]);
  });
});
