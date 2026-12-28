'use client';
// App shell (OQ-116, screen 3; UI-BASIC §2): the side menu is a white card floating 16px from
// the page edges, collapsible to a strip of icons; under 768px it becomes a menu opened from a
// top bar.
import Link from 'next/link';
import { Dialog as D } from 'radix-ui';
import { type ReactNode, useState } from 'react';

import { cx } from '../ui/cx.ts';
import { IconButton } from '../ui/IconButton.tsx';
import { useReturnFocus } from '../ui/useReturnFocus.ts';
import { useSidebarCollapsed } from './collapsed.ts';
import { LogoMark } from './LogoMark.tsx';
import { NewCanvasDialog } from './NewCanvasDialog.tsx';
import { Sidebar } from './Sidebar.tsx';

export function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [newCanvasOpen, setNewCanvasOpen] = useState(false);
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const returnFocus = useReturnFocus();
  const openNewCanvas = () => {
    setMenuOpen(false);
    setNewCanvasOpen(true);
  };

  return (
    <div
      className={cx(
        'min-h-screen md:grid',
        collapsed
          ? 'md:grid-cols-[var(--width-sidebar-rail)_minmax(0,1fr)]'
          : 'md:grid-cols-[var(--width-sidebar)_minmax(0,1fr)]',
      )}
    >
      {/* Above the page, so a collapsed icon's name can show over it. */}
      <aside className="sticky top-0 z-30 hidden h-screen py-4 pl-4 md:block">
        <div
          className={cx(
            'h-full rounded-card bg-surface shadow-card',
            !collapsed && 'overflow-hidden',
          )}
        >
          <Sidebar
            collapsed={collapsed}
            onNewCanvas={openNewCanvas}
            onToggle={() => {
              setCollapsed(!collapsed);
            }}
          />
        </div>
      </aside>

      <div className="mx-3 mt-3 flex h-14 items-center gap-2 rounded-pill bg-surface px-2 shadow-card md:hidden">
        <IconButton
          label="Open menu"
          icon="menu"
          onClick={() => {
            setMenuOpen(true);
          }}
        />
        <Link
          href="/"
          className="flex items-center gap-2 text-[17px] font-extrabold tracking-tight"
        >
          <LogoMark />
          Dotpane
        </Link>
      </div>
      <D.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-overlay md:hidden" />
          <D.Content
            aria-describedby={undefined}
            {...returnFocus}
            className="fixed inset-y-3 left-3 z-50 w-[min(280px,calc(100vw-48px))] overflow-hidden rounded-card bg-surface shadow-overlay md:hidden"
          >
            <D.Title className="sr-only">Menu</D.Title>
            <D.Close asChild>
              <IconButton
                label="Close menu"
                icon="close"
                className="absolute top-3 right-3 z-10 h-11 w-11 rounded-row"
              />
            </D.Close>
            <Sidebar
              onNewCanvas={openNewCanvas}
              onNavigate={() => {
                setMenuOpen(false);
              }}
            />
          </D.Content>
        </D.Portal>
      </D.Root>

      <main className="flex min-w-0 flex-col">{children}</main>
      <NewCanvasDialog open={newCanvasOpen} onOpenChange={setNewCanvasOpen} />
    </div>
  );
}
