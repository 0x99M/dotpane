// Board geometry (FR-03.7–FR-03.10). Pure, so it is unit-tested without a browser.
// World space is pixels at 100% zoom: a cell is BOARD.cellWidth × the canvas's cell height, and
// positions are whole cells that may be negative. The view maps world to screen:
//   screen = world × z + (x, y)
import { BOARD, rectsOverlap, type Rect, type SizeBounds } from '@dotpane/shared';

import type { GridDims, PxBox } from '../grid.ts';

export interface View {
  /** Zoom, BOARD.minZoom…BOARD.maxZoom. */
  z: number;
  /** Where the world origin is on screen, px. */
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const DEFAULT_VIEW: View = { z: 1, x: 48, y: 48 };

export function clampZoom(z: number): number {
  return Math.min(BOARD.maxZoom, Math.max(BOARD.minZoom, z));
}

/** Zoom to `z`, keeping the world point under screen point (sx, sy) where it is. */
export function zoomAt(view: View, z: number, sx: number, sy: number): View {
  const next = clampZoom(z);
  const k = next / view.z;
  return { z: next, x: sx - (sx - view.x) * k, y: sy - (sy - view.y) * k };
}

/** A phone's first view of a board (OQ-116, screen 9): large enough to read, and above lightZoom. */
export const PHONE_ZOOM = 0.6;

/**
 * Where a phone starts on a board: at its first pane in reading order, at a zoom it can be read
 * at. Fitting everything on so small a screen leaves each pane a few pixels wide.
 */
export function firstPaneView(rects: readonly Rect[], cellHeight: number, margin = 12): View {
  const [first] = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  if (first === undefined) return DEFAULT_VIEW;
  const box = worldBox(first, cellHeight);
  return { z: PHONE_ZOOM, x: margin - box.left * PHONE_ZOOM, y: margin - box.top * PHONE_ZOOM };
}

/** The dims a board pane's frame is sized with: fixed cell width (frameSize, dash.onResize). */
export function boardDims(cellHeight: number): GridDims {
  return { columns: 0, width: 0, cellWidth: BOARD.cellWidth, cellHeight };
}

/** A rect in cells → its box in world px. */
export function worldBox(rect: Rect, cellHeight: number): PxBox {
  return {
    left: rect.x * BOARD.cellWidth,
    top: rect.y * cellHeight,
    width: rect.w * BOARD.cellWidth,
    height: rect.h * cellHeight,
  };
}

/** The world box the screen shows, grown by `margin` screens on every side. */
export function visibleWorld(view: View, viewport: Size, margin = 0): PxBox {
  const width = viewport.width / view.z;
  const height = viewport.height / view.z;
  return {
    left: -view.x / view.z - width * margin,
    top: -view.y / view.z - height * margin,
    width: width * (1 + 2 * margin),
    height: height * (1 + 2 * margin),
  };
}

export function boxesTouch(a: PxBox, b: PxBox): boolean {
  return (
    a.left < b.left + b.width &&
    b.left < a.left + a.width &&
    a.top < b.top + b.height &&
    b.top < a.top + a.height
  );
}

export type PaneLook = 'live' | 'resting' | 'light';

/**
 * FR-03.9: what a pane is drawn as. Below BOARD.lightZoom every pane is a light card. Otherwise a
 * pane on screen, or within one screen of it, runs ('live'); further away it is unloaded and
 * drawn as a light card ('resting') until the view comes near again.
 */
export function paneLook(view: View, viewport: Size, rect: Rect, cellHeight: number): PaneLook {
  if (view.z < BOARD.lightZoom) return 'light';
  return boxesTouch(worldBox(rect, cellHeight), visibleWorld(view, viewport, 1))
    ? 'live'
    : 'resting';
}

/** The smallest cell rect around every rect; undefined for none. */
export function extent(rects: readonly Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** "Fit all": every rect on screen with `padding` px around, no closer than 100%. */
export function fitView(
  rects: readonly Rect[],
  cellHeight: number,
  viewport: Size,
  padding = 48,
): View {
  const all = extent(rects);
  if (all === undefined || viewport.width <= 0 || viewport.height <= 0) return DEFAULT_VIEW;
  const box = worldBox(all, cellHeight);
  const z = clampZoom(
    Math.min(
      1,
      (viewport.width - 2 * padding) / box.width,
      (viewport.height - 2 * padding) / box.height,
    ),
  );
  return {
    z,
    x: (viewport.width - box.width * z) / 2 - box.left * z,
    y: (viewport.height - box.height * z) / 2 - box.top * z,
  };
}

/** Centre one rect on screen at `z` (the pane list's "go to", FR-03.8). */
export function centreOn(rect: Rect, cellHeight: number, viewport: Size, z: number): View {
  const box = worldBox(rect, cellHeight);
  const zoom = clampZoom(z);
  return {
    z: zoom,
    x: viewport.width / 2 - (box.left + box.width / 2) * zoom,
    y: viewport.height / 2 - (box.top + box.height / 2) * zoom,
  };
}

/** The cell under the middle of the screen (where "Add pane" puts a new pane). */
export function centreCell(
  view: View,
  viewport: Size,
  cellHeight: number,
): { x: number; y: number } {
  return {
    x: (viewport.width / 2 - view.x) / view.z / BOARD.cellWidth,
    y: (viewport.height / 2 - view.y) / view.z / cellHeight,
  };
}

/** A drag of (dx, dy) screen px, in whole cells at this zoom. */
export function cellsMoved(
  dx: number,
  dy: number,
  z: number,
  cellHeight: number,
): { x: number; y: number } {
  return {
    x: Math.round(dx / z / BOARD.cellWidth),
    y: Math.round(dy / z / cellHeight),
  };
}

/** A resize by (dx, dy) screen px from the bottom-right corner, kept inside `bounds`. */
export function resized(
  rect: Rect,
  dx: number,
  dy: number,
  z: number,
  cellHeight: number,
  bounds: SizeBounds | undefined,
): Rect {
  const step = cellsMoved(dx, dy, z, cellHeight);
  const min = bounds?.min ?? [1, 1];
  const max = bounds?.max ?? [Infinity, Infinity];
  // OQ-28: a pane already outside newer bounds may keep its size.
  const lowW = Math.min(min[0], rect.w);
  const lowH = Math.min(min[1], rect.h);
  const highW = Math.max(max[0], rect.w);
  const highH = Math.max(max[1], rect.h);
  return {
    ...rect,
    w: Math.min(highW, Math.max(lowW, rect.w + step.x)),
    h: Math.min(highH, Math.max(lowH, rect.h + step.y)),
  };
}

/** Whether `rect` for `id` overlaps any other item. */
export function collides(
  items: readonly (Rect & { i: string })[],
  id: string,
  rect: Rect,
): boolean {
  return items.some((item) => item.i !== id && rectsOverlap(item, rect));
}

/** The panes wholly inside a section (FR-03.10: they move with it). */
export function insideSection<T extends Rect>(section: Rect, items: readonly T[]): T[] {
  return items.filter(
    (r) =>
      r.x >= section.x &&
      r.y >= section.y &&
      r.x + r.w <= section.x + section.w &&
      r.y + r.h <= section.y + section.h,
  );
}

/** The dotted background (FR-03.1): one dot per cell corner, moving and scaling with the view. */
export function boardDots(view: View, cellHeight: number, editing: boolean) {
  const w = BOARD.cellWidth * view.z;
  const h = cellHeight * view.z;
  const colour = editing ? 'var(--color-grid-dot-strong)' : 'var(--color-grid-dot)';
  const r = Math.max(0.6, Math.min(1, view.z));
  return {
    backgroundImage: `radial-gradient(circle, ${colour} ${String(r)}px, transparent ${String(r + 0.5)}px)`,
    backgroundSize: `${String(w)}px ${String(h)}px`,
    backgroundPosition: `${String(view.x - w / 2)}px ${String(view.y - h / 2)}px`,
  };
}

export interface MapGeometry {
  scale: number;
  /** Map px of each rect, and of the screen's view. */
  boxes: PxBox[];
  view: PxBox;
  /** World px at the map's top-left. */
  origin: { left: number; top: number };
}

/** The map of the board (FR-03.8): every pane and the screen, scaled into `size`. */
export function mapGeometry(
  rects: readonly Rect[],
  cellHeight: number,
  view: View,
  viewport: Size,
  size: Size,
): MapGeometry {
  const screen = visibleWorld(view, viewport);
  const boxes = rects.map((r) => worldBox(r, cellHeight));
  const all = [...boxes, screen];
  const left = Math.min(...all.map((b) => b.left));
  const top = Math.min(...all.map((b) => b.top));
  const right = Math.max(...all.map((b) => b.left + b.width));
  const bottom = Math.max(...all.map((b) => b.top + b.height));
  const scale = Math.min(size.width / (right - left), size.height / (bottom - top));
  const toMap = (b: PxBox): PxBox => ({
    left: (b.left - left) * scale,
    top: (b.top - top) * scale,
    width: b.width * scale,
    height: b.height * scale,
  });
  return { scale, boxes: boxes.map(toMap), view: toMap(screen), origin: { left, top } };
}

/** A click on the map at (mx, my) map px: the view centred on that world point. */
export function viewFromMap(
  map: MapGeometry,
  mx: number,
  my: number,
  view: View,
  viewport: Size,
): View {
  const wx = map.origin.left + mx / map.scale;
  const wy = map.origin.top + my / map.scale;
  return { z: view.z, x: viewport.width / 2 - wx * view.z, y: viewport.height / 2 - wy * view.z };
}

const VIEW_KEY = (canvasId: string) => `dotpane.board.${canvasId}`;

/** FR-03.8: the view per board, remembered on this device. Bad or missing data: undefined. */
export function loadView(
  storage: Pick<Storage, 'getItem'> | undefined,
  canvasId: string,
): View | undefined {
  try {
    const raw = storage?.getItem(VIEW_KEY(canvasId));
    if (raw === null || raw === undefined) return undefined;
    const value = JSON.parse(raw) as Partial<View>;
    const { z, x, y } = value;
    if (typeof z !== 'number' || typeof x !== 'number' || typeof y !== 'number') return undefined;
    if (![z, x, y].every(Number.isFinite)) return undefined;
    return { z: clampZoom(z), x, y };
  } catch {
    return undefined;
  }
}

export function saveView(
  storage: Pick<Storage, 'setItem'> | undefined,
  canvasId: string,
  view: View,
): void {
  try {
    storage?.setItem(VIEW_KEY(canvasId), JSON.stringify(view));
  } catch {
    // Private windows and full storage: the view just isn't remembered.
  }
}

/**
 * A selection box dragged on screen from (ax, ay) to (bx, by), board px: the ids of the panes it
 * touches (FR-03.12).
 */
export function inMarquee(
  items: readonly (Rect & { i: string })[],
  view: View,
  cellHeight: number,
  a: { x: number; y: number },
  b: { x: number; y: number },
): string[] {
  const box: PxBox = {
    left: (Math.min(a.x, b.x) - view.x) / view.z,
    top: (Math.min(a.y, b.y) - view.y) / view.z,
    width: Math.abs(a.x - b.x) / view.z,
    height: Math.abs(a.y - b.y) / view.z,
  };
  return items.filter((item) => boxesTouch(worldBox(item, cellHeight), box)).map((i) => i.i);
}

/** Line up the chosen panes' top or left edges with the topmost or leftmost one (FR-03.12). */
export function aligned<T extends Rect & { i: string }>(
  items: readonly T[],
  ids: ReadonlySet<string>,
  edge: 'top' | 'left',
): T[] {
  const chosen = items.filter((i) => ids.has(i.i));
  if (chosen.length === 0) return [...items];
  const to = Math.min(...chosen.map((i) => (edge === 'top' ? i.y : i.x)));
  return items.map((i) =>
    ids.has(i.i) ? { ...i, ...(edge === 'top' ? { y: to } : { x: to }) } : i,
  );
}

/** Whether any two items overlap (positive area). */
export function anyOverlap(items: readonly (Rect & { i: string })[]): boolean {
  return items.some((item) => collides(items, item.i, item));
}

/** A section around some panes, one cell clear of them on every side (FR-03.12). */
export function sectionAround(rects: readonly Rect[]): Rect | undefined {
  const all = extent(rects);
  return all === undefined ? undefined : { x: all.x - 1, y: all.y - 1, w: all.w + 2, h: all.h + 2 };
}
