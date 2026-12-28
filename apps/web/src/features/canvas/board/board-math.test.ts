// TC-LY-018: board geometry (FR-03.7–FR-03.9): zoom about a point, fit, what runs, snapping,
// sections, the map, and the remembered view.
import { BOARD } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import {
  aligned,
  anyOverlap,
  boardDims,
  cellsMoved,
  centreCell,
  centreOn,
  clampZoom,
  collides,
  DEFAULT_VIEW,
  extent,
  firstPaneView,
  fitView,
  PHONE_ZOOM,
  inMarquee,
  insideSection,
  loadView,
  mapGeometry,
  paneLook,
  resized,
  saveView,
  sectionAround,
  viewFromMap,
  visibleWorld,
  worldBox,
  zoomAt,
} from './board-math.ts';

const viewport = { width: 1000, height: 600 };
const H = 64;

describe('TC-LY-018 board geometry', () => {
  it('zoomAt keeps the point under the pointer still and clamps the zoom', () => {
    const view = { z: 1, x: 100, y: 50 };
    const next = zoomAt(view, 2, 400, 300);
    // The world point under (400, 300) before and after.
    const before = { x: (400 - view.x) / view.z, y: (300 - view.y) / view.z };
    const after = { x: (400 - next.x) / next.z, y: (300 - next.y) / next.z };
    expect(after).toEqual(before);
    expect(zoomAt(view, 50, 0, 0).z).toBe(BOARD.maxZoom);
    expect(zoomAt(view, 0.001, 0, 0).z).toBe(BOARD.minZoom);
    expect(clampZoom(0.5)).toBe(0.5);
  });

  it('cells are BOARD.cellWidth wide and the cell height tall, negative ones too', () => {
    expect(worldBox({ x: -2, y: 3, w: 4, h: 2 }, H)).toEqual({
      left: -2 * BOARD.cellWidth,
      top: 3 * H,
      width: 4 * BOARD.cellWidth,
      height: 2 * H,
    });
    expect(boardDims(H)).toMatchObject({ cellWidth: BOARD.cellWidth, cellHeight: H });
  });

  it('fitView puts every pane on screen, never closer than 100%; nothing → the default', () => {
    const rects = [
      { x: -20, y: -5, w: 4, h: 3 },
      { x: 30, y: 10, w: 4, h: 3 },
    ];
    const view = fitView(rects, H, viewport);
    expect(view.z).toBeLessThan(1);
    for (const r of rects) {
      const b = worldBox(r, H);
      expect(b.left * view.z + view.x).toBeGreaterThanOrEqual(0);
      expect((b.left + b.width) * view.z + view.x).toBeLessThanOrEqual(viewport.width);
      expect(b.top * view.z + view.y).toBeGreaterThanOrEqual(0);
      expect((b.top + b.height) * view.z + view.y).toBeLessThanOrEqual(viewport.height);
    }
    expect(fitView([{ x: 0, y: 0, w: 1, h: 1 }], H, viewport).z).toBe(1);
    expect(fitView([], H, viewport)).toEqual(DEFAULT_VIEW);
    expect(extent([])).toBeUndefined();
  });

  it('FR-03.9: live on or near the screen, resting further away, light below lightZoom', () => {
    const view = { z: 1, x: 0, y: 0 };
    expect(paneLook(view, viewport, { x: 0, y: 0, w: 2, h: 2 }, H)).toBe('live');
    // Within one screen of it still runs (scrolling doesn't reload frames at the edge).
    expect(paneLook(view, viewport, { x: 15, y: 0, w: 2, h: 2 }, H)).toBe('live');
    expect(paneLook(view, viewport, { x: 40, y: 0, w: 2, h: 2 }, H)).toBe('resting');
    expect(paneLook(view, viewport, { x: -40, y: -40, w: 2, h: 2 }, H)).toBe('resting');
    const out = { ...view, z: BOARD.lightZoom - 0.01 };
    expect(paneLook(out, viewport, { x: 0, y: 0, w: 2, h: 2 }, H)).toBe('light');
    expect(visibleWorld({ z: 2, x: -200, y: 20 }, viewport)).toEqual({
      left: 100,
      top: -10,
      width: 500,
      height: 300,
    });
  });

  it('centreOn and centreCell agree: the centred rect is under the middle of the screen', () => {
    const rect = { x: -7, y: 4, w: 4, h: 2 };
    const view = centreOn(rect, H, viewport, 1);
    expect(centreCell(view, viewport, H)).toEqual({ x: -5, y: 5 });
  });

  it('a drag snaps to whole cells at any zoom; a resize keeps to the bounds (OQ-28)', () => {
    expect(cellsMoved(BOARD.cellWidth * 2.4, H * -1.6, 1, H)).toEqual({ x: 2, y: -2 });
    expect(cellsMoved(BOARD.cellWidth, H, 0.5, H)).toEqual({ x: 2, y: 2 });
    const rect = { x: 0, y: 0, w: 4, h: 3 };
    const bounds = { min: [2, 2], max: [6, 6] } as const;
    expect(resized(rect, BOARD.cellWidth * 10, H * 10, 1, H, bounds)).toMatchObject({ w: 6, h: 6 });
    expect(resized(rect, -BOARD.cellWidth * 10, -H * 10, 1, H, bounds)).toMatchObject({
      w: 2,
      h: 2,
    });
    // Already bigger than a newer max: it may stay that size.
    expect(resized({ ...rect, w: 8 }, 0, 0, 1, H, bounds)).toMatchObject({ w: 8 });
    expect(resized(rect, 0, 0, 1, H, undefined)).toEqual(rect);
  });

  it('collides and insideSection', () => {
    const items = [
      { i: 'a', x: 0, y: 0, w: 2, h: 2 },
      { i: 'b', x: 4, y: 0, w: 2, h: 2 },
    ];
    expect(collides(items, 'a', { x: 3, y: 0, w: 2, h: 2 })).toBe(true);
    expect(collides(items, 'a', { x: 2, y: 0, w: 2, h: 2 })).toBe(false);
    expect(collides(items, 'b', { x: 4, y: 0, w: 2, h: 2 })).toBe(false);
    expect(insideSection({ x: -1, y: -1, w: 4, h: 4 }, items).map((r) => r.i)).toEqual(['a']);
  });

  it('the map holds every pane and the screen; a click there centres the view on that spot', () => {
    const rects = [
      { x: 0, y: 0, w: 4, h: 3 },
      { x: 40, y: 20, w: 4, h: 3 },
    ];
    const view = { z: 1, x: 0, y: 0 };
    const size = { width: 200, height: 128 };
    const map = mapGeometry(rects, H, view, viewport, size);
    for (const b of [...map.boxes, map.view]) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.left + b.width).toBeLessThanOrEqual(size.width + 1e-9);
      expect(b.top + b.height).toBeLessThanOrEqual(size.height + 1e-9);
    }
    const target = map.boxes[1];
    if (target === undefined) throw new Error('no box');
    const next = viewFromMap(
      map,
      target.left + target.width / 2,
      target.top + target.height / 2,
      view,
      viewport,
    );
    expect(centreCell(next, viewport, H)).toEqual({ x: 42, y: 21.5 });
  });

  it('the view is remembered per board; bad or missing data is ignored', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    saveView(storage, 'c1', { z: 0.5, x: 10, y: -20 });
    expect(loadView(storage, 'c1')).toEqual({ z: 0.5, x: 10, y: -20 });
    expect(loadView(storage, 'c2')).toBeUndefined();
    store.set('dotpane.board.c3', '{"z":"big"}');
    expect(loadView(storage, 'c3')).toBeUndefined();
    store.set('dotpane.board.c4', 'not json');
    expect(loadView(storage, 'c4')).toBeUndefined();
    store.set('dotpane.board.c5', '{"z":99,"x":0,"y":0}');
    expect(loadView(storage, 'c5')?.z).toBe(BOARD.maxZoom);
    expect(loadView(undefined, 'c1')).toBeUndefined();
    const throwing = {
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(() => {
      saveView(throwing, 'c1', DEFAULT_VIEW);
    }).not.toThrow();
  });
});

