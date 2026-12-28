// Grid math for the canvas (FR-03.1, FR-03.3, TC-LY-012). Positions are always cells; pixels are
// derived from the container width. Cells touch (no gutter in the grid itself), so the dotted
// background tiles exactly `cellWidth × cellHeight` from the canvas origin; each pane card is
// inset inside its cell box instead, which leaves an even gap between neighbours.
import {
  firstFreeSpot,
  type FrameSize,
  type LayoutItem,
  type Manifest,
  type Rect,
  type SizeBounds,
} from '@dotpane/shared';
import { MANIFEST } from '@dotpane/shared/constants';

/**
 * Space between a cell box's edge and the pane's frame, in px (half the gap between cards): the
 * `p-1.5` around every pane card. Nothing else stands between a cell and its pane since the
 * name bar and the card's border went (OQ-116, screen 4).
 */
export const CARD_INSET = 6;

export interface GridDims {
  columns: number;
  width: number;
  cellWidth: number;
  cellHeight: number;
}

export function gridDims(width: number, columns: number, cellHeight: number): GridDims {
  return { columns, width, cellWidth: width / columns, cellHeight };
}

export interface PxBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function cellsToPx(rect: Rect, dims: GridDims): PxBox {
  return {
    left: rect.x * dims.cellWidth,
    top: rect.y * dims.cellHeight,
    width: rect.w * dims.cellWidth,
    height: rect.h * dims.cellHeight,
  };
}

/** The nearest cells for a pixel box, at least 1×1 and inside the columns. */
export function pxToCells(box: PxBox, dims: GridDims): Rect {
  const w = Math.min(Math.max(Math.round(box.width / dims.cellWidth), 1), dims.columns);
  const h = Math.max(Math.round(box.height / dims.cellHeight), 1);
  const x = Math.min(Math.max(Math.round(box.left / dims.cellWidth), 0), dims.columns - w);
  const y = Math.max(Math.round(box.top / dims.cellHeight), 0);
  return { x, y, w, h };
}

/**
 * What the pane sees through `dash.onResize`: its cells and its frame's pixel size, which is the
 * cell box less the inset on each side.
 */
export function frameSize(rect: Pick<Rect, 'w' | 'h'>, dims: GridDims): FrameSize {
  const inset = 2 * CARD_INSET;
  return {
    cols: rect.w,
    rows: rect.h,
    width: Math.max(Math.floor(rect.w * dims.cellWidth - inset), 0),
    height: Math.max(Math.floor(rect.h * dims.cellHeight - inset), 0),
  };
}

/**
 * The dotted background (FR-03.1): one dot per cell corner. The gradient draws a dot in the
 * centre of each tile, so the tiles are shifted by half a cell to put the dots on the corners.
 */
export function dotBackground(dims: GridDims, editing: boolean) {
  const colour = editing ? 'var(--color-grid-dot-strong)' : 'var(--color-grid-dot)';
  return {
    backgroundImage: `radial-gradient(circle, ${colour} 1px, transparent 1.5px)`,
    backgroundSize: `${String(dims.cellWidth)}px ${String(dims.cellHeight)}px`,
    backgroundPosition: `${String(-dims.cellWidth / 2)}px ${String(-dims.cellHeight / 2)}px`,
  };
}

/** A manifest's size bounds, with the schema's defaults filled in. */
export function sizeBounds(manifest: Pick<Manifest, 'size'>): SizeBounds {
  return {
    min: manifest.size.min ?? [1, 1],
    max: manifest.size.max ?? [MANIFEST.maxWidth, MANIFEST.maxHeight],
  };
}

/** The item shape react-grid-layout takes (`i` is the instance id). */
export interface GridItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
}

export function toGridItems(
  instances: readonly (Rect & { id: string })[],
  bounds: (instanceId: string) => SizeBounds | undefined,
): GridItem[] {
  return instances.map((instance) => {
    const item: GridItem = {
      i: instance.id,
      x: instance.x,
      y: instance.y,
      w: instance.w,
      h: instance.h,
    };
    const b = bounds(instance.id);
    if (b === undefined) return item;
    // An item that is already outside newer bounds keeps its size (OQ-28): bounds never shrink
    // below or grow above what it has now.
    return {
      ...item,
      minW: Math.min(b.min[0], instance.w),
      minH: Math.min(b.min[1], instance.h),
      maxW: Math.max(b.max[0], instance.w),
      maxH: Math.max(b.max[1], instance.h),
    };
  });
}

