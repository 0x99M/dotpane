// Server-side layout rules (FR-03.3, FR-05.1, TDD §4, OQ-28). The geometry itself comes from
// @dotpane/shared (validateLayout, firstFreeSpot), so the web's grid and the api agree.
import {
  BOARD,
  GRID,
  type LayoutItem,
  MANIFEST,
  type Manifest,
  type Rect,
  type SizeBounds,
  firstFreeSpot,
  nearestFreeSpot,
  rectsOverlap,
  validateLayout,
} from '@dotpane/shared';

import type { FieldError } from '../http/problem.ts';

export interface PaneSize extends SizeBounds {
  default: readonly [number, number];
}

/** A manifest's size with TDD §7 / OQ-57 defaults applied. */
export function paneSizeOf(manifest: Pick<Manifest, 'size'>): PaneSize {
  return {
    default: manifest.size.default,
    min: manifest.size.min ?? [1, 1],
    max: manifest.size.max ?? [MANIFEST.maxWidth, MANIFEST.maxHeight],
  };
}

export interface PlacedInstance extends Rect {
  id: string;
  /** Size limits of the instance's effective version. */
  bounds: SizeBounds;
}

export type LayoutCheck =
  | { ok: true }
  | { ok: false; code: 'LAYOUT_CONFLICT'; detail: string }
  | { ok: false; code: 'LAYOUT_INVALID'; errors: FieldError[] };

/**
 * PUT /canvases/:id/layout. The items must be exactly the canvas's instances (else
 * LAYOUT_CONFLICT: the client's view is stale). Then bounds, overlap, and the manifest's min/max
 * for items whose size changed (OQ-28).
 */
export function checkLayout(
  current: readonly PlacedInstance[],
  items: readonly LayoutItem[],
  /** null: a board, with no edges (FR-03.7). */
  columns: number | null,
): LayoutCheck {
  const known = new Set(current.map((c) => c.id));
  const listed = new Set(items.map((i) => i.instanceId));
  if (
    listed.size !== items.length ||
    listed.size !== known.size ||
    items.some((i) => !known.has(i.instanceId))
  ) {
    return {
      ok: false,
      code: 'LAYOUT_CONFLICT',
      detail: 'The layout must list every pane on the canvas exactly once. Reload the canvas.',
    };
  }
  const bounds = new Map(current.map((c) => [c.id, c.bounds]));
  const sizes = new Map(current.map((c) => [c.id, `${String(c.w)}x${String(c.h)}`]));
  const index = new Map(items.map((item, n) => [item.instanceId, n]));
  const issues = validateLayout(items, {
    columns,
    sizeBounds: (id) => bounds.get(id),
    sizeChanged: (item) => sizes.get(item.instanceId) !== `${String(item.w)}x${String(item.h)}`,
  });
  if (issues.length === 0) return { ok: true };
  return {
    ok: false,
    code: 'LAYOUT_INVALID',
    errors: issues.map((issue) => ({
      path: `items.${String(index.get(issue.instanceId))}`,
      message: issue.message,
    })),
  };
}

export interface RequestedPlacement {
  x?: number | undefined;
  y?: number | undefined;
  near?: { x: number; y: number } | undefined;
  w?: number | undefined;
  h?: number | undefined;
}

const outside = (path: string, columns: number): FieldError => ({
  path,
  message: `must fit within ${String(columns)} columns`,
});

export type Placement = { ok: true; rect: Rect } | { ok: false; errors: FieldError[] };

/**
 * POST /canvases/:id/instances. Size defaults to the manifest's default and must be within its
 * min/max. Without a position, the first free spot in reading order (FR-05.1; on a board, within
 * BOARD.placementColumns from 0, 0); with one, it must be inside the columns (a dashboard; a
 * board has no edges, FR-03.7) and must not overlap.
 */
export function placeInstance(
  existing: readonly Rect[],
  size: PaneSize,
  /** null: a board. */
  columns: number | null,
  requested: RequestedPlacement,
): Placement {
  const w = requested.w ?? size.default[0];
  const h = requested.h ?? size.default[1];
  const errors: FieldError[] = [];
  if (w < size.min[0] || h < size.min[1])
    errors.push({
      path: 'w',
      message: `minimum size is ${String(size.min[0])} × ${String(size.min[1])}`,
    });
  if (w > size.max[0] || h > size.max[1])
    errors.push({
      path: 'w',
      message: `maximum size is ${String(size.max[0])} × ${String(size.max[1])}`,
    });
  if (errors.length > 0) return { ok: false, errors };

  if (requested.x === undefined || requested.y === undefined) {
    // Rows are unbounded, so the only way not to fit is being wider than the canvas.
    if (columns === null && requested.near !== undefined)
      return { ok: true, rect: { ...nearestFreeSpot(existing, { w, h }, requested.near), w, h } };
    const across = columns ?? Math.max(BOARD.placementColumns, w);
    const spot = firstFreeSpot(existing, { w, h }, across);
    if (spot === null) return { ok: false, errors: [outside('w', across)] };
    return { ok: true, rect: { ...spot, w, h } };
  }
  const rect = { x: requested.x, y: requested.y, w, h };
  if (columns !== null && (rect.x < 0 || rect.y < 0 || rect.x + rect.w > columns))
    return { ok: false, errors: [outside('x', columns)] };
  if (
    Math.abs(rect.x) + rect.w > GRID.maxCoordinate ||
    Math.abs(rect.y) + rect.h > GRID.maxCoordinate
  )
    return { ok: false, errors: [{ path: 'x', message: 'too far from the middle of the board' }] };
  if (existing.some((r) => rectsOverlap(r, rect)))
    return { ok: false, errors: [{ path: 'x', message: 'overlaps another pane' }] };
  return { ok: true, rect };
}
