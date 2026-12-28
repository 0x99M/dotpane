'use client';
// The side menu (OQ-116, screen 3; UI-BASIC §2): the logo and the collapse button, "New canvas",
// the places with an icon each, the canvases (the only part that scrolls) and the account row.
// Collapsed, it is a strip of icons with the names on hover and no canvases. Used in the desktop
// column and in the phone's menu.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId } from 'react';

import { useSharedWithMe } from '../../features/sharing/SharedWithYou.tsx';
import { noop } from '../noop.ts';
import { cx } from '../ui/cx.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { useWallNav } from '../../features/wall/wall-nav.ts';
import { CanvasSlot } from './canvas-slot.tsx';
import { LogoMark } from './LogoMark.tsx';
import { CanvasList } from './CanvasList.tsx';

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  badge?: string;
}

// FR-21: the user's own pane on the public canvas, with the way to the canvas itself. The one
// row that stands out (FR-21.14, OQ-148): tinted, with a line about today's wall.
const WALL: NavItem = { href: '/wall/mine', label: 'Public canvas', icon: 'globe' };
const PLACES: readonly NavItem[] = [
  { href: '/panes', label: 'My panes', icon: 'panes' },
  { href: '/gallery', label: 'Gallery', icon: 'gallery' },
  { href: '/market', label: 'Marketplace', icon: 'market' },
  WALL,
  { href: '/keys', label: 'Keys', icon: 'key' },
];
// FR-20.4: shown once something is shared with the user.
const SHARED: NavItem = { href: '/shared', label: 'Shared with you', icon: 'people' };
// FR-15: Ultra's; the page says what Ultra adds to everyone else.
const STUDIO: NavItem = { href: '/studio', label: 'Seller studio', icon: 'tag', badge: 'Ultra' };

/** `/c/<id>` → `<id>`. */
export function activeCanvasId(pathname: string): string | undefined {
  const match = /^\/c\/([^/]+)/.exec(pathname);
  return match?.[1] === undefined ? undefined : decodeURIComponent(match[1]);
}

export interface SidebarProps {
  onNewCanvas: () => void;
  /** Called when a link is followed (closes the phone's menu). */
  onNavigate?: () => void;
  /** A strip of icons (desktop only). */
  collapsed?: boolean;
  /** Desktop: collapse or open the menu. Left out in the phone's menu, which has its own close. */
  onToggle?: () => void;
}

const ROW = 'flex h-11 items-center gap-3 rounded-row px-2.5 text-sm';
const RAIL =
  'group relative flex h-11 w-11 items-center justify-center rounded-row hover:bg-surface-muted';

/** The name beside a collapsed icon, shown on hover and on keyboard focus. */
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

function NewBadge({ count }: { count: number }) {
  return (
    <span className="ml-auto rounded-pill bg-accent px-2 py-0.5 text-[11px] font-bold text-on-accent">
      {count} new
    </span>
  );
}

