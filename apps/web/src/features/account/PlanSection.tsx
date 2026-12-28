'use client';
// Settings → Plan and billing (FR-12, OQ-83, OQ-87; OQ-116, screen 17). The plan with its price
// and where the subscription stands as Paddle last reported it, with "Payment method and
// invoices" and "Cancel the plan" (both Paddle's customer portal); how much of the plan is used;
// and the three plans as equal cards with aligned rows, a Monthly / Yearly switch when
// subscribing, and "Switch to …" for a subscriber (FR-12.6). Subscribing and the portal ask the
// api for a URL and then leave the app for it.
import {
  BILLING,
  type BillingPeriod,
  type BillingPlan,
  type BillingResponse,
  DEFAULT_LIMITS,
  FREE_ONCE,
  limitsForPlan,
  type MeResponse,
  type Plan,
} from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { Badge, type BadgeTone } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Meter } from '../../components/ui/Meter.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatDate, formatNumber } from '../../lib/format.ts';
import { useCallsOnce, useCanvases, useMe } from '../../lib/hooks.ts';
import { ALL_PLAN_NAMES } from '../../lib/plans.ts';
import { queryKeys } from '../../lib/query.ts';
import { leaveFor } from '../../lib/session.ts';

type Subscription = NonNullable<BillingResponse['subscription']>;

export const PLAN_NAMES: Record<BillingPlan, string> = { pro: 'Pro', max: 'Max', ultra: 'Ultra' };

const PLAN_TEXT: Record<BillingPlan, string> = {
  pro: 'Make and change your own panes, with room for a whole set of dashboards.',
  max: 'Everything in Pro with more room, plus the code of Gallery panes, AI agents and pane files.',
  ultra:
    'Everything in Max with twice the room, plus the Marketplace: sell your panes with keys from your own store and keep every sale.',
};

const CARD = 'rounded-card bg-surface shadow-card';

/** The rows every plan card has, in one order, so they line up across the cards. */
const PLAN_ROWS = [
  ['canvasesPerUser', 'Canvases'],
  ['panesPerUser', 'Panes'],
  ['secretsPerUser', 'Keys'],
  ['proxyMonthly', 'Calls a month'],
] as const;

/** "$9 a month", "$90 a year". */
const priceFor = (plan: BillingPlan, period: BillingPeriod) =>
  `${BILLING.prices[plan][period]} ${period === 'year' ? 'a year' : 'a month'}`;

/** The plans in order, to tell an upgrade from a downgrade. */
const RANK: Record<BillingPlan, number> = { pro: 0, max: 1, ultra: 2 };

/** What changes at once when moving between two plans (FR-12.6, FR-12.8). */
function switchNote(from: BillingPlan, to: BillingPlan): string {
  if (RANK[to] > RANK[from])
    return to === 'ultra'
      ? from === 'pro'
        ? ', and the Seller studio and the code of your Gallery panes open at once'
        : ', and the Seller studio opens at once'
      : ', and the code of your Gallery panes opens at once';
  if (from === 'ultra' && to === 'max')
    return ', and the Seller studio closes (what you published stays on the Marketplace)';
  return from === 'ultra'
    ? ', the Seller studio closes (what you published stays), and the code of your Gallery panes closes again'
    : ', and the code of your Gallery panes closes again';
}

/** What the user's plan allows, in one sentence (FR-12.7). */
export function planText(plan: Plan, limits: MeResponse['limits']): string {
  const n = (v: number) => v.toLocaleString('en-US');
  const counted = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
  const room = `${counted(limits.canvasesPerUser, 'canvas', 'canvases')}, ${counted(
    limits.panesPerUser,
    'pane',
    'panes',
  )} and ${n(limits.proxyMonthly)} API calls a month`;
  // OQ-136: Free's calls with a key are counted once; its panes are the Gallery's or its own.
  return plan === 'free'
    ? `Free: ${counted(limits.canvasesPerUser, 'canvas', 'canvases')}, ${counted(
        limits.panesPerUser,
        'pane',
        'panes',
      )} (the Gallery’s or your own) and ${n(FREE_ONCE.callsWithKeys)} calls with a key, once. Panes that need no key keep running.`
    : `${ALL_PLAN_NAMES[plan]}: ${room}.`;
}

