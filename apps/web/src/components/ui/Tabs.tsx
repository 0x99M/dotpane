'use client';
// Tabs on Radix (arrow-key navigation, roving focus, aria-selected).
import { Tabs as T } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';

import { cx } from './cx.ts';

export function Tabs({ className, ...rest }: ComponentProps<typeof T.Root>) {
  return <T.Root className={cx('flex flex-col', className)} {...rest} />;
}

/**
 * Tabs whose list and panels are in different places (a dialog's title row and its body): the
 * root draws no box of its own, so it can wrap a dialog without adding anything to the page.
 */
export function TabsScope(props: Omit<ComponentProps<typeof T.Root>, 'className'>) {
  return <T.Root className="contents" {...props} />;
}

export function TabList({
  label,
  boxed = false,
  children,
}: {
  label: string;
  /** In a grey pill of their own, where the tabs sit in a title row. */
  boxed?: boolean;
  children: ReactNode;
}) {
  return (
    <T.List
      aria-label={label}
      className={boxed ? 'flex gap-0.5 rounded-pill bg-surface-muted p-1' : 'flex flex-wrap gap-1'}
    >
      {children}
    </T.List>
  );
}

export function Tab({ value, children }: { value: string; children: ReactNode }) {
  return (
    <T.Trigger
      value={value}
      className="min-h-10 rounded-pill px-4 text-[13px] font-bold text-muted hover:bg-surface-muted hover:text-text data-[state=active]:bg-text data-[state=active]:text-on-dark"
    >
      {children}
    </T.Trigger>
  );
}

export function TabPanel({
  value,
  fill = false,
  children,
}: {
  value: string;
  /** Takes the rest of a column's height, for a panel with its own scrolling and bottom bar. */
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <T.Content value={value} className={fill ? 'flex min-h-0 flex-1 flex-col' : 'pt-4'}>
      {children}
    </T.Content>
  );
}
