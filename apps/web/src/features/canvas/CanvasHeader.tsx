'use client';
// The canvas's top bar (OQ-116, screen 4; UI-BASIC §3.2). While viewing it stays out of the way:
// the name and one small pill with Share, TV mode and Edit. Editing shows the rest: a quiet
// "Saved", the View / Edit switch, Share, TV mode and Canvas settings as icon buttons named on
// hover, and "Add pane" as the one lime button. On a phone there is no Edit: the name, Share,
// "+" and a "more" menu with TV mode and Canvas settings.
//
// OQ-141: a dashboard on a computer has no bar at all. Its name and the same actions are drawn in
// the side menu (`dock`), so the panes start at the top of the screen. A board keeps the bar, and
// so does any canvas on a phone or outside the app's shell, where there is no side menu to use.
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { useCanvasSlot } from '../../components/shell/canvas-slot.tsx';
import { useSidebarCollapsed } from '../../components/shell/collapsed.ts';
import { cx } from '../../components/ui/cx.ts';
import { Icon, type IconName } from '../../components/ui/Icon.tsx';
import { CanvasSideActions } from './CanvasSideActions.tsx';

const PILL = 'flex items-center gap-0.5 rounded-pill bg-surface px-1 shadow-card';
const ICON_BUTTON =
  'group relative grid place-items-center rounded-pill text-text hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45';
const MENU_ITEM =
  'flex h-11 cursor-pointer items-center gap-3 rounded-row px-2.5 text-sm outline-none data-[highlighted]:bg-surface-muted';

/** The name under an icon button, on hover and on keyboard focus. */
function Tip({ children }: { children: string }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-full left-1/2 z-20 mt-2 -translate-x-1/2 rounded-[8px] bg-text px-2.5 py-2 text-xs leading-none font-semibold whitespace-nowrap text-on-dark opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

function IconAction({
  label,
  icon,
  size,
  disabled,
  onClick,
}: {
  label: string;
  icon: IconName;
  size: string;
  disabled?: boolean | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(ICON_BUTTON, size)}
    >
      <Icon name={icon} size={18} strokeWidth={1.9} />
      <Tip>{label}</Tip>
    </button>
  );
}

export interface CanvasHeaderProps {
  /** The canvas's name, as the page's h1 content (it can be renamed in place). */
  title: ReactNode;
  /** The name as plain text, for the page's heading when the bar is not drawn. */
  name: string;
  /** OQ-141: draw the name and actions in the side menu when there is one, and no bar. */
  dock?: boolean | undefined;
  mode: 'view' | 'edit';
  onMode: (mode: 'view' | 'edit') => void;
  /** Under 768px: no Edit, and the short set of buttons. */
  narrow: boolean;
  /** "Saved", "Saving…": shown while editing. */
  status: string;
  /** Nothing to share on an empty canvas. */
  canShare: boolean;
  onShare: () => void;
  tvHref: string;
  onAdd: () => void;
  onSettings: () => void;
  /** A board on a phone: the switch between its panes as a list and the board itself. */
  boardList?: { on: boolean; onChange: (list: boolean) => void } | undefined;
  /** A board while editing: add a section in the middle of the screen; `off` at the limit. */
  section?: { onAdd: () => void; off: boolean } | undefined;
}