function statusBadge(s: Subscription): { label: string; tone: BadgeTone } {
  const name = PLAN_NAMES[s.plan ?? 'pro'];
  switch (s.status) {
    case 'active':
      return { label: name, tone: 'success' };
    case 'trialing':
      return { label: `${name} trial`, tone: 'success' };
    case 'past_due':
      return { label: 'Payment due', tone: 'warning' };
    case 'paused':
      return { label: 'Paused', tone: 'neutral' };
    case 'canceled':
      return { label: 'Ended', tone: 'neutral' };
  }
}

/** One sentence on where the subscription stands. */
export function subscriptionText(s: Subscription): string {
  const name = PLAN_NAMES[s.plan ?? 'pro'];
  const billed =
    s.period === 'year' ? 'billed yearly' : s.period === 'month' ? 'billed monthly' : '';
  const ends = s.currentPeriodEndsAt === null ? null : formatDate(s.currentPeriodEndsAt);
  switch (s.status) {
    case 'active':
    case 'trialing':
      if (s.cancelsAt !== null) return `${name} until ${formatDate(s.cancelsAt)}. It won’t renew.`;
      if (s.status === 'trialing')
        return ends === null ? `${name} trial.` : `${name} trial. The first payment is on ${ends}.`;
      return `Dotpane ${name}${billed === '' ? '' : `, ${billed}`}.${ends === null ? '' : ` Renews on ${ends}.`}`;
    case 'past_due':
      return `Your last payment didn’t go through. Update your payment method to keep ${name}.`;
    case 'paused':
      return 'Your subscription is paused.';
    case 'canceled':
      return 'Your subscription has ended.';
  }
}

/** FR-12.6, FR-12.8: a live subscription moves to another plan, after saying what it costs. */
function SwitchTo({ subscription, to }: { subscription: Subscription; to: BillingPlan }) {
  const client = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const from = subscription.plan ?? 'pro';
  const period = subscription.period ?? 'month';
  const change = useMutation({
    mutationFn: () => api.call(endpoints.changePlan, { body: { plan: to } }),
    onSuccess: (billing) => {
      client.setQueryData(queryKeys.billing, billing);
      // Gallery copies open or close with Max and Ultra (FR-13.5); the plan is /me's.
      void client.invalidateQueries({ queryKey: ['panes'] });
      void client.invalidateQueries({ queryKey: queryKeys.me });
      setOpen(false);
      toast({ title: `You’re on ${PLAN_NAMES[to]} now` });
    },
  });
  const perPeriod = period === 'year' ? 'a year' : 'a month';
  const rest = period === 'year' ? 'this year' : 'this month';
  const price = `${PLAN_NAMES[to]} is ${BILLING.prices[to][period]} ${perPeriod}.`;
  const note = switchNote(from, to);
  return (
    <>
      <Button
        onClick={() => {
          change.reset();
          setOpen(true);
        }}
      >
        Switch to {PLAN_NAMES[to]}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={`Switch to ${PLAN_NAMES[to]}?`}
        ruled
        description={
          RANK[to] > RANK[from]
            ? `${price} You pay the difference for the rest of ${rest} now${note}.`
            : `${price} The unused part of ${PLAN_NAMES[from]} for ${rest} becomes credit for your next payments${note}.`
        }
        footer={
          <>
            <Button
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={change.isPending}
              onClick={() => {
                change.mutate();
              }}
            >
              Switch to {PLAN_NAMES[to]}
            </Button>
          </>
        }
      >
        {change.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(change.error)}
          </p>
        )}
      </Dialog>
    </>
  );
}

