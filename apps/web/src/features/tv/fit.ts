// TV mode (FR-18.1; OQ-116, screen 8): the whole canvas on one screen, no scrolling, and as large
// as the screen allows. Panes are laid out at their usual size and the board is scaled to fit:
// down when it is larger than the screen, up when it is smaller, and centred. A dashboard still
// fills the width once scaled: its cells widen (or narrow) by as much as the scale changes them.
import type { Rect } from '@dotpane/shared';
import { BOARD } from '@dotpane/shared/constants';

import type { GridDims } from '../canvas/grid.ts';

export interface FitInput {
  kind: 'dashboard' | 'board';
  columns: number;
  cellHeight: number;
  rects: readonly Rect[];
  viewport: { width: number; height: number };
}

export interface Fit {
  /** The grid to lay panes out on, before scaling. */
  dims: GridDims;
  /** CSS scale applied to the whole board. */
  scale: number;
  /** Subtracted from every placement (a board's panes may sit left of or above 0). */
  offset: { x: number; y: number };
  /** The board's size before scaling, in px. */
  content: { width: number; height: number };
  /** Where the scaled board sits so it is centred on the screen, in px. */
  position: { left: number; top: number };
}

/**
 * Scaled up, a dashboard is laid out as on a narrower screen and enlarged. Narrower than this
 * and its panes would be squeezed past what a dashboard is drawn for.
 */
export const TV_MIN_LAYOUT_WIDTH = 960;
/** A board is enlarged at most this much: a single small pane isn't blown up to a whole wall. */
export const TV_MAX_BOARD_SCALE = 4;

export function fitCanvas({ kind, columns, cellHeight, rects, viewport }: FitInput): Fit {
  const board = kind === 'board';
  const minX = board ? Math.min(0, ...rects.map((r) => r.x)) : 0;
  const minY = board ? Math.min(0, ...rects.map((r) => r.y)) : 0;
  const cols = board ? Math.max(1, ...rects.map((r) => r.x - minX + r.w)) : columns;
  const rows = Math.max(1, ...rects.map((r) => r.y - minY + r.h));
  const vw = Math.max(viewport.width, 1);
  const vh = Math.max(viewport.height, 1);
  const naturalCell = board ? BOARD.cellWidth : vw / columns;
  const height = rows * cellHeight;
  const most = board ? TV_MAX_BOARD_SCALE : Math.max(1, vw / TV_MIN_LAYOUT_WIDTH);
  // A dashboard always fills the width, so only its height decides; a board must fit both ways.
  const scale = board
    ? Math.min(most, vw / (cols * naturalCell), vh / height)
    : Math.min(most, vh / height);
  const cellWidth = board ? BOARD.cellWidth : vw / scale / columns;
  const content = { width: cols * cellWidth, height };
  return {
    dims: { columns: board ? 0 : columns, width: content.width, cellWidth, cellHeight },
    scale,
    offset: { x: minX, y: minY },
    content,
    position: {
      left: Math.max(0, (vw - content.width * scale) / 2),
      top: Math.max(0, (vh - content.height * scale) / 2),
    },
  };
}
