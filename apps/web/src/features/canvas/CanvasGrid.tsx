'use client';
// The desktop canvas (FR-03.1–FR-03.3): react-grid-layout with free placement (no compaction),
// collisions prevented, cells touching so the dotted background lines up with them, and a size
// badge ("4 × 6") while a pane is dragged or resized. Changes are reported once, on drop.
// While editing (OQ-132): a pane can be chosen, and its tools float over it; a moving pane lifts,
// its landing place is drawn in lime with lines along the edges it meets, and the rest fade back.
import 'react-grid-layout/css/styles.css';

import ReactGridLayout, { getCompactor, type Layout, type LayoutItem } from 'react-grid-layout';
import { type ReactNode, useState } from 'react';

import { cx } from '../../components/ui/cx.ts';
import {
  alignedEdges,
  cellsToPx,
  dotBackground,
  type GridDims,
  type GridItem,
  type PaneKey,
  paneKey,
} from './grid.ts';

/** No compaction, no overlap: panes stay where they are dropped (TASKS T-14). */
const FREE_PLACEMENT = getCompactor(null, false, true);

export interface CanvasGridProps {
  dims: GridDims;
  items: readonly GridItem[];
  editing: boolean;
  /** Called with the whole layout after a drag or resize ends. */
  onCommit: (items: GridItem[]) => void;
  renderItem: (id: string) => ReactNode;
  /** The chosen pane, if any, with its tools; `undefined` lets go of it (OQ-132). */
  chosenId?: string | undefined;
  onChoose?: (id: string | undefined) => void;
  toolbar?: ReactNode;
  /** A key pressed on a pane while editing. */
  onPaneKey?: (id: string, key: PaneKey) => void;
}

/** Every side and corner: only the chosen pane shows them all (styles/globals.css). */
const HANDLES = ['s', 'w', 'e', 'n', 'sw', 'nw', 'se', 'ne'] as const;
/** Room the tools need above a pane, in px; nearer the top than this, they go under it. */
const TOOLBAR_ROOM = 52;

function plain(layout: Layout): GridItem[] {
  return layout.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
}

/**
 * Drag/resize feedback: while moving, the target cells for the badge and a flag that stops
 * iframes from swallowing the pointer; on drop, one commit with the whole layout.
 */
export function useGridGestures(onCommit: (items: GridItem[]) => void) {
  const [badge, setBadge] = useState<LayoutItem | null>(null);
  const [moving, setMoving] = useState(false);
  const track = (
    _layout: Layout,
    _old: LayoutItem | null,
    item: LayoutItem | null,
    placeholder: LayoutItem | null,
  ) => {
    setMoving(true);
    setBadge(placeholder ?? item);
  };
  const stop = (layout: Layout) => {
    setMoving(false);
    setBadge(null);
    onCommit(plain(layout));
  };
  return { badge, moving, track, stop };
}

export function CanvasGrid({
  dims,
  items,
  editing,
  onCommit,
  renderItem,
  chosenId,
  onChoose,
  toolbar,
  onPaneKey,
}: CanvasGridProps) {
  const { badge, moving, track, stop } = useGridGestures(onCommit);

  const badgeBox = badge === null ? null : cellsToPx(badge, dims);
  const edges =
    badge === null
      ? null
      : alignedEdges(
          badge,
          items.filter((item) => item.i !== badge.i),
        );
  const chosen = editing ? items.find((item) => item.i === chosenId) : undefined;
  const chosenBox = chosen === undefined ? null : cellsToPx(chosen, dims);

  return (
    <div
      className={cx('relative min-h-full', moving && 'dp-moving [&_iframe]:pointer-events-none')}
      style={dotBackground(dims, editing)}
      data-testid="canvas-grid"
      onPointerDown={(e) => {
        // A press on the dots, not on a pane or its tools, lets go of the chosen pane.
        if (
          chosen !== undefined &&
          (e.target as Element).closest('.react-grid-item, [role="toolbar"]') === null
        )
          onChoose?.(undefined);
      }}
      onKeyDown={(e) => {
        if (!editing || onPaneKey === undefined) return;
        const target = e.target as HTMLElement;
        if (!target.classList.contains('dp-drag-handle')) return;
        const id = target.closest<HTMLElement>('[data-instance]')?.dataset['instance'];
        const key = paneKey(e);
        if (id === undefined || key === undefined) return;
        e.preventDefault();
        onPaneKey(id, key);
      }}
    >
      <ReactGridLayout
        width={dims.width}
        layout={items}
        gridConfig={{
          cols: dims.columns,
          rowHeight: dims.cellHeight,
          margin: [0, 0],
          containerPadding: [0, 0],
        }}
        dragConfig={{ enabled: editing, handle: '.dp-drag-handle', bounded: false }}
        resizeConfig={{ enabled: editing, handles: [...HANDLES] }}
        compactor={FREE_PLACEMENT}
        onDrag={track}
        onResize={track}
        onDragStop={stop}
        onResizeStop={stop}
      >
        {items.map((item) => (
          <div key={item.i} className={chosen?.i === item.i ? 'dp-chosen' : undefined}>
            {renderItem(item.i)}
          </div>
        ))}
      </ReactGridLayout>
      {edges?.columns.map((x) => (
        <span
          key={`x${String(x)}`}
          aria-hidden="true"
          className="dp-guide inset-y-0 w-0 border-l-[1.5px]"
          style={{ left: x * dims.cellWidth }}
        />
      ))}
      {edges?.rows.map((y) => (
        <span
          key={`y${String(y)}`}
          aria-hidden="true"
          className="dp-guide inset-x-0 h-0 border-t-[1.5px]"
          style={{ top: y * dims.cellHeight }}
        />
      ))}
      {badge !== null && badgeBox !== null && (
        <div
          className="pointer-events-none absolute z-20 flex items-center gap-1.5 rounded-pill bg-text px-2.5 py-1 text-xs whitespace-nowrap text-on-dark"
          style={{ left: badgeBox.left + 14, top: badgeBox.top + 14 }}
        >
          <span role="status" className="font-bold">
            {badge.w} × {badge.h}
          </span>
          {/* Counted from 1, as in a pane's options (OQ-130). */}
          <span className="text-on-dark-muted">
            · Column {badge.x + 1}, Row {badge.y + 1}
          </span>
        </div>
      )}
      {chosen !== undefined && chosenBox !== null && !moving && toolbar !== undefined && (
        <div
          className="absolute z-20"
          style={{
            top:
              chosenBox.top >= TOOLBAR_ROOM
                ? chosenBox.top - TOOLBAR_ROOM + 4
                : chosenBox.top + chosenBox.height + 4,
            // In the right half, the tools end at the pane's right edge, so they stay on screen.
            ...(chosenBox.left + chosenBox.width / 2 > dims.width / 2
              ? { right: dims.width - chosenBox.left - chosenBox.width + 6 }
              : { left: chosenBox.left + 6 }),
          }}
        >
          {toolbar}
        </div>
      )}
    </div>
  );
}
