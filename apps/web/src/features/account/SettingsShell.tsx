'use client';
// Settings (OQ-116, screen 17; `revamp/Settings.dc.html`): what was the Account page, as sections
// with their list on the left and one shown at a time. On a phone the list comes first, on its
// own (`/account`), each row with a line on where things stand; a section then has a way back.
import { hasMaxFeatures } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Icon } from '../../components/ui/Icon.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatNumber } from '../../lib/format.ts';
import { useCallsOnce, useMe, useSignOut } from '../../lib/hooks.ts';
import { ALL_PLAN_NAMES } from '../../lib/plans.ts';
import { alertsSeenKey } from './AlertsSection.tsx';

export const SETTINGS_SECTIONS = [
  { id: 'account', href: '/account/details', label: 'Account', max: false },
  { id: 'plan', href: '/account/plan', label: 'Plan and billing', max: false },
  { id: 'alerts', href: '/account/alerts', label: 'Alerts', max: false },
  { id: 'agents', href: '/account/agents', label: 'AI agents', max: true },
  { id: 'groups', href: '/account/groups', label: 'People and groups', max: true },
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id'];

const TAG = 'rounded-pill px-2 py-0.5 text-[11px] font-bold whitespace-nowrap';

export function SettingsShell({
  section,
  index = false,
  newAlerts: given,
  children,
}: {
  section: SettingsSection;
  /** `/account` itself: on a phone only the list of sections shows. */
  index?: boolean;
  /** Alerts not seen yet, beside "Alerts". */
  newAlerts?: number | undefined;
  children: ReactNode;
}) {
  const me = useMe();
  const once = useCallsOnce();
  const signOut = useSignOut();
  // How many alerts are new, unless the page says (a test, or a page that knows already).
  const seen = useQuery({
    queryKey: alertsSeenKey,
    queryFn: () => api.call(endpoints.alertsSeen),
    retry: false,
    enabled: given === undefined,
  });
  const newAlerts = given ?? seen.data?.newCount;
  const plan = me.data?.plan;
  const onMax = plan !== undefined && hasMaxFeatures(plan);
  // A line under each section on a phone's list: where things stand, before opening it.
  const summary = (id: SettingsSection): string | undefined => {
    if (me.data === undefined) return undefined;
    if (id === 'account') return me.data.user.email;
    if (id === 'plan') {
      // OQ-136: on Free the count that matters is the one that never starts again.
      if (me.data.plan === 'free')
        return once === undefined
          ? 'Free'
          : `Free · ${formatNumber(once.used)} of ${formatNumber(once.limit)} calls with a key`;
      return `${ALL_PLAN_NAMES[me.data.plan]} · ${formatNumber(me.data.usage.proxyCalls)} of ${formatNumber(me.data.limits.proxyMonthly)} calls this month`;
    }
    if (id === 'alerts')
      return newAlerts === undefined || newAlerts === 0 ? undefined : `${String(newAlerts)} new`;
    return onMax ? undefined : 'On the Max plan';
  };
  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-4 p-4 md:p-6 lg:flex-row lg:items-start">
        <nav
          aria-label="Settings"
          className={cx(
            'shrink-0 flex-col gap-1 lg:flex lg:w-56 lg:gap-0.5',
            index ? 'flex' : 'hidden',
          )}
        >
          {SETTINGS_SECTIONS.map((s) => {
            const line = summary(s.id);
            return (
              <Link
                key={s.id}
                href={s.href}
                aria-current={s.id === section && !index ? 'page' : undefined}
                className={cx(
                  'flex min-h-14 items-center gap-2 rounded-card bg-surface px-4 py-2 shadow-card lg:min-h-10 lg:rounded-row lg:px-3 lg:py-0 lg:shadow-none',
                  s.id === section
                    ? 'lg:bg-surface lg:font-bold'
                    : 'lg:bg-transparent lg:hover:bg-surface',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-bold lg:font-[inherit]">{s.label}</span>
                  {line !== undefined && (
                    <span className="truncate text-[13px] text-muted lg:hidden">{line}</span>
                  )}
                </span>
                {s.id === 'alerts' && newAlerts !== undefined && newAlerts > 0 && (
                  <span className={cx(TAG, 'hidden bg-accent lg:inline')}>
                    {newAlerts}
                    <span className="sr-only"> new</span>
                  </span>
                )}
                {s.max && plan !== undefined && !onMax && (
                  <span className={cx(TAG, 'hidden bg-text text-on-dark lg:inline')}>Max</span>
                )}
                <span className="text-muted lg:hidden">
                  <span className="block -rotate-90">
                    <Icon name="chevronDown" />
                  </span>
                </span>
              </Link>
            );
          })}
          {/* On a phone the list is the way out too. */}
          <div className="mt-2 flex flex-col items-start gap-2 lg:hidden">
            <Button
              loading={signOut.isPending}
              onClick={() => {
                signOut.mutate();
              }}
            >
              Sign out
            </Button>
            {signOut.isError && (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(signOut.error)}
              </p>
            )}
          </div>
        </nav>
        <div className={cx('min-w-0 flex-1 flex-col gap-4 lg:flex', index ? 'hidden' : 'flex')}>
          <Link
            href="/account"
            className="flex h-9 items-center gap-1.5 self-start rounded-pill bg-surface pr-3.5 pl-2.5 text-[13px] font-bold shadow-card hover:bg-surface-muted lg:hidden"
          >
            <Icon name="back" />
            Settings
          </Link>
          {children}
        </div>
      </div>
    </>
  );
}
