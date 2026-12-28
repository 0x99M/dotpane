// W/H/X/Y edits from the settings panel (FR-05.2): the same rules the api applies to a layout
// save (shared validateLayout), checked before anything is sent.
import { type Rect, type SizeBounds, validateLayout } from '@dotpane/shared';

import { type GridItem, toLayoutItems } from './grid.ts';

export type { Rect };

/** `items` with instance `id` moved/resized to `rect`. */
export function withRect(items: readonly GridItem[], id: string, rect: Rect): GridItem[] {
  return items.map((item) => (item.i === id ? { ...item, ...rect } : item));
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Why `id` can't go to `rect`, as a sentence; undefined when it can. Size bounds are only
 * checked when the size changes (OQ-28).
 */
export function geometryError(
  items: readonly GridItem[],
  id: string,
  rect: Rect,
  /** null: a board, with no edges (FR-03.7). */
  columns: number | null,
  bounds: SizeBounds | undefined,
): string | undefined {
  const current = items.find((item) => item.i === id);
  if (current === undefined) return 'This pane is no longer on the canvas.';
  if (rect.w < 1 || rect.h < 1) return 'Width and height must be at least 1.';
  const next = toLayoutItems(withRect(items, id, rect));
  const issue = validateLayout(next, {
    columns,
    sizeBounds: (instanceId) => (instanceId === id ? bounds : undefined),
    sizeChanged: (item) => item.w !== current.w || item.h !== current.h,
  }).find((i) => i.instanceId === id || i.other === id);
  return issue === undefined ? undefined : `${capitalise(issue.message)}.`;
}
