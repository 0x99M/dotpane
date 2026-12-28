'use client';
// Dashboard or Board (FR-03.7): two radio cards with a small drawing each (OQ-116, screen 6),
// on the first-canvas page and in New canvas. Canvas settings shows them `compact` (OQ-122):
// one slim row, with the chosen kind's line under it; New canvas does under 640px (OQ-123).
import type { CanvasKind } from '@dotpane/shared';

import { useId } from 'react';

import { useMediaQuery } from '../../lib/dom-hooks.ts';
import { cx } from '../ui/cx.ts';

export const KIND_TEXT: Record<CanvasKind, { name: string; description: string }> = {
  dashboard: {
    name: 'Dashboard',
    description: 'A grid that fits your screen. Panes line up in columns and stack on a phone.',
  },
  board: {
    name: 'Board',
    description:
      'An endless dotted canvas. Put panes anywhere, group them in sections, zoom out to see everything.',
  },
};

const KINDS = ['dashboard', 'board'] as const;

/** Under Tailwind's `sm`: a dialog is then too narrow for two cards side by side. */
export const NARROW_DIALOG = '(max-width: 639.98px)';

/** A small drawing of each kind: panes packed in columns, or scattered with room around them. */
export function KindDrawing({ kind, small = false }: { kind: CanvasKind; small?: boolean }) {
  const panes =
    kind === 'dashboard'
      ? [
          [4, 4, 34, 18],
          [42, 4, 34, 18],
          [80, 4, 36, 18],
          [4, 26, 72, 18],
          [80, 26, 36, 18],
        ]
      : [
          [8, 6, 26, 14],
          [52, 2, 22, 12],
          [86, 14, 28, 16],
          [30, 28, 30, 14],
        ];
  return (
    <svg
      viewBox="0 0 120 48"
      aria-hidden="true"
      className={
        small
          ? 'h-9 w-[60px] shrink-0 rounded-[8px] bg-surface-muted'
          : 'mb-1 h-12 w-full rounded-row bg-surface-muted'
      }
    >
      {panes.map(([x, y, w, h]) => (
        <rect
          key={`${String(x)}-${String(y)}`}
          x={x}
          y={y}
          width={w}
          height={h}
          rx="3"
          className="fill-surface stroke-border-strong"
          strokeWidth="1"
        />
      ))}
    </svg>
  );
}

export function KindPicker({
  value,
  onChange,
  compact = false,
}: {
  value: CanvasKind;
  onChange: (kind: CanvasKind) => void;
  /**
   * One slim row and the chosen kind's line: always, where the kind is one setting among several
   * (Canvas settings), or `'narrow'` for only under 640px, where two tall cards would stack.
   */
  compact?: boolean | 'narrow';
}) {
  const id = useId();
  const narrow = useMediaQuery(NARROW_DIALOG);
  if (compact === true || (compact === 'narrow' && narrow))
    return (
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-[13px] font-bold">Kind</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {KINDS.map((kind) => (
            <label
              key={kind}
              className={cx(
                'flex h-[60px] cursor-pointer items-center gap-3 rounded-control border-2 pr-3.5 pl-3',
                value === kind ? 'border-text' : 'border-border',
              )}
            >
              <KindDrawing kind={kind} small />
              <span className="flex-1 text-sm font-extrabold">{KIND_TEXT[kind].name}</span>
              <input
                type="radio"
                name="canvas-kind"
                value={kind}
                checked={value === kind}
                onChange={() => {
                  onChange(kind);
                }}
                className="h-[18px] w-[18px] accent-text"
                aria-label={KIND_TEXT[kind].name}
                aria-describedby={`${id}-${kind}`}
              />
            </label>
          ))}
        </div>
        {/* Each radio is described by its own line; only the chosen kind's is on screen. */}
        {KINDS.map((kind) => (
          <p
            key={kind}
            id={`${id}-${kind}`}
            hidden={value !== kind}
            className="text-[13px] text-muted"
          >
            {KIND_TEXT[kind].description}
          </p>
        ))}
      </fieldset>
    );
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-bold">Kind</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {KINDS.map((kind) => (
          <label
            key={kind}
            className={cx(
              'flex cursor-pointer flex-col gap-1 rounded-control border-2 p-3',
              value === kind ? 'border-text' : 'border-border',
            )}
          >
            <KindDrawing kind={kind} />
            <span className="flex items-center gap-2 text-sm font-extrabold">
              <input
                type="radio"
                name="canvas-kind"
                value={kind}
                checked={value === kind}
                onChange={() => {
                  onChange(kind);
                }}
                className="accent-text"
                aria-label={KIND_TEXT[kind].name}
                aria-describedby={`${id}-${kind}`}
              />
              {KIND_TEXT[kind].name}
            </span>
            <span id={`${id}-${kind}`} className="text-xs text-muted">
              {KIND_TEXT[kind].description}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
