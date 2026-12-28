// @vitest-environment happy-dom
// TEST-PLAN §3.30 (EXT): a pane's extended view (FR-23.4, FR-23.5): where it goes, and how it
// opens, closes, is pinned and moved. The card here is a plain box; PaneCard and the shared
// views use the same hook around a pane's frame.
import { EXTENDED } from '@dotpane/shared/constants';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setupDom } from '../../test/render.tsx';
import { clampMove, extendedBox, type ExtendedSetup, restBox, useExtended } from './extended.tsx';

setupDom();

/** A canvas 1000 × 600 on screen; a pane's cell box is 200 × 200 with a 6 px inset. */
const room = { left: 0, top: 0, width: 1000, height: 600 };
const slotAt = (left: number, top: number) => ({ left, top, width: 200, height: 200 });

describe('where an extended pane goes (FR-23.4)', () => {
  it('TC-EXT-001 grows right and down from its own corner, back from the other edge where that has no room, and never past the canvas on screen', () => {
    expect(restBox(slotAt(0, 0))).toEqual({ left: 6, top: 6, width: 188, height: 188 });

    // Room on both sides: its own corner stays where it is.
    expect(extendedBox(slotAt(100, 100), room, { width: 588, height: 388 })).toEqual({
      left: 6,
      top: 6,
      width: 588,
      height: 388,
    });
    // At the right edge it grows to the left: its right edge stays where it is.
    expect(extendedBox(slotAt(800, 100), room, { width: 588, height: 388 })).toEqual({
      left: 200 - 6 - 588,
      top: 6,
      width: 588,
      height: 388,
    });
    // At the foot it grows upwards.
    expect(extendedBox(slotAt(100, 400), room, { width: 588, height: 388 }).top).toBe(
      200 - 6 - 388,
    );
    // Wider than the canvas on screen: as wide as that, less the inset, from its left edge.
    const wide = extendedBox(slotAt(400, 100), room, { width: 5000, height: 5000 });
    expect(wide).toEqual({ left: 6 - 400, top: 6 - 100, width: 988, height: 588 });
    // Never smaller than the pane is at rest.
    expect(extendedBox(slotAt(100, 100), room, { width: 50, height: 50 })).toEqual(
      restBox(slotAt(100, 100)),
    );
  });

  it('TC-EXT-002 a moved pane stays whole on the canvas that is on screen', () => {
    const slot = slotAt(100, 100);
    const box = { left: 6, top: 6, width: 588, height: 388 };
    expect(clampMove(slot, room, { ...box, left: 50, top: 80 })).toEqual({ left: 50, top: 80 });
    // Past the left and the top: held at the canvas's edge, less the inset.
    expect(clampMove(slot, room, { ...box, left: -5000, top: -5000 })).toEqual({
      left: 6 - 100,
      top: 6 - 100,
    });
    // Past the right and the foot.
    expect(clampMove(slot, room, { ...box, left: 5000, top: 5000 })).toEqual({
      left: 1000 - 6 - 100 - 588,
      top: 600 - 6 - 100 - 388,
    });
  });
});

function Card({ setup }: { setup: ExtendedSetup | undefined }) {
  const ext = useExtended('Revenue', setup);
  return (
    <div {...ext.slot} data-testid="slot">
      <article aria-label="Revenue" {...ext.card} className={ext.className}>
        <output data-testid="size">
          {ext.size === undefined ? 'own' : JSON.stringify(ext.size)}
        </output>
        {ext.controls}
      </article>
    </div>
  );
}

const hover: ExtendedSetup = { cells: [6, 4], cell: { width: 100, height: 100 }, opens: 'hover' };
const card = () => screen.getByRole('article', { name: 'Revenue' });
const state = () => card().dataset['extended'];
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const OPEN = { name: 'Open the extended view of Revenue' };
const CLOSE = { name: 'Close the extended view of Revenue' };
const PIN = { name: 'Keep Revenue open' };

