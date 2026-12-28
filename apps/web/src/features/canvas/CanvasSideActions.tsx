'use client';
// OQ-141: a dashboard's name and actions in the side menu, where its top bar's were. The same
// controls under the same names: Edit (while editing, the View / Edit switch), Add pane and
// Canvas settings while editing, Share and TV mode. With the menu collapsed they are icons named
// on hover, and the name is left out: there is no room for it.
import Link from 'next/link';
import type { ReactNode } from 'react';

import { cx } from '../../components/ui/cx.ts';
import { Icon, type IconName } from '../../components/ui/Icon.tsx';

export interface CanvasSideActionsProps {
  /** The canvas's name, which can be renamed in place. */
  title: ReactNode;
  collapsed: boolean;
  mode: 'view' | 'edit';
  onMode: (mode: 'view' | 'edit') => void;
  status: string;
  canShare: boolean;
  onShare: () => void;
  tvHref: string;
  onAdd: () => void;
  onSettings: () => void;
}

const RAIL =
  'group relative flex h-11 w-11 items-center justify-center rounded-row hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent';
const LEAD = 'grid h-7 w-7 place-items-center rounded-pill';
const ICON =
  'group relative grid h-10 w-10 shrink-0 place-items-center rounded-pill text-text hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent';

/** The name beside a collapsed icon, on hover and on keyboard focus. */
function Tip({ children }: { children: string }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 left-14 z-10 -translate-y-1/2 rounded-[8px] bg-text px-2.5 py-2 text-xs leading-none font-semibold whitespace-nowrap text-on-dark opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

/** The name under an icon in the open menu, on hover and on keyboard focus. */
function Under({ children }: { children: string }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-full left-1/2 z-20 mt-1.5 -translate-x-1/2 rounded-[8px] bg-text px-2.5 py-2 text-xs leading-none font-semibold whitespace-nowrap text-on-dark opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

const MODES = [
  ['view', 'View', 'eye'],
  ['edit', 'Edit', 'pencil'],
] as const satisfies readonly (readonly ['view' | 'edit', string, IconName])[];

export function CanvasSideActions({
  title,
  collapsed,
  mode,
  onMode,
  status,
  canShare,
  onShare,
  tvHref,
  onAdd,
  onSettings,
}: CanvasSideActionsProps) {
  const editing = mode === 'edit';

  if (collapsed)
    return (
      <section
        aria-label="This canvas"
        className="mt-1 flex flex-col items-center gap-1 border-t border-border pt-2"
      >
        {editing ? (
          <div role="group" aria-label="Mode" className="flex flex-col items-center gap-1">
            {MODES.map(([m, label, icon]) => (
              <button
                key={m}
                type="button"
                aria-label={label}
                aria-pressed={mode === m}
                onClick={() => {
                  onMode(m);
                }}
                className={RAIL}
              >
                <span className={cx(LEAD, mode === m && 'bg-text text-on-dark')}>
                  <Icon name={icon} strokeWidth={1.9} />
                </span>
                <Tip>{label}</Tip>
              </button>
            ))}
          </div>
        ) : (
          <button
            type="button"
            aria-label="Edit"
            onClick={() => {
              onMode('edit');
            }}
            className={RAIL}
          >
            <span className={cx(LEAD, 'bg-accent text-on-accent')}>
              <Icon name="pencil" strokeWidth={1.9} />
            </span>
            <Tip>Edit</Tip>
          </button>
        )}
        {editing && (
          <>
            <button type="button" aria-label="Add pane" onClick={onAdd} className={RAIL}>
              <span className={cx(LEAD, 'bg-accent text-on-accent')}>
                <Icon name="plus" strokeWidth={2.2} />
              </span>
              <Tip>Add pane</Tip>
            </button>
            <button
              type="button"
              aria-label="Canvas settings"
              onClick={onSettings}
              className={RAIL}
            >
              <Icon name="sliders" size={20} strokeWidth={1.8} />
              <Tip>Canvas settings</Tip>
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="Share"
          disabled={!canShare}
          onClick={onShare}
          className={RAIL}
        >
          <Icon name="share" size={20} strokeWidth={1.8} />
          <Tip>Share</Tip>
        </button>
        <Link href={tvHref} aria-label="TV mode" className={RAIL}>
          <Icon name="tv" size={20} strokeWidth={1.8} />
          <Tip>TV mode</Tip>
        </Link>
        {editing && status !== '' && (
          <span className="text-[10px] leading-tight font-semibold text-muted">{status}</span>
        )}
      </section>
    );

  // Open: the name, then one row, so the list of canvases under it keeps its room. Viewing, it is
  // the pill the bar had (Share, TV mode, Edit); editing, the switch and then Add pane with the rest.
  const share = (
    <button
      type="button"
      aria-label="Share"
      disabled={!canShare}
      onClick={onShare}
      className={ICON}
    >
      <Icon name="share" size={18} strokeWidth={1.9} />
      <Under>Share</Under>
    </button>
  );
  const tv = (
    <Link href={tvHref} aria-label="TV mode" className={ICON}>
      <Icon name="tv" size={18} strokeWidth={1.9} />
      <Under>TV mode</Under>
    </Link>
  );
  return (
    <section
      aria-label="This canvas"
      className="mt-2 flex flex-col gap-1.5 border-t border-border px-1 pt-2 pb-1"
    >
      <div className="flex min-h-9 items-center justify-between gap-2 px-1.5">
        <div className="min-w-0 text-[15px] leading-tight font-extrabold tracking-[-0.02em] break-words">
          {title}
        </div>
        {editing && status !== '' && (
          <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-muted">
            {status === 'Saved' && <Icon name="check" size={14} strokeWidth={2.2} />}
            {status}
          </span>
        )}
      </div>
      {editing ? (
        <>
          <div role="group" aria-label="Mode" className="flex rounded-pill bg-surface-muted p-1">
            {MODES.map(([m, label, icon]) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  onMode(m);
                }}
                className={cx(
                  'flex h-9 flex-1 items-center justify-center gap-1.5 rounded-pill text-[13px] font-bold',
                  mode === m ? 'bg-text text-on-dark' : 'text-muted hover:text-text',
                )}
              >
                <Icon name={icon} strokeWidth={1.9} />
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onAdd}
              className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-pill bg-accent px-3 text-[13px] font-bold text-on-accent hover:bg-accent-hover"
            >
              <Icon name="plus" strokeWidth={2.2} />
              Add pane
            </button>
            <button
              type="button"
              aria-label="Canvas settings"
              onClick={onSettings}
              className={ICON}
            >
              <Icon name="sliders" size={18} strokeWidth={1.9} />
              <Under>Canvas settings</Under>
            </button>
            {share}
            {tv}
          </div>
        </>
      ) : (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onMode('edit');
            }}
            className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-pill bg-surface-muted px-3 text-[13px] font-bold hover:bg-border"
          >
            <Icon name="pencil" strokeWidth={1.9} />
            Edit
          </button>
          {share}
          {tv}
        </div>
      )}
    </section>
  );
}
