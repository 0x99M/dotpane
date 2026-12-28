'use client';
// Usage (UI-BASIC §3.6, FR-10.1; OQ-116, screen 15; `revamp/Usage.dc.html`): this month's calls
// as one large number against the plan's limit, with how many are left and the day the count
// starts again; the plan beside it, with what happens at the limit; which panes make the calls,
// a bar each; and the latest calls as a list in words (worked, failed, from the cache), a failed
// one explained with what to do. Addresses are shown as the pane wrote them, placeholders and
// all (SEC-05).
import type { KeyService, UsageByPane, UsageResponseSchema } from '@dotpane/shared';
import { FREE_ONCE } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import type * as z from 'zod';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { cx } from '../../components/ui/cx.ts';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Meter } from '../../components/ui/Meter.tsx';
import { PaneThumb } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatNumber, onceText, timeAgo, usageText } from '../../lib/format.ts';
import { useCallsOnce, useMe } from '../../lib/hooks.ts';
import { ALL_PLAN_NAMES } from '../../lib/plans.ts';
import { useKeyServices } from '../secrets/keys.ts';

export const usageKey = ['usage'] as const;

type Call = z.infer<typeof UsageResponseSchema>['recent'][number];

const CARD = 'rounded-card bg-surface shadow-card';
const LINK =
  'font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text';
// Day first ("1 December"), as the page says it.
const longDay = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/**
 * The share of requests answered from the cache. Those never left Dotpane, so they aren't among
 * the month's calls (FR-12.7): the requests are the calls and the hits together.
 */
export function hitRate(hits: number, calls: number): string {
  const requests = hits + calls;
  if (requests === 0) return '—';
  return `${String(Math.round((hits / requests) * 100))}% (${formatNumber(hits)} of ${formatNumber(requests)} requests)`;
}

/** "1 December": the first day of the month after `month` ("2026-11"), when the count starts again (UTC). */
export function startsAgain(month: string): string {
  const [year = 0, m = 1] = month.split('-').map(Number);
  return longDay.format(new Date(Date.UTC(year, m, 1)));
}

export const failed = (call: Call) =>
  call.errorCode !== null || (call.status !== null && call.status >= 400);

/** "Worked · 240 ms", "Failed · 401", "Failed · not sent", "From the cache · free". */
export function outcome(call: Call): string {
  if (call.cacheHit) return 'From the cache · free';
  if (!failed(call)) return `Worked · ${formatNumber(call.durationMs)} ms`;
  return `Failed · ${call.status === null ? 'not sent' : String(call.status)}`;
}

/** The service a host belongs to, by the Gallery's catalogue ("Todoist"), or the host itself. */
export function serviceName(host: string, services: readonly KeyService[]): string {
  const match = (pattern: string) =>
    pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : pattern === host;
  return services.find((s) => s.hosts.some(match))?.name ?? host;
}

export interface Explanation {
  text: string;
  action?: { label: string; href: string };
}