/** The PUT /layout items for a grid layout. */
export function toLayoutItems(
  items: readonly Pick<GridItem, 'i' | 'x' | 'y' | 'w' | 'h'>[],
): LayoutItem[] {
  return items.map(({ i, x, y, w, h }) => ({ instanceId: i, x, y, w, h }));
}

/** Whether two layouts place the same ids at the same cells (order doesn't matter). */
export function sameLayout(
  a: readonly Pick<GridItem, 'i' | 'x' | 'y' | 'w' | 'h'>[],
  b: readonly Pick<GridItem, 'i' | 'x' | 'y' | 'w' | 'h'>[],
): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(b.map((item) => [item.i, item]));
  return a.every((item) => {
    const other = byId.get(item.i);
    return other?.x === item.x && other.y === item.y && other.w === item.w && other.h === item.h;
  });
}

/** Where a w × h pane would land (FR-05.1): the same search the api runs (shared). */
export function placement(
  items: readonly Rect[],
  size: { w: number; h: number },
  columns: number,
): { x: number; y: number } | null {
  return firstFreeSpot(items, size, columns);
}

/**
 * The edges of other panes that a moving pane's place lines up with (OQ-132): columns for the
 * upright lines, rows for the level ones. An edge is a pane's left, right, top or bottom.
 */
export function alignedEdges(
  rect: Rect,
  others: readonly Rect[],
): { columns: number[]; rows: number[] } {
  const columns = new Set<number>();
  const rows = new Set<number>();
  for (const other of others) {
    for (const x of [rect.x, rect.x + rect.w])
      if (x === other.x || x === other.x + other.w) columns.add(x);
    for (const y of [rect.y, rect.y + rect.h])
      if (y === other.y || y === other.y + other.h) rows.add(y);
  }
  return { columns: [...columns].sort((a, b) => a - b), rows: [...rows].sort((a, b) => a - b) };
}

export type SizeName = 'small' | 'medium' | 'large';

/**
 * A pane's three quick sizes (OQ-132), from its manifest: Medium is the size it was written for,
 * Small about two thirds of it and Large one and a half times, each kept inside the manifest's
 * own smallest and largest and inside the canvas's columns.
 */
export function quickSizes(
  size: Pick<Manifest, 'size'>['size'],
  columns: number | null,
): Record<SizeName, { w: number; h: number }> {
  const { min, max } = sizeBounds({ size });
  const fit = (w: number, h: number) => ({
    w: Math.min(Math.max(w, min[0]), max[0], columns ?? Infinity),
    h: Math.min(Math.max(h, min[1]), max[1]),
  });
  const [w, h] = size.default;
  return {
    small: fit(Math.floor((w * 2) / 3), Math.floor((h * 2) / 3)),
    medium: fit(w, h),
    large: fit(Math.ceil(w * 1.5), Math.ceil(h * 1.5)),
  };
}

/** What a key does to the chosen pane while editing (OQ-132). */
export type PaneKey =
  | { do: 'move'; dx: number; dy: number }
  | { do: 'resize'; dw: number; dh: number }
  | { do: 'duplicate' }
  | { do: 'remove' }
  | { do: 'let-go' };

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Arrows move by one cell and Shift + arrows resize by one; D duplicates, Delete or Backspace
 * removes (after the usual question), Escape lets go. With Ctrl, Alt or the command key held,
 * the key is the browser's.
 */
export function paneKey(e: {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): PaneKey | undefined {
  if (e.altKey || e.ctrlKey || e.metaKey) return undefined;
  const arrow = ARROWS[e.key];
  if (arrow !== undefined)
    return e.shiftKey
      ? { do: 'resize', dw: arrow[0], dh: arrow[1] }
      : { do: 'move', dx: arrow[0], dy: arrow[1] };
  if (e.shiftKey) return undefined;
  if (e.key === 'd' || e.key === 'D') return { do: 'duplicate' };
  if (e.key === 'Delete' || e.key === 'Backspace') return { do: 'remove' };
  if (e.key === 'Escape') return { do: 'let-go' };
  return undefined;
}