export function Sidebar({
  onNewCanvas,
  onNavigate = noop,
  collapsed = false,
  onToggle,
}: SidebarProps) {
  const pathname = usePathname();
  const headingId = useId();
  const shared = useSharedWithMe();
  const wall = useWallNav();
  const shares = shared.data?.shares ?? [];
  const newShares = shares.filter((s) => s.isNew).length;
  const items = [...PLACES, ...(shares.length > 0 ? [SHARED] : []), STUDIO];
  const isActive = (item: NavItem) =>
    pathname === item.href ||
    pathname.startsWith(`${item.href}/`) ||
    // A canvas shared with the user lives under "Shared with you".
    (item === SHARED && pathname.startsWith('/s/'));

  if (collapsed)
    return (
      <nav aria-label="Main" className="flex h-full flex-col items-center gap-1 p-3">
        <button
          type="button"
          aria-label="Open the side menu"
          aria-expanded={false}
          onClick={onToggle}
          className={cx(RAIL, 'text-muted')}
        >
          <Icon name="sidebar" size={20} strokeWidth={1.8} />
          <Tip>Open the side menu</Tip>
        </button>
        <button type="button" aria-label="New canvas" onClick={onNewCanvas} className={RAIL}>
          <span className="grid h-7 w-7 place-items-center rounded-pill bg-accent text-on-accent">
            <Icon name="plus" strokeWidth={2.2} />
          </span>
          <Tip>New canvas</Tip>
        </button>
        {items.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-label={item.label}
            aria-current={isActive(item) ? 'page' : undefined}
            className={cx(RAIL, isActive(item) && 'bg-surface-muted')}
          >
            <Icon name={item.icon} size={20} strokeWidth={1.8} />
            {(item === WALL || (item === SHARED && newShares > 0)) && (
              <span
                aria-hidden="true"
                className="absolute top-2 right-2 h-2 w-2 rounded-pill bg-accent ring-2 ring-surface"
              />
            )}
            <Tip>{item.label}</Tip>
          </Link>
        ))}
        {onToggle !== undefined && <CanvasSlot />}
        <span className="flex-1" />
        <AccountMenu compact />
      </nav>
    );

  return (
    <nav aria-label="Main" className="flex h-full flex-col gap-1 p-3">
      <div className="mb-2 flex h-11 items-center justify-between pl-2.5">
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-row text-[19px] font-extrabold tracking-tight"
          onClick={onNavigate}
        >
          <LogoMark />
          Dotpane
        </Link>
        {onToggle !== undefined && (
          <button
            type="button"
            aria-label="Collapse the side menu"
            title="Collapse the side menu"
            aria-expanded
            onClick={onToggle}
            className="grid h-11 w-11 place-items-center rounded-row text-muted hover:bg-surface-muted hover:text-text"
          >
            <Icon name="sidebar" size={20} strokeWidth={1.8} />
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={onNewCanvas}
        className={cx(ROW, 'w-full text-left font-bold hover:bg-surface-muted')}
      >
        <span className="-ml-1 grid h-7 w-7 place-items-center rounded-pill bg-accent text-on-accent">
          <Icon name="plus" strokeWidth={2.2} />
        </span>
        New canvas
      </button>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => {
          const active = isActive(item);
          if (item === WALL)
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  onClick={onNavigate}
                  data-wall-nav={wall.live ? 'live' : 'quiet'}
                  className={cx(
                    'flex h-14 items-center gap-3 rounded-row px-2.5 text-sm',
                    active ? 'bg-accent-tint-strong' : 'bg-accent-tint hover:bg-accent-tint-strong',
                  )}
                >
                  <span className="-ml-1 grid h-7 w-7 shrink-0 place-items-center rounded-pill bg-accent text-on-accent">
                    <Icon name={item.icon} size={18} strokeWidth={1.8} />
                  </span>
                  <span className="flex min-w-0 flex-col leading-tight">
                    <span className="font-bold">{item.label}</span>
                    <span className="truncate text-xs text-muted">{wall.line}</span>
                  </span>
                  {wall.live && (
                    <span
                      aria-hidden="true"
                      className="ml-auto h-2 w-2 shrink-0 rounded-pill bg-success"
                    />
                  )}
                </Link>
              </li>
            );
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                onClick={onNavigate}
                className={cx(
                  ROW,
                  active ? 'bg-surface-muted font-bold text-text' : 'hover:bg-surface-muted',
                )}
              >
                <Icon name={item.icon} size={20} strokeWidth={1.8} />
                {item.label}
                {item === SHARED && newShares > 0 && <NewBadge count={newShares} />}
                {item.badge !== undefined && (
                  <span className="ml-auto rounded-pill bg-text px-2 py-0.5 text-[11px] font-bold text-on-dark">
                    {item.badge}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      {/* OQ-141: the open dashboard's name and actions (the desktop menu only). */}
      {onToggle !== undefined && <CanvasSlot />}
      <section aria-labelledby={headingId} className="mt-3 flex min-h-0 flex-1 flex-col gap-1">
        <h2 id={headingId} className="px-2.5 text-xs font-bold tracking-wide text-muted uppercase">
          Canvases
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <CanvasList activeId={activeCanvasId(pathname)} onNavigate={onNavigate} />
        </div>
      </section>
      <AccountMenu onNavigate={onNavigate} />
    </nav>
  );
}
