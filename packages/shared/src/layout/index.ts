// Grid layout rules (FR-03.3, TDD §4 server-side validation, OQ-28). Pure, shared by api and web.
import * as z from 'zod';

import { BOARD, GRID } from '../constants.ts';

/**
 * Coordinates are capped at GRID.maxCoordinate so they always fit Postgres `int`. x and y may be
 * negative here: a negative position is a layout rule (LAYOUT_INVALID from validateLayout), not
 * a malformed request.
 */
const Coordinate = z.int().min(-GRID.maxCoordinate).max(GRID.maxCoordinate);
export const LayoutItemSchema = z.strictObject({
  instanceId: z.uuid(),
  x: Coordinate,
  y: Coordinate,
  w: z.int().min(1).max(GRID.maxCoordinate),
  h: z.int().min(1).max(GRID.maxCoordinate),
});
export type LayoutItem = z.infer<typeof LayoutItemSchema>;

/** A named, coloured area on a board (FR-03.10). Panes don't belong to it; they sit inside it. */
export const SectionSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(BOARD.maxSectionNameLength),
  color: z.enum(BOARD.sectionColors),
  x: Coordinate,
  y: Coordinate,
  w: z.int().min(1).max(GRID.maxCoordinate),
  h: z.int().min(1).max(GRID.maxCoordinate),
});
export type Section = z.infer<typeof SectionSchema>;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SizeBounds {
  min: readonly [number, number];
  max: readonly [number, number];
}

export type LayoutIssueCode = 'duplicate' | 'out_of_bounds' | 'overlap' | 'too_small' | 'too_large';

export interface LayoutIssue {
  instanceId: string;
  code: LayoutIssueCode;
  message: string;
  /** For overlaps: the other instance. */
  other?: string;
}

export interface ValidateLayoutOptions {
  /** A dashboard's column count; null for a board, which has no edges (FR-03.7). */
  columns: number | null;
  /** Size bounds of each instance's effective manifest version. */
  sizeBounds?: (instanceId: string) => SizeBounds | undefined;
  /** OQ-28: only items whose w/h changed are checked against min/max. Omit to check all. */
  sizeChanged?: (item: LayoutItem) => boolean;
}

/** Positive-area intersection. Touching edges do not overlap. */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function validateLayout(
  items: readonly LayoutItem[],
  options: ValidateLayoutOptions,
): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.instanceId)) {
      issues.push({
        instanceId: item.instanceId,
        code: 'duplicate',
        message: 'instance listed twice',
      });
    }
    seen.add(item.instanceId);
    if (
      options.columns !== null &&
      (item.x < 0 || item.y < 0 || item.x + item.w > options.columns)
    ) {
      issues.push({
        instanceId: item.instanceId,
        code: 'out_of_bounds',
        message: `must fit within ${options.columns} columns`,
      });
    }
    const bounds = options.sizeBounds?.(item.instanceId);
    if (bounds !== undefined && (options.sizeChanged?.(item) ?? true)) {
      if (item.w < bounds.min[0] || item.h < bounds.min[1]) {
        issues.push({
          instanceId: item.instanceId,
          code: 'too_small',
          message: `minimum size is ${bounds.min[0]} × ${bounds.min[1]}`,
        });
      }
      if (item.w > bounds.max[0] || item.h > bounds.max[1]) {
        issues.push({
          instanceId: item.instanceId,
          code: 'too_large',
          message: `maximum size is ${bounds.max[0]} × ${bounds.max[1]}`,
        });
      }
    }
  }
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i];
      const b = items[j];
      if (
        a !== undefined &&
        b !== undefined &&
        a.instanceId !== b.instanceId &&
        rectsOverlap(a, b)
      ) {
        issues.push({
          instanceId: a.instanceId,
          code: 'overlap',
          message: 'overlaps another pane',
          other: b.instanceId,
        });
      }
    }
  }
  return issues;
}

/**
 * FR-05.1: the first position in reading order (y, then x) where a w × h pane fits without
 * overlapping. Rows are unbounded, so a spot always exists unless w > columns (→ null).
 */
export function firstFreeSpot(
  items: readonly Rect[],
  size: { w: number; h: number },
  columns: number,
): { x: number; y: number } | null {
  if (size.w > columns || size.w < 1 || size.h < 1) return null;
  const bottom = items.reduce((max, r) => Math.max(max, r.y + r.h), 0);
  for (let y = 0; y <= bottom; y += 1) {
    for (let x = 0; x + size.w <= columns; x += 1) {
      const candidate = { x, y, w: size.w, h: size.h };
      if (!items.some((r) => rectsOverlap(r, candidate))) return { x, y };
    }
  }
  /* c8 ignore next -- unreachable: y = bottom is always free */
  return { x: 0, y: bottom };
}

/**
 * FR-03.7: on a board, the free spot for a w × h pane nearest `around` (its centre goes there):
 * rings of cells outward from it, closest first. A spot always exists (the board has no edges)
 * within GRID.maxCoordinate.
 */
export function nearestFreeSpot(
  items: readonly Rect[],
  size: { w: number; h: number },
  around: { x: number; y: number },
): { x: number; y: number } {
  const limit = GRID.maxCoordinate;
  const clamp = (v: number, span: number) => Math.min(Math.max(v, -limit), limit - span);
  const start = {
    x: clamp(Math.round(around.x - size.w / 2), size.w),
    y: clamp(Math.round(around.y - size.h / 2), size.h),
  };
  const free = (x: number, y: number) =>
    !items.some((r) => rectsOverlap(r, { x, y, w: size.w, h: size.h }));
  const reach = items.reduce(
    (max, r) =>
      Math.max(max, Math.abs(r.x - start.x) + r.w + size.w, Math.abs(r.y - start.y) + r.h + size.h),
    0,
  );
  for (let ring = 0; ring <= reach; ring += 1) {
    let best: { x: number; y: number; d: number } | undefined;
    for (let dy = -ring; dy <= ring; dy += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const x = clamp(start.x + dx, size.w);
        const y = clamp(start.y + dy, size.h);
        const d = dx * dx + dy * dy;
        if ((best === undefined || d < best.d) && free(x, y)) best = { x, y, d };
      }
    }
    if (best !== undefined) return { x: best.x, y: best.y };
  }
  /* c8 ignore next -- unreachable: one ring past every pane is free */
  return start;
}

/** FR-03.5: reading order for the stacked mobile view (y, then x). */
export function readingOrder<T extends Rect>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x);
}