function Portal({
  label,
  quiet = false,
}: {
  label: string;
  /** A second way into the same portal, written as a link. */
  quiet?: boolean;
}) {
  const portal = useMutation({
    mutationFn: () => api.call(endpoints.openBillingPortal, { body: {} }),
    onSuccess: ({ url }) => {
      leaveFor(url);
    },
  });
  return (
    <>
      {quiet ? (
        <button
          type="button"
          disabled={portal.isPending}
          className="min-h-10 rounded-pill px-3 text-sm font-bold text-muted hover:bg-surface-muted hover:text-text"
          onClick={() => {
            portal.mutate();
          }}
        >
          {label}
        </button>
      ) : (
        <Button
          loading={portal.isPending}
          onClick={() => {
            portal.mutate();
          }}
        >
          {label}
        </Button>
      )}
      {portal.isError && (
        <p role="alert" className="basis-full text-sm text-danger">
          {errorMessage(portal.error)}
        </p>
      )}
    </>
  );
}

/**
 * How much of the plan is used: canvases, panes, keys and this month's calls. On Free the calls
 * are those made with a key, which are counted once (OQ-136).
 */
function PlanUse({ me }: { me: MeResponse }) {
  const once = useCallsOnce();
  const canvases = useCanvases();
  const panes = useQuery({ queryKey: ['panes'], queryFn: () => api.call(endpoints.listPanes) });
  const keys = useQuery({ queryKey: ['secrets'], queryFn: () => api.call(endpoints.listSecrets) });
  const rows: [string, number | undefined, number][] = [
    ['Canvases', canvases.data?.length, me.limits.canvasesPerUser],
    ['Panes', panes.data?.length, me.limits.panesPerUser],
    ['Keys', keys.data?.length, me.limits.secretsPerUser],
    me.plan === 'free'
      ? ['Calls with a key', once?.used, once?.limit ?? FREE_ONCE.callsWithKeys]
      : ['Calls this month', me.usage.proxyCalls, me.limits.proxyMonthly],
  ];
  return (
    <section
      aria-label="How much of your plan is used"
      className={`${CARD} grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2 md:p-6 xl:grid-cols-4`}
    >
      {rows.map(([label, used, limit]) =>
        used === undefined ? (
          <Skeleton key={label} className="h-9" />
        ) : (
          <Meter
            key={label}
            label={label}
            value={used}
            max={limit}
            valueText={`${formatNumber(used)} of ${formatNumber(limit)}`}
          />
        ),
      )}
    </section>
  );
}