describe('how an extended view opens and closes (FR-23.4, FR-23.5)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('TC-EXT-003 opens only once the pointer has rested on the pane, tells the pane its extended size, and closes when the pointer leaves', () => {
    render(<Card setup={hover} />);
    expect(state()).toBeUndefined();
    expect(screen.getByTestId('size').textContent).toBe('own');

    // Passing over it opens nothing.
    fireEvent.pointerEnter(card());
    wait(EXTENDED.restMs - 50);
    fireEvent.pointerLeave(card());
    wait(1000);
    expect(state()).toBeUndefined();

    // Resting on it does.
    fireEvent.pointerEnter(card());
    wait(EXTENDED.restMs - 1);
    expect(state()).toBeUndefined();
    wait(100);
    expect(state()).toBe('open');
    expect(JSON.parse(screen.getByTestId('size').textContent) as unknown).toMatchObject({
      cols: 6,
      rows: 4,
      extended: true,
    });
    expect(screen.queryByRole('button', OPEN)).toBeNull();

    // Out and back in within the moment of grace: it stays.
    fireEvent.pointerLeave(card());
    wait(EXTENDED.graceMs - 50);
    fireEvent.pointerEnter(card());
    wait(1000);
    expect(state()).toBe('open');

    // Out for good: it goes back, and the pane is at its own size again.
    fireEvent.pointerLeave(card());
    wait(EXTENDED.graceMs + 10);
    expect(state()).toBe('closing');
    expect(screen.getByTestId('size').textContent).toBe('own');
    wait(500);
    expect(state()).toBeUndefined();
  });

  it('TC-EXT-007 the corner button opens it without a pointer, Esc and its own button close it, and a pinned one stays', () => {
    render(<Card setup={{ ...hover, opens: 'button' }} />);
    // On a canvas that opens from the button only, resting the pointer does nothing.
    fireEvent.pointerEnter(card());
    wait(2000);
    expect(state()).toBeUndefined();

    fireEvent.click(screen.getByRole('button', OPEN));
    wait(100);
    expect(state()).toBe('open');
    // Opened from its button, it does not close because the pointer left.
    fireEvent.pointerLeave(card());
    wait(2000);
    expect(state()).toBe('open');
    fireEvent.keyDown(document, { key: 'Escape' });
    wait(500);
    expect(state()).toBeUndefined();

    fireEvent.click(screen.getByRole('button', OPEN));
    wait(100);
    // A press outside the pane closes it; a press inside does not.
    fireEvent.pointerDown(card());
    expect(state()).toBe('open');
    fireEvent.click(screen.getByRole('button', PIN));
    expect(state()).toBe('pinned');
    expect(screen.getByRole('button', PIN).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /^Move Revenue\./ })).toBeTruthy();
    // Pinned, a press outside leaves it open.
    fireEvent.pointerDown(document.body);
    wait(1000);
    expect(state()).toBe('pinned');
    fireEvent.click(screen.getByRole('button', CLOSE));
    wait(500);
    expect(state()).toBeUndefined();

    fireEvent.click(screen.getByRole('button', OPEN));
    wait(100);
    fireEvent.pointerDown(document.body);
    wait(500);
    expect(state()).toBeUndefined();
  });

  it('TC-EXT-008 a pane with no extended view here has no button and opens nothing; losing it while open puts the pane back at once', () => {
    const { rerender } = render(<Card setup={undefined} />);
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.pointerEnter(card());
    wait(2000);
    expect(state()).toBeUndefined();

    rerender(<Card setup={hover} />);
    fireEvent.pointerEnter(card());
    wait(EXTENDED.restMs + 100);
    expect(state()).toBe('open');
    // Edit mode, the canvas's setting switched off, the pane stopped: no setup any more.
    rerender(<Card setup={undefined} />);
    expect(state()).toBeUndefined();
    expect(screen.getByTestId('size').textContent).toBe('own');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