/** A failed call in plain words, with what to do about it when there is something to do. */
export function explain(
  call: Call,
  services: readonly KeyService[],
  month: string,
): Explanation | undefined {
  if (!failed(call)) return undefined;
  const service = serviceName(call.host, services);
  const known = service !== call.host;
  const keys = { label: known ? `Replace the ${service} key` : 'Open Keys', href: '/keys' };
  switch (call.errorCode) {
    case 'PROXY_HOST_NOT_ALLOWED':
      return {
        text: `The pane tried to call ${call.host}, which its manifest doesn’t list. A pane reaches only the hosts it declares.`,
      };
    case 'PROXY_SECRET_NOT_BOUND':
    case 'PROXY_SECRET_UNKNOWN_SLOT':
      return {
        text: 'The pane asked for a key that isn’t chosen for it. Choose one in the pane’s options on its canvas.',
      };
    case 'PROXY_SECRET_HOST_MISMATCH':
      return {
        text: `The key isn’t allowed to go to ${call.host}. Where a key may be sent is set on the Keys page.`,
        action: { label: 'Open Keys', href: '/keys' },
      };
    case 'PROXY_SECRET_PLACEMENT':
      return {
        text: 'The key may only be sent in a header, and the pane put it somewhere else. That can be changed on the Keys page.',
        action: { label: 'Open Keys', href: '/keys' },
      };
    case 'PROXY_BLOCKED_ADDRESS':
      return { text: `${call.host} points to a private address, which Dotpane never calls.` };
    case 'PROXY_DNS_FAILED':
      return { text: `${call.host} couldn’t be found. Check the address in the pane.` };
    case 'PROXY_TIMEOUT':
      return { text: `${service} took too long to answer. The pane will ask again.` };
    case 'PROXY_RESPONSE_TOO_LARGE':
      return { text: `${service} sent more than a pane may receive. Ask it for less at a time.` };
    case 'PROXY_REQUEST_TOO_LARGE':
      return { text: 'The pane sent more than a pane may send in one request.' };
    case 'PROXY_UPSTREAM_ERROR':
      return {
        text: `${service} closed the connection before answering. The pane will ask again.`,
      };
    case 'PROXY_URL_INVALID':
      return { text: 'The address the pane asked for isn’t a valid https address.' };
    case 'RATE_LIMITED':
      return {
        text: 'The pane made too many calls in a minute and was slowed down. A slower refresh avoids it.',
      };
    case 'QUOTA_EXCEEDED':
      return {
        text: `This month’s calls are used up. Panes that use a key work again on ${startsAgain(month)}, or now on a larger plan.`,
        action: { label: 'See the plans', href: '/account/plan' },
      };
    case null:
      break;
    default:
      return { text: 'Dotpane had a problem of its own with this call. The pane will ask again.' };
  }
  const status = call.status ?? 0;
  if (status === 401 || status === 403)
    return {
      text: `${service} refused the key. It may have been revoked or replaced there, or it lacks the access this pane needs.`,
      action: keys,
    };
  if (status === 404)
    return {
      text: `${service} has nothing at that address. What the pane asks for may have moved or been removed.`,
    };
  if (status === 429)
    return {
      text: `${service} says the pane asks too often. It works again after a pause; a slower refresh avoids it.`,
    };
  if (status >= 500)
    return {
      text: `${service} had a problem of its own. It usually passes; the pane will ask again.`,
    };
  return { text: `${service} refused the request (status ${String(status)}).` };
}

/**
 * A tip when one pane makes most of the month's calls and asks about every minute or two:
 * "Pull requests asks about every minute. Every 5 minutes would use about a fifth of that."
 */
export function tipFor(
  panes: readonly UsageByPane[],
  now: Date = new Date(),
): { text: string; paneId: string | null } | undefined {
  const [top] = panes;
  const total = panes.reduce((sum, p) => sum + p.calls, 0);
  if (top === undefined || top.paneName === null || top.calls < 500 || top.calls < total / 2)
    return undefined;
  const minutes = (now.getTime() - new Date(top.firstCallAt).getTime()) / 60_000;
  const every = minutes / top.calls;
  if (every >= 2.5) return undefined;
  const often = every < 1.5 ? 'every minute' : 'every 2 minutes';
  const saved = every < 1.5 ? 'a fifth' : 'two fifths';
  return {
    text: `${top.paneName} asks about ${often}. Every 5 minutes would use about ${saved} of that.`,
    paneId: top.paneId,
  };
}

