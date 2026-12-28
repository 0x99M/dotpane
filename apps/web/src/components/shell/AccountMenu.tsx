'use client';
// The bottom of the side menu (OQ-116, screen 3): the signed-in email and plan. Its menu holds
// this month's calls, Account, Usage, Invite friends (FR-16.7), Sign out and Delete account.
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';

import { useMe, useSignOut } from '../../lib/hooks.ts';
import { ALL_PLAN_NAMES } from '../../lib/plans.ts';
import { noop } from '../noop.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { ThemeSwitch } from './ThemeSwitch.tsx';
import { UsageMeter } from './UsageMeter.tsx';

const ITEM =
  'flex h-11 cursor-pointer items-center gap-3 rounded-row px-2.5 text-sm outline-none data-[highlighted]:bg-surface-muted';

const LINKS: readonly { href: string; label: string; icon: IconName }[] = [
  { href: '/account', label: 'Settings', icon: 'person' },
  { href: '/usage', label: 'Usage', icon: 'usage' },
  { href: '/invite', label: 'Invite friends', icon: 'gift' },
];

export interface AccountMenuProps {
  onNavigate?: () => void;
  /** Only the initial, for the collapsed side menu. */
  compact?: boolean;
}

export function AccountMenu({ onNavigate = noop, compact = false }: AccountMenuProps) {
  const me = useMe();
  const signOut = useSignOut();
  if (me.isPending) return <Skeleton className={compact ? 'h-11 w-11' : 'h-14'} />;
  const email = me.data?.user.email ?? 'Account';
  const initial = (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-pill bg-accent font-extrabold text-on-accent ${compact ? 'h-8 w-8 text-[13px]' : 'h-9 w-9 text-sm'}`}
    >
      {email.charAt(0).toUpperCase()}
    </span>
  );
  return (
    <M.Root>
      {compact ? (
        <M.Trigger
          aria-label={`Account menu for ${email}`}
          title={email}
          className="grid h-11 w-11 place-items-center rounded-row hover:bg-surface-muted"
        >
          {initial}
        </M.Trigger>
      ) : (
        <M.Trigger className="flex h-14 w-full items-center gap-2.5 rounded-control px-2 text-left text-sm hover:bg-surface-muted">
          {initial}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="sr-only">Account menu for </span>
            <span className="truncate font-semibold">{email}</span>
            {me.data !== undefined && (
              <span className="text-xs text-muted">{ALL_PLAN_NAMES[me.data.plan]} plan</span>
            )}
          </span>
          <span className="text-muted">
            <Icon name="chevronUpDown" />
          </span>
        </M.Trigger>
      )}
      <M.Portal>
        <M.Content
          side={compact ? 'right' : 'top'}
          align={compact ? 'end' : 'start'}
          sideOffset={compact ? 12 : 6}
          className="z-50 flex w-64 flex-col rounded-control border border-border bg-surface p-2 shadow-overlay"
        >
          <p className="truncate px-2.5 pt-2 pb-1 text-xs text-muted">{email}</p>
          <div className="mt-1 mb-2">
            <UsageMeter />
          </div>
          {LINKS.map((link) => (
            <M.Item key={link.href} asChild className={ITEM}>
              <Link href={link.href} onClick={onNavigate}>
                <Icon name={link.icon} size={20} strokeWidth={1.8} />
                {link.label}
              </Link>
            </M.Item>
          ))}
          <M.Separator className="mx-1 my-1.5 h-px bg-border" />
          {/* OQ-152: light, dark, or the device's own. Not a menu item: choosing keeps the menu open. */}
          <ThemeSwitch className="mx-1 my-1" />
          <M.Separator className="mx-1 my-1.5 h-px bg-border" />
          <M.Item
            className={ITEM}
            onSelect={() => {
              signOut.mutate();
            }}
          >
            <Icon name="signOut" size={20} strokeWidth={1.8} />
            Sign out
          </M.Item>
          <M.Item asChild className={`${ITEM} text-danger`}>
            <Link href="/account/details#delete" onClick={onNavigate}>
              <Icon name="trash" size={20} strokeWidth={1.8} />
              Delete account…
            </Link>
          </M.Item>
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
