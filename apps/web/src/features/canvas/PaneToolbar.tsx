'use client';
// The chosen pane's tools, floating over it while editing a dashboard (OQ-132;
// docs/design/app/revamp/EditSelect.dc.html): its name and size, three quick sizes, Duplicate,
// Options and Remove. Arranging stays on the canvas; everything else is in the pane's options.
import type { Rect } from '@dotpane/shared';

import { cx } from '../../components/ui/cx.ts';
import { Icon } from '../../components/ui/Icon.tsx';
import type { SizeName } from './grid.ts';

const SIZES: readonly { name: SizeName; letter: string; label: string }[] = [
  { name: 'small', letter: 'S', label: 'Small' },
  { name: 'medium', letter: 'M', label: 'Medium' },
  { name: 'large', letter: 'L', label: 'Large' },
];

const TOOL =
  'inline-flex h-8 items-center gap-1.5 rounded-pill px-2.5 text-xs font-bold hover:bg-on-dark/15 disabled:opacity-45';

export interface PaneToolbarProps {
  name: string;
  rect: Pick<Rect, 'w' | 'h'>;
  /** From the pane's manifest; absent until it has loaded. */
  sizes: Record<SizeName, { w: number; h: number }> | undefined;
  onSize: (size: { w: number; h: number }) => void;
  onDuplicate: () => void;
  duplicating: boolean;
  onOptions: () => void;
  onRemove: () => void;
}

export function PaneToolbar({
  name,
  rect,
  sizes,
  onSize,
  onDuplicate,
  duplicating,
  onOptions,
  onRemove,
}: PaneToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label={`Tools for ${name}`}
      className="flex h-11 items-center gap-1 rounded-pill bg-text py-0 pr-1.5 pl-4 whitespace-nowrap text-on-dark shadow-overlay"
    >
      <span className="max-w-40 truncate text-sm font-extrabold">{name}</span>
      <span className="mr-1.5 ml-1 text-xs font-bold text-on-dark-muted">
        {rect.w} × {rect.h}
      </span>
      {sizes !== undefined && (
        <div
          role="group"
          aria-label="Size"
          className="flex gap-0.5 rounded-pill bg-on-dark/12 p-[3px]"
        >
          {SIZES.map(({ name: size, letter, label }) => {
            const to = sizes[size];
            const now = to.w === rect.w && to.h === rect.h;
            return (
              <button
                key={size}
                type="button"
                aria-label={`${label}, ${String(to.w)} × ${String(to.h)}`}
                title={`${label}: ${String(to.w)} × ${String(to.h)}`}
                aria-pressed={now}
                onClick={() => {
                  if (!now) onSize(to);
                }}
                className={cx(
                  'grid h-[26px] w-[30px] place-items-center rounded-pill text-xs font-extrabold',
                  now ? 'bg-accent text-on-accent' : 'hover:bg-on-dark/15',
                )}
              >
                {letter}
              </button>
            );
          })}
        </div>
      )}
      <button type="button" className={TOOL} disabled={duplicating} onClick={onDuplicate}>
        <Icon name="copy" size={15} />
        Duplicate
      </button>
      <button type="button" className={TOOL} onClick={onOptions}>
        <Icon name="sliders" size={15} />
        Options
      </button>
      <button
        type="button"
        aria-label={`Remove ${name} from the canvas`}
        title="Remove from canvas"
        onClick={onRemove}
        className="grid h-8 w-8 place-items-center rounded-pill bg-danger text-on-dark hover:bg-danger-hover"
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  );
}

/** The keys that work on the chosen pane, shown along the bottom while one is chosen. */
export function PaneKeysHint({ notice }: { notice: string | undefined }) {
  const keys: readonly [string, string][] = [
    ['← ↑ ↓ →', 'move'],
    ['Shift + arrows', 'resize'],
    ['D', 'duplicate'],
    ['Del', 'remove'],
    ['Esc', 'done'],
  ];
  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-col items-center gap-2">
      <p
        role="status"
        className="empty:hidden rounded-pill bg-text px-3 py-1.5 text-xs font-bold text-on-dark"
      >
        {notice}
      </p>
      <p
        aria-label="Keys for the chosen pane"
        className="flex h-10 items-center gap-4 overflow-hidden rounded-pill bg-surface px-4 text-xs font-semibold whitespace-nowrap text-muted shadow-card"
      >
        {keys.map(([key, does]) => (
          <span key={key} className="flex items-center gap-1.5">
            <kbd className="rounded-[7px] bg-surface-muted px-1.5 py-0.5 font-sans text-[11px] font-extrabold text-text">
              {key}
            </kbd>
            {does}
          </span>
        ))}
      </p>
    </div>
  );
}
