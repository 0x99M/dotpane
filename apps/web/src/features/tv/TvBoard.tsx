'use client';
// TV mode's board (FR-18.1): every pane placed as on the canvas, scaled to fill the screen and
// centred on it.
import type { FrameSize, Rect } from '@dotpane/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { cellsToPx, frameSize } from '../canvas/grid.ts';
import { fitCanvas } from './fit.ts';

export interface TvBoardProps<T extends Rect & { id: string }> {
  kind: 'dashboard' | 'board';
  columns: number;
  cellHeight: number;
  instances: readonly T[];
  renderCard: (instance: T, size: FrameSize) => ReactNode;
}

/** The element's size in px, kept current (0 × 0 until measured). */
function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect;
      if (box !== undefined)
        setSize({ width: Math.floor(box.width), height: Math.floor(box.height) });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return size;
}

export function TvBoard<T extends Rect & { id: string }>({
  kind,
  columns,
  cellHeight,
  instances,
  renderCard,
}: TvBoardProps<T>) {
  const box = useRef<HTMLDivElement>(null);
  const viewport = useSize(box);
  const fit = fitCanvas({ kind, columns, cellHeight, rects: instances, viewport });
  return (
    <div ref={box} className="absolute inset-0 overflow-hidden" data-testid="tv-board">
      {viewport.width > 0 && (
        <div
          className="absolute origin-top-left"
          style={{
            left: fit.position.left,
            top: fit.position.top,
            width: fit.content.width,
            height: fit.content.height,
            transform: `scale(${String(fit.scale)})`,
          }}
          data-scale={fit.scale}
        >
          {instances.map((instance) => (
            <div
              key={instance.id}
              className="absolute"
              style={cellsToPx(
                { ...instance, x: instance.x - fit.offset.x, y: instance.y - fit.offset.y },
                fit.dims,
              )}
            >
              {renderCard(instance, frameSize(instance, fit.dims))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