export function CanvasHeader({
  title,
  name,
  dock = false,
  mode,
  onMode,
  narrow,
  status,
  canShare,
  onShare,
  tvHref,
  onAdd,
  onSettings,
  boardList,
  section,
}: CanvasHeaderProps) {
  const editing = mode === 'edit' && !narrow;
  const slot = useCanvasSlot();
  const [collapsed] = useSidebarCollapsed();
  if (dock && !narrow && slot !== null)
    return (
      <>
        {/* The page keeps its heading and its announcements; only the bar is gone. */}
        <h1 className="sr-only">{name}</h1>
        <span className="sr-only" aria-live="polite">
          {editing ? '' : status}
        </span>
        {createPortal(
          <CanvasSideActions
            title={title}
            collapsed={collapsed}
            mode={mode}
            onMode={onMode}
            status={status}
            canShare={canShare}
            onShare={onShare}
            tvHref={tvHref}
            onAdd={onAdd}
            onSettings={onSettings}
          />,
          slot,
        )}
      </>
    );
  return (
    <header className="flex min-h-[68px] items-center justify-between gap-2 px-4 pt-2 md:min-h-[72px] md:gap-4 md:px-6 md:pt-3">
      <div className="flex min-w-0 items-baseline gap-3">
        <h1 className="min-w-0 text-[20px] leading-tight font-extrabold tracking-[-0.03em] break-words md:text-[22px]">
          {title}
        </h1>
        {editing && status !== '' && (
          <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-muted">
            {status === 'Saved' && <Icon name="check" size={14} strokeWidth={2.2} />}
            {status}
          </span>
        )}
        {/* Announced in either mode; only editing shows it. */}
        <span className="sr-only" aria-live="polite">
          {editing ? '' : status}
        </span>
      </div>

      {narrow ? (
        <div className="flex shrink-0 items-center gap-2">
          {boardList !== undefined && (
            <div
              role="group"
              aria-label="Show as"
              className="flex rounded-pill bg-surface p-1 shadow-card"
            >
              {(
                [
                  [true, 'List'],
                  [false, 'Board'],
                ] as const
              ).map(([list, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={boardList.on === list}
                  onClick={() => {
                    boardList.onChange(list);
                  }}
                  className={cx(
                    'h-9 rounded-pill px-3 text-[13px] font-bold',
                    boardList.on === list ? 'bg-text text-on-dark' : 'text-muted',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className={cx(PILL, 'h-11')}>
            <IconAction
              label="Share"
              icon="share"
              size="h-11 w-11"
              disabled={!canShare}
              onClick={onShare}
            />
            <IconAction label="Add pane" icon="plus" size="h-11 w-11" onClick={onAdd} />
            <M.Root>
              <M.Trigger
                aria-label="More: TV mode and Canvas settings"
                className={cx(ICON_BUTTON, 'h-11 w-11')}
              >
                <Icon name="more" size={20} />
              </M.Trigger>
              <M.Portal>
                <M.Content
                  align="end"
                  sideOffset={6}
                  className="z-50 flex w-56 flex-col rounded-control border border-border bg-surface p-2 shadow-overlay"
                >
                  <M.Item asChild className={MENU_ITEM}>
                    <Link href={tvHref}>
                      <Icon name="tv" size={18} strokeWidth={1.9} />
                      TV mode
                    </Link>
                  </M.Item>
                  <M.Item className={MENU_ITEM} onSelect={onSettings}>
                    <Icon name="sliders" size={18} strokeWidth={1.9} />
                    Canvas settings
                  </M.Item>
                </M.Content>
              </M.Portal>
            </M.Root>
          </div>
        </div>
      ) : editing ? (
        <div className="flex shrink-0 items-center gap-2">
          <div
            role="group"
            aria-label="Mode"
            className="flex rounded-pill bg-surface p-1 shadow-card"
          >
            {(['view', 'edit'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  onMode(m);
                }}
                className={cx(
                  'flex h-8 items-center gap-1.5 rounded-pill px-3.5 text-[13px] font-bold',
                  mode === m ? 'bg-text text-on-dark' : 'text-muted hover:text-text',
                )}
              >
                <Icon name={m === 'view' ? 'eye' : 'pencil'} strokeWidth={1.9} />
                {m === 'view' ? 'View' : 'Edit'}
              </button>
            ))}
          </div>
          <div className={cx(PILL, 'h-10')}>
            <IconAction
              label="Share"
              icon="share"
              size="h-9 w-9"
              disabled={!canShare}
              onClick={onShare}
            />
            <Link href={tvHref} aria-label="TV mode" className={cx(ICON_BUTTON, 'h-9 w-9')}>
              <Icon name="tv" size={18} strokeWidth={1.9} />
              <Tip>TV mode</Tip>
            </Link>
            <IconAction
              label="Canvas settings"
              icon="sliders"
              size="h-9 w-9"
              onClick={onSettings}
            />
          </div>
          {section !== undefined && (
            <button
              type="button"
              onClick={section.onAdd}
              disabled={section.off}
              title="Add a section in the middle of the screen"
              className="flex h-10 items-center gap-1.5 rounded-pill bg-surface pr-4 pl-3 text-[13px] font-bold shadow-card hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Icon name="plus" strokeWidth={2.2} />
              Section
            </button>
          )}
          <button
            type="button"
            onClick={onAdd}
            className="flex h-10 items-center gap-1.5 rounded-pill bg-accent pr-[18px] pl-3.5 text-[13px] font-bold text-on-accent hover:bg-accent-hover"
          >
            <Icon name="plus" strokeWidth={2.2} />
            Add pane
          </button>
        </div>
      ) : (
        <div className={cx(PILL, 'h-10 shrink-0')}>
          <IconAction
            label="Share"
            icon="share"
            size="h-8 w-9"
            disabled={!canShare}
            onClick={onShare}
          />
          <Link href={tvHref} aria-label="TV mode" className={cx(ICON_BUTTON, 'h-8 w-9')}>
            <Icon name="tv" size={18} strokeWidth={1.9} />
            <Tip>TV mode</Tip>
          </Link>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
          <button
            type="button"
            onClick={() => {
              onMode('edit');
            }}
            className="flex h-8 items-center gap-1.5 rounded-pill pr-3.5 pl-2.5 text-[13px] font-bold hover:bg-surface-muted"
          >
            <Icon name="pencil" strokeWidth={1.9} />
            Edit
          </button>
        </div>
      )}
    </header>
  );
}