function CallRow({
  call,
  services,
  month,
}: {
  call: Call;
  services: readonly KeyService[];
  month: string;
}) {
  const bad = failed(call);
  const why = explain(call, services, month);
  return (
    <li className="flex flex-col gap-1.5 border-t border-border py-3 first:border-t-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="font-bold">{call.paneName ?? 'A deleted pane'}</span>
        <span
          className={cx(
            'text-[13px] font-semibold',
            bad ? 'text-danger' : call.cacheHit ? 'text-muted' : 'text-success',
          )}
        >
          {outcome(call)}
        </span>
        <span className="ml-auto text-xs whitespace-nowrap text-muted">{timeAgo(call.at)}</span>
      </div>
      <p className="font-mono text-xs break-all text-muted">
        {call.method} {call.urlTemplate.replace(/^https:\/\//u, '')}
      </p>
      {why !== undefined && (
        <p className="rounded-row bg-danger-soft px-3 py-2 text-[13px]">
          {why.text}{' '}
          {why.action !== undefined && (
            <Link href={why.action.href} className={LINK}>
              {why.action.label}
            </Link>
          )}
        </p>
      )}
    </li>
  );
}

export function UsageView() {
  const usage = useQuery({ queryKey: usageKey, queryFn: () => api.call(endpoints.usage) });
  // The page doesn't wait for these: the bars and the service names come when they come.
  const byPane = useQuery({
    queryKey: [...usageKey, 'panes'],
    queryFn: () => api.call(endpoints.usageByPane),
    retry: false,
  });
  const services = useKeyServices(true).data?.services ?? [];
  const plan = useMe().data?.plan;
  const once = useCallsOnce();
  const [onlyFailed, setOnlyFailed] = useState(false);

  let body;
  if (usage.isPending) body = <Skeleton className="h-60" />;
  else if (usage.isError)
    body = (
      <ErrorState
        message={errorMessage(usage.error)}
        onRetry={() => {
          void usage.refetch();
        }}
      />
    );
  else {
    const u = usage.data;
    const left = Math.max(u.limit - u.proxyCalls, 0);
    const panes = (byPane.data?.panes ?? []).filter((p) => p.calls > 0);
    const most = panes[0]?.calls ?? 0;
    const tip = tipFor(panes);
    const failures = u.recent.filter(failed);
    const shown = onlyFailed ? failures : u.recent;
    body = (
      <>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section aria-labelledby="month" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h2 id="month" className="text-base font-extrabold">
                Calls this month
              </h2>
              <p className="text-[13px] text-muted">Starts again on {startsAgain(u.month)}</p>
            </div>
            <p className="flex flex-wrap items-baseline gap-x-3">
              <span className="text-5xl font-extrabold tracking-[-0.04em]">
                {formatNumber(u.proxyCalls)}
              </span>
              <span className="text-muted">of {formatNumber(u.limit)}</span>
              <span className="ml-auto text-sm font-bold">{formatNumber(left)} left</span>
            </p>
            <Meter
              label="Calls this month"
              value={u.proxyCalls}
              max={u.limit}
              valueText={usageText(u.proxyCalls, u.limit)}
              bare
            />
            <p className="text-[13px] text-muted">
              {plan === 'free'
                ? 'On Free these are the requests without a key that a pane had to send through Dotpane; those with a key are counted once, under Your plan.'
                : 'A call is one request a pane sends through Dotpane, as every request with one of your keys is.'}{' '}
              {u.cacheHits === 0
                ? 'An answer from the cache doesn’t count.'
                : `${formatNumber(u.cacheHits)} more ${u.cacheHits === 1 ? 'was' : 'were'} answered from the cache and did not count.`}
            </p>
          </section>
          <section aria-labelledby="plan" className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
            <h2 id="plan" className="text-base font-extrabold">
              Your plan
            </h2>
            <p className="text-2xl font-extrabold tracking-[-0.03em]">
              {plan === undefined ? '…' : ALL_PLAN_NAMES[plan]}
            </p>
            {plan === 'free' ? (
              <>
                {once !== undefined && (
                  <Meter
                    label="Calls with a key"
                    value={once.used}
                    max={once.limit}
                    valueText={onceText(once.used, once.limit)}
                  />
                )}
                <p className="text-[13px] text-muted">
                  Free has {formatNumber(FREE_ONCE.callsWithKeys)} calls with a key, once: they
                  don’t start again. When they are used up, panes that use a key stop and the others
                  keep working. The month’s count beside this is for calls without a key that had to
                  go through Dotpane.
                </p>
              </>
            ) : (
              <p className="text-[13px] text-muted">
                {formatNumber(u.limit)} calls a month. At the limit, panes that use a key wait for
                the next month; the others keep working.
              </p>
            )}
            <Link href="/account/plan" className={`${LINK} mt-auto self-start text-sm`}>
              See the plans
            </Link>
          </section>
        </div>
        {panes.length > 0 && (
          <section aria-labelledby="by-pane" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
            <h2 id="by-pane" className="text-base font-extrabold">
              Which panes use them
            </h2>
            <ul className="flex flex-col gap-2.5">
              {panes.map((p, i) => (
                <li
                  key={p.paneId ?? `gone-${String(i)}`}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1"
                >
                  <PaneThumb name={p.paneName ?? '?'} slug={p.gallerySlug} className="row-span-2" />
                  <span className="truncate text-sm font-bold">
                    {p.paneId !== null && p.paneName !== null ? (
                      <Link href={`/panes/${p.paneId}`} className="hover:underline">
                        {p.paneName}
                      </Link>
                    ) : (
                      'A deleted pane'
                    )}
                  </span>
                  <span className="text-sm font-bold tabular-nums">{formatNumber(p.calls)}</span>
                  <span
                    aria-hidden="true"
                    className="col-span-2 col-start-2 h-2 overflow-hidden rounded-pill bg-surface-muted"
                  >
                    <span
                      className="block h-full rounded-pill bg-text"
                      style={{ width: `${String(Math.max((p.calls / most) * 100, 1))}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
            {tip !== undefined && (
              <p className="rounded-row bg-accent-soft px-3 py-2 text-[13px]">
                {tip.text}{' '}
                {tip.paneId !== null && (
                  <Link href={`/panes/${tip.paneId}`} className={LINK}>
                    Open the pane
                  </Link>
                )}
              </p>
            )}
            <p className="text-xs text-muted">
              Counted from the calls of this month that are still on record (30 days), so a pane’s
              number can be a little under its share of the total.
            </p>
          </section>
        )}
        <section aria-labelledby="latest" className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="latest" className="text-base font-extrabold">
              Latest calls
            </h2>
            {u.recent.length > 0 && (
              <div role="group" aria-label="Show" className="flex gap-1.5">
                {(
                  [
                    [false, 'All'],
                    [true, `Failed · ${String(failures.length)}`],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={onlyFailed === value}
                    className={cx(
                      'h-9 rounded-pill px-3.5 text-[13px] font-bold',
                      onlyFailed === value
                        ? 'bg-text text-on-dark'
                        : 'bg-surface-muted hover:bg-border',
                    )}
                    onClick={() => {
                      setOnlyFailed(value);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {u.recent.length === 0 ? (
            <p className="text-sm text-muted">
              No calls yet. The requests your panes send through Dotpane appear here.
            </p>
          ) : shown.length === 0 ? (
            <p className="text-sm text-muted">None of the latest calls failed.</p>
          ) : (
            <ul aria-label="Latest calls">
              {shown.map((call, i) => (
                <CallRow
                  key={`${call.at}:${String(i)}`}
                  call={call}
                  services={services}
                  month={u.month}
                />
              ))}
            </ul>
          )}
          {u.recent.length > 0 && (
            <p className="text-xs text-muted">
              The last {u.recent.length === 1 ? 'call' : `${String(u.recent.length)} calls`}.
              Addresses are shown without the values your panes filled in.
            </p>
          )}
        </section>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Usage" />
      <div className="flex flex-col gap-4 p-4 md:p-6">{body}</div>
    </>
  );
}
