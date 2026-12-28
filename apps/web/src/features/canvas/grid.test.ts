// TC-LY-012 (web): px ↔ cells for several column counts and widths, frame sizes, the dotted
// background, and first-free-spot placement matching the api's (shared) search.
import { firstFreeSpot } from '@dotpane/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  alignedEdges,
  CARD_INSET,
  cellsToPx,
  dotBackground,
  frameSize,
  type GridItem,
  gridDims,
  paneKey,
  placement,
  pxToCells,
  quickSizes,
  sameLayout,
  sizeBounds,
  toGridItems,
  toLayoutItems,
} from './grid.ts';

describe('TC-LY-012 grid math (web)', () => {
  it('cells → px is exact for several column counts and widths', () => {
    const dims = gridDims(1200, 12, 64);
    expect(dims.cellWidth).toBe(100);
    expect(cellsToPx({ x: 2, y: 3, w: 4, h: 2 }, dims)).toEqual({
      left: 200,
      top: 192,
      width: 400,
      height: 128,
    });
    const narrow = gridDims(960, 24, 40);
    expect(cellsToPx({ x: 23, y: 0, w: 1, h: 1 }, narrow)).toEqual({
      left: 920,
      top: 0,
      width: 40,
      height: 40,
    });
    const odd = gridDims(1000, 6, 120);
    expect(cellsToPx({ x: 1, y: 1, w: 5, h: 1 }, odd).width).toBeCloseTo(833.333, 3);
  });

  it('px → cells round-trips every in-bounds rect (property, 2,000 runs)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 6, max: 24 }),
        fc.integer({ min: 320, max: 3000 }),
        fc.integer({ min: 40, max: 120 }),
        fc.record({
          x: fc.nat(23),
          y: fc.nat(200),
          w: fc.integer({ min: 1, max: 24 }),
          h: fc.integer({ min: 1, max: 40 }),
        }),
        (columns, width, cellHeight, r) => {
          const w = Math.min(r.w, columns);
          const rect = { x: Math.min(r.x, columns - w), y: r.y, w, h: r.h };
          const dims = gridDims(width, columns, cellHeight);
          expect(pxToCells(cellsToPx(rect, dims), dims)).toEqual(rect);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('px → cells rounds to the nearest cell and clamps into the grid', () => {
    const dims = gridDims(1200, 12, 64);
    expect(pxToCells({ left: 149, top: 31, width: 251, height: 97 }, dims)).toEqual({
      x: 1,
      y: 0,
      w: 3,
      h: 2,
    });
    expect(pxToCells({ left: -50, top: -10, width: 10, height: 10 }, dims)).toEqual({
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    expect(pxToCells({ left: 1150, top: 0, width: 300, height: 64 }, dims)).toEqual({
      x: 9,
      y: 0,
      w: 3,
      h: 1,
    });
    expect(pxToCells({ left: 0, top: 0, width: 5000, height: 64 }, dims).w).toBe(12);
  });

  it('frame size: cells and the iframe px size inside the card', () => {
    const dims = gridDims(1200, 12, 64);
    // Only the gap round the card: no border and no name bar take room from the pane.
    const chrome = 2 * CARD_INSET;
    expect(frameSize({ w: 4, h: 3 }, dims)).toEqual({
      cols: 4,
      rows: 3,
      width: 400 - chrome,
      height: 192 - chrome,
    });
    expect(frameSize({ w: 1, h: 1 }, gridDims(60, 6, 40))).toEqual({
      cols: 1,
      rows: 1,
      width: 0,
      height: 28,
    });
  });

  it('dotted background: one dot per cell corner, darker while editing', () => {
    const dims = gridDims(1200, 12, 80);
    const view = dotBackground(dims, false);
    expect(view.backgroundSize).toBe('100px 80px');
    expect(view.backgroundPosition).toBe('-50px -40px');
    expect(view.backgroundImage).toContain('var(--color-grid-dot)');
    expect(dotBackground(dims, true).backgroundImage).toContain('var(--color-grid-dot-strong)');
  });

  it('first free spot equals the api placement (shared search)', () => {
    const items = [
      { x: 0, y: 0, w: 4, h: 2 },
      { x: 4, y: 0, w: 4, h: 4 },
    ];
    expect(placement(items, { w: 4, h: 2 }, 12)).toEqual({ x: 8, y: 0 });
    expect(placement(items, { w: 6, h: 2 }, 12)).toEqual({ x: 0, y: 4 });
    expect(placement(items, { w: 13, h: 1 }, 12)).toBeNull();
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            x: fc.nat(8),
            y: fc.nat(8),
            w: fc.integer({ min: 1, max: 4 }),
            h: fc.integer({ min: 1, max: 4 }),
          }),
          { maxLength: 8 },
        ),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 6 }),
        (rects, w, h) => {
          expect(placement(rects, { w, h }, 12)).toEqual(firstFreeSpot(rects, { w, h }, 12));
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('grid items', () => {
  const instances = [
    { id: 'a', x: 0, y: 0, w: 4, h: 3 },
    { id: 'b', x: 4, y: 0, w: 1, h: 9 },
  ];

  it('size bounds default to 1×1 … the manifest maximum', () => {
    expect(sizeBounds({ size: { default: [2, 2] } })).toEqual({ min: [1, 1], max: [24, 40] });
    expect(sizeBounds({ size: { default: [2, 2], min: [2, 1], max: [6, 6] } })).toEqual({
      min: [2, 1],
      max: [6, 6],
    });
  });

  it('carry min/max from the manifest, never tighter than the current size (OQ-28)', () => {
    const items = toGridItems(instances, (id) =>
      id === 'b' ? { min: [2, 2], max: [6, 6] } : undefined,
    );
    expect(items).toEqual([
      { i: 'a', x: 0, y: 0, w: 4, h: 3 },
      { i: 'b', x: 4, y: 0, w: 1, h: 9, minW: 1, minH: 2, maxW: 6, maxH: 9 },
    ]);
  });

  it('convert to layout items and compare layouts by cells', () => {
    const items = toGridItems(instances, () => undefined);
    const [a, b] = items as [GridItem, GridItem];
    expect(toLayoutItems(items)).toEqual([
      { instanceId: 'a', x: 0, y: 0, w: 4, h: 3 },
      { instanceId: 'b', x: 4, y: 0, w: 1, h: 9 },
    ]);
    expect(sameLayout(items, [...items].reverse())).toBe(true);
    expect(sameLayout(items, [{ ...a, x: 1 }, b])).toBe(false);
    expect(sameLayout(items, items.slice(0, 1))).toBe(false);
    expect(sameLayout(items, [a, { ...b, i: 'c' }])).toBe(false);
  });
});

describe('TC-LY-021 arranging in Edit (OQ-132)', () => {
  it('a moving pane’s place lines up with the edges of others it shares, and with nothing else', () => {
    const others = [
      { x: 0, y: 0, w: 3, h: 4 },
      { x: 8, y: 0, w: 4, h: 5 },
    ];
    // Left edge on the first pane's right; top on its bottom; right edge on the second's left.
    expect(alignedEdges({ x: 3, y: 4, w: 5, h: 3 }, others)).toEqual({
      columns: [3, 8],
      rows: [4],
    });
    // Same top and bottom as the first pane, touching neither sideways.
    expect(alignedEdges({ x: 4, y: 0, w: 2, h: 4 }, others)).toEqual({ columns: [], rows: [0, 4] });
    expect(alignedEdges({ x: 4, y: 6, w: 2, h: 2 }, others)).toEqual({ columns: [], rows: [] });
    expect(alignedEdges({ x: 0, y: 0, w: 1, h: 1 }, [])).toEqual({ columns: [], rows: [] });
  });

  it('quick sizes come from the manifest: Medium as written, Small and Large within its limits and the columns', () => {
    expect(quickSizes({ default: [4, 3] }, 12)).toEqual({
      small: { w: 2, h: 2 },
      medium: { w: 4, h: 3 },
      large: { w: 6, h: 5 },
    });
    // The manifest's own smallest and largest hold.
    expect(quickSizes({ default: [4, 3], min: [3, 3], max: [5, 4] }, 12)).toEqual({
      small: { w: 3, h: 3 },
      medium: { w: 4, h: 3 },
      large: { w: 5, h: 4 },
    });
    // A canvas of six columns: nothing is wider than it. A board (null) has no edge.
    expect(quickSizes({ default: [6, 2] }, 6).large).toEqual({ w: 6, h: 3 });
    expect(quickSizes({ default: [6, 2] }, null).large).toEqual({ w: 9, h: 3 });
    expect(quickSizes({ default: [1, 1] }, 12).small).toEqual({ w: 1, h: 1 });
  });

  it('keys: arrows move, Shift + arrows resize, D duplicates, Delete removes, Escape lets go; a held Ctrl, Alt or command key leaves the key alone', () => {
    const key = (
      k: string,
      held: Partial<Record<'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey', boolean>> = {},
    ) =>
      paneKey({ key: k, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...held });
    expect(key('ArrowLeft')).toEqual({ do: 'move', dx: -1, dy: 0 });
    expect(key('ArrowDown')).toEqual({ do: 'move', dx: 0, dy: 1 });
    expect(key('ArrowRight', { shiftKey: true })).toEqual({ do: 'resize', dw: 1, dh: 0 });
    expect(key('ArrowUp', { shiftKey: true })).toEqual({ do: 'resize', dw: 0, dh: -1 });
    expect(key('d')).toEqual({ do: 'duplicate' });
    expect(key('Delete')).toEqual({ do: 'remove' });
    expect(key('Backspace')).toEqual({ do: 'remove' });
    expect(key('Escape')).toEqual({ do: 'let-go' });
    for (const held of ['altKey', 'ctrlKey', 'metaKey'] as const)
      for (const k of ['ArrowLeft', 'd', 'Delete'])
        expect(key(k, { [held]: true }), k).toBeUndefined();
    // Shift + D is a capital letter being typed, not the shortcut; other keys are the page's.
    expect(key('D', { shiftKey: true })).toBeUndefined();
    expect(key('Enter')).toBeUndefined();
    expect(key('Tab')).toBeUndefined();
  });
});