describe('a phone’s first view of a board (OQ-116)', () => {
  it('starts at the first pane in reading order, at a zoom its panes run at', () => {
    const view = firstPaneView(
      [
        { x: 30, y: 9, w: 4, h: 3 },
        { x: -6, y: -2, w: 4, h: 3 },
        { x: 2, y: -2, w: 4, h: 3 },
      ],
      64,
    );
    expect(view.z).toBe(PHONE_ZOOM);
    expect(PHONE_ZOOM).toBeGreaterThanOrEqual(BOARD.lightZoom);
    // That pane's top-left corner is 12 px in from the screen's.
    expect(view.x + -6 * BOARD.cellWidth * view.z).toBeCloseTo(12);
    expect(view.y + -2 * 64 * view.z).toBeCloseTo(12);
    // An empty board has nowhere to start but the usual place.
    expect(firstPaneView([], 64).z).toBe(1);
  });
});

describe('TC-LY-020 choosing several panes (FR-03.12)', () => {
  const items = [
    { i: 'a', x: 0, y: 2, w: 2, h: 2 },
    { i: 'b', x: 4, y: 1, w: 2, h: 2 },
    { i: 'c', x: 20, y: 20, w: 2, h: 2 },
  ];

  it('a selection box on screen catches the panes it touches, at any zoom', () => {
    const view = { z: 0.5, x: 10, y: 20 };
    // Board px of a's and b's corners at 50%: x 10..(6 cells × 96 × 0.5 + 10), y 20..(4 × 64 × 0.5 + 20).
    expect(inMarquee(items, view, H, { x: 0, y: 0 }, { x: 300, y: 150 })).toEqual(['a', 'b']);
    expect(inMarquee(items, view, H, { x: 300, y: 150 }, { x: 0, y: 0 })).toEqual(['a', 'b']);
    expect(inMarquee(items, view, H, { x: 500, y: 500 }, { x: 600, y: 600 })).toEqual([]);
  });

  it('aligns tops or left edges of the chosen ones only', () => {
    const chosen = new Set(['a', 'b']);
    expect(aligned(items, chosen, 'top').map((i) => [i.i, i.x, i.y])).toEqual([
      ['a', 0, 1],
      ['b', 4, 1],
      ['c', 20, 20],
    ]);
    expect(aligned(items, chosen, 'left').map((i) => [i.i, i.x, i.y])).toEqual([
      ['a', 0, 2],
      ['b', 0, 1],
      ['c', 20, 20],
    ]);
    // Lined up on the left, a (rows 2–3) and b (rows 1–2) would share row 2.
    expect(anyOverlap(aligned(items, chosen, 'left'))).toBe(true);
    expect(anyOverlap(aligned(items, chosen, 'top'))).toBe(false);
    expect(aligned(items, new Set(), 'top')).toEqual(items);
  });

  it('a section around the chosen panes leaves a cell clear on every side', () => {
    expect(sectionAround(items.slice(0, 2))).toEqual({ x: -1, y: 0, w: 8, h: 5 });
    expect(sectionAround([])).toBeUndefined();
  });
});