/** The three plans as equal cards: the same rows in the same order, one action each. */
function Plans({
  me,
  subscription,
  available,
}: {
  me: MeResponse | undefined;
  subscription: Subscription | null;
  available: boolean;
}) {
  const ids = useId();
  const live = subscription !== null && subscription.status !== 'canceled';
  const switchable =
    live &&
    subscription.cancelsAt === null &&
    subscription.period !== null &&
    (BILLING.changeableStatuses as readonly string[]).includes(subscription.status);
  // A subscriber's prices are their own period's; someone subscribing chooses.
  const [chosen, setChosen] = useState<BillingPeriod>('month');
  const period = live ? (subscription.period ?? 'month') : chosen;
  const checkout = useMutation({
    mutationFn: (body: { plan: BillingPlan; period: BillingPeriod }) =>
      api.call(endpoints.startCheckout, { body }),
    onSuccess: ({ url }) => {
      leaveFor(url);
    },
  });
  const current = live ? subscription.plan : null;
  return (
    <section aria-labelledby={`${ids}-plans`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${ids}-plans`} className="text-base font-extrabold">
          {live ? 'Change plan' : 'Choose a plan'}
        </h2>
        {!live && (
          <div
            role="group"
            aria-label="Pay"
            className="flex rounded-pill bg-surface p-1 shadow-card"
          >
            {(
              [
                ['month', 'Monthly'],
                ['year', 'Yearly · 2 months free'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={chosen === value}
                className={cx(
                  'h-9 rounded-pill px-3.5 text-[13px] font-bold',
                  chosen === value ? 'bg-text text-on-dark' : 'text-muted',
                )}
                onClick={() => {
                  setChosen(value);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {!live && subscription !== null && (
        <p className="text-sm">Subscribe again to get your plan back.</p>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        {BILLING.plans.map((plan) => {
          const limits = limitsForPlan(plan, DEFAULT_LIMITS);
          const mine = current === plan;
          return (
            <section
              key={plan}
              aria-labelledby={`${ids}-${plan}`}
              className={cx(CARD, 'flex flex-col gap-3 p-5', mine && 'ring-2 ring-text')}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 id={`${ids}-${plan}`} className="text-lg font-extrabold">
                  {PLAN_NAMES[plan]}
                </h3>
                {mine && (
                  <span className="rounded-pill bg-accent px-2.5 py-0.5 text-xs font-bold">
                    Your plan
                  </span>
                )}
              </div>
              <p className="text-2xl font-extrabold tracking-[-0.03em]">{priceFor(plan, period)}</p>
              <p className="min-h-[60px] text-[13px] text-muted">{PLAN_TEXT[plan]}</p>
              <dl className="flex flex-col text-[13px]">
                {PLAN_ROWS.map(([name, label]) => (
                  <div
                    key={name}
                    className="flex h-9 items-center justify-between border-t border-border"
                  >
                    <dt className="text-muted">{label}</dt>
                    <dd className="font-bold tabular-nums">{formatNumber(limits[name])}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-auto flex min-h-12 flex-col justify-end">
                {!available ? null : !live ? (
                  <Button
                    variant={plan === 'pro' ? 'primary' : 'secondary'}
                    aria-label={`Subscribe to ${PLAN_NAMES[plan]} ${period === 'year' ? 'yearly' : 'monthly'}`}
                    loading={checkout.isPending && checkout.variables.plan === plan}
                    disabled={checkout.isPending}
                    onClick={() => {
                      checkout.mutate({ plan, period });
                    }}
                  >
                    Subscribe to {PLAN_NAMES[plan]}
                  </Button>
                ) : mine || !switchable ? null : (
                  <SwitchTo subscription={subscription} to={plan} />
                )}
              </div>
            </section>
          );
        })}
      </div>
      {checkout.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(checkout.error)}
        </p>
      )}
      <p className="text-xs text-muted">
        Prices in US dollars, before tax; tax is added at checkout where it applies. Payments are
        handled by Paddle.
        {me?.plan === 'free' &&
          ' Free stays free: one canvas and six panes, the Gallery’s or your own.'}
      </p>
    </section>
  );
}

export function PlanSection() {
  const billing = useQuery({
    queryKey: queryKeys.billing,
    queryFn: () => api.call(endpoints.billing),
  });
  const me = useMe();

  if (billing.isPending)
    return (
      <div role="progressbar" aria-busy="true" aria-label="Loading your plan">
        <Skeleton className="h-40" />
      </div>
    );
  if (billing.isError)
    return (
      <div className={`${CARD} flex flex-col items-start gap-2 p-5`}>
        <p role="alert" className="text-sm text-danger">
          {errorMessage(billing.error)}
        </p>
        <Button
          size="sm"
          onClick={() => {
            void billing.refetch();
          }}
        >
          Try again
        </Button>
      </div>
    );
  const { available, subscription } = billing.data;
  const live = subscription !== null && subscription.status !== 'canceled';
  const plan = me.data?.plan;
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="your-plan" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
        <h2 id="your-plan" className="text-base font-extrabold">
          Your plan
        </h2>
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-3xl font-extrabold tracking-[-0.03em]">
            {plan === undefined ? '…' : ALL_PLAN_NAMES[plan]}
          </span>
          {live && subscription.plan !== null && subscription.period !== null && (
            <span className="text-muted">{priceFor(subscription.plan, subscription.period)}</span>
          )}
        </p>
        {me.data !== undefined && (
          <p className="text-[13px] text-muted">{planText(me.data.plan, me.data.limits)}</p>
        )}
        {subscription !== null && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={statusBadge(subscription).tone}>{statusBadge(subscription).label}</Badge>
            <span>{subscriptionText(subscription)}</span>
          </div>
        )}
        {!available ? (
          <p className="text-sm text-muted">Payments aren’t switched on yet.</p>
        ) : (
          subscription !== null && (
            <div className="flex flex-wrap items-center gap-2">
              <Portal label="Payment method and invoices" />
              {live && subscription.cancelsAt === null && <Portal label="Cancel the plan" quiet />}
            </div>
          )
        )}
      </section>
      {me.data !== undefined && <PlanUse me={me.data} />}
      {available && <Plans me={me.data} subscription={subscription} available={available} />}
    </div>
  );
}
