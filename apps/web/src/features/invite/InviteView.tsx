'use client';
// Invite friends (FR-16.7, FR-16.8, OQ-100; OQ-116, screen 16; `revamp/Invite.dc.html`). The
// headline, the link (shown without "https://") with Copy and the ways to share it in one card;
// beside it "Your next free month" as three slots (counted, "day 12 of 30", still to come);
// then the people invited, each with their state in words and a bar toward their 30 days, shown
// by the first letter of each address only; and how it works with the small print in a narrow
// column.
import type { InviteProgress, InviteStatus, InvitesResponse } from '@dotpane/shared';
import { REFERRALS } from '@dotpane/shared/constants';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatNumber } from '../../lib/format.ts';

export const invitesKey = ['invites'] as const;

export const OFFER = 'Three friends on a paid plan, one month free.';
const POST_TEXT = 'I build my dashboards on Dotpane. Join me:';

/** Where each post link goes: X's intent, LinkedIn's share-offsite and an email. */
export function postLinks(link: string): { label: string; href: string }[] {
  const x = new URL('https://x.com/intent/post');
  x.searchParams.set('text', POST_TEXT);
  x.searchParams.set('url', link);
  const linkedIn = new URL('https://www.linkedin.com/sharing/share-offsite/');
  linkedIn.searchParams.set('url', link);
  const mail = `mailto:?subject=${encodeURIComponent('Dotpane')}&body=${encodeURIComponent(`${POST_TEXT} ${link}`)}`;
  return [
    { label: 'Post on X', href: x.toString() },
    { label: 'Post on LinkedIn', href: linkedIn.toString() },
    { label: 'Email', href: mail },
  ];
}

type Person = InviteProgress['people'][number];

const CARD = 'rounded-card bg-surface shadow-card';
const joined = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

const STEPS = [
  {
    title: 'They sign up with your link.',
    text: 'Free is free for good, so there’s nothing to lose.',
  },
  {
    title: 'They stay on a paid plan for a month.',
    text: 'Any paid plan, 30 days in a row. A break starts their count again.',
  },
  {
    title: 'Every third one: a month free.',
    text: 'Your next payment moves a month later. Without a subscription, you get a month of Pro.',
  },
];

/** A person's state in words: "Stayed a month · counted", "On a paid plan · day 12 of 30". */
export function stateText(p: Person, daysNeeded: number): string {
  if (p.status === 'counted') return 'Stayed a month · counted';
  if (p.status === 'free') return 'On Free · counts once they pay';
  return p.paidDay === null
    ? 'On a paid plan'
    : `On a paid plan · day ${String(p.paidDay)} of ${String(daysNeeded)}`;
}

/** How far toward counting, from 0 to 1. */
const progressOf = (p: Person, daysNeeded: number) =>
  p.status === 'counted' ? 1 : p.status === 'paid' ? (p.paidDay ?? 1) / daysNeeded : 0;

function nextText(i: InvitesResponse): string {
  if (i.capReached) return 'You’ve had 12 free months this year; the next ones wait a little.';
  return i.nextIn === 1
    ? 'One more person who stays a month, and you get a free month.'
    : `${String(i.nextIn)} more people who stay a month, and you get a free month.`;
}

/**
 * The three places toward the next free month: the people already counted in this round, then
 * the ones paying now (the furthest along first), then the places still open.
 */
export function slots(
  invites: InvitesResponse,
  people: readonly Person[],
  daysNeeded: number,
): { who: string | null; text: string; state: InviteStatus | 'open' }[] {
  const perMonth = REFERRALS.perFreeMonth;
  // `nextIn` is how many are still needed: the rest of the round has counted.
  const counted = perMonth - invites.nextIn;
  const countedPeople = people.filter((p) => p.status === 'counted').slice(0, counted);
  const paying = people
    .filter((p) => p.status === 'paid')
    .sort((a, b) => (b.paidDay ?? 0) - (a.paidDay ?? 0));
  const out: { who: string | null; text: string; state: InviteStatus | 'open' }[] = [];
  for (let i = 0; i < counted; i += 1)
    out.push({ who: countedPeople[i]?.who ?? null, text: 'Counted', state: 'counted' });
  for (const p of paying) {
    if (out.length >= perMonth) break;
    out.push({
      who: p.who,
      text: p.paidDay === null ? 'Paying' : `Day ${String(p.paidDay)} of ${String(daysNeeded)}`,
      state: 'paid',
    });
  }
  while (out.length < perMonth)
    out.push({
      who: null,
      text: out.length === perMonth - 1 ? 'One more' : 'To come',
      state: 'open',
    });
  return out;
}

function LinkBox({ link }: { link: string }) {
  const [status, setStatus] = useState('');
  const copy = () => {
    navigator.clipboard.writeText(link).then(
      () => {
        setStatus('Copied. Paste it anywhere: a post, a chat, an email.');
      },
      () => {
        setStatus('Couldn’t copy. Select the link and copy it yourself.');
      },
    );
  };
  return (
    <div className="relative flex flex-col gap-2">
      <label htmlFor="invite-link" className="sr-only">
        Your invite link
      </label>
      <div className="flex flex-wrap gap-2">
        {/* Shown without "https://": the address is what people recognise. Copy gives it whole. */}
        <input
          id="invite-link"
          readOnly
          value={link.replace(/^https?:\/\//u, '')}
          data-link={link}
          onFocus={(e) => {
            e.currentTarget.select();
          }}
          className="h-13 min-w-0 flex-[1_1_240px] rounded-pill bg-surface-muted px-5 text-[15px] font-bold"
        />
        <Button variant="primary" className="min-h-13" onClick={copy}>
          {status.startsWith('Copied') ? 'Copied' : 'Copy link'}
        </Button>
      </div>
      <p aria-live="polite" className="min-h-5 text-[13px] font-semibold text-success">
        {status}
      </p>
    </div>
  );
}

function Invites({
  data,
  progress,
}: {
  data: InvitesResponse;
  progress: InviteProgress | undefined;
}) {
  const daysNeeded = progress?.daysNeeded ?? 30;
  // The newer answer says which day each paying person is on; without it, the same people
  // with their state alone.
  const people: Person[] = progress?.people ?? data.people.map((p) => ({ ...p, paidDay: null }));
  const places = slots(data, people, daysNeeded);
  const counted = places.filter((p) => p.state === 'counted').length;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section
          aria-labelledby="invite-offer"
          className={`${CARD} relative flex flex-col gap-4 overflow-hidden p-6 md:p-8`}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-40 -right-30 size-105 bg-[radial-gradient(closest-side,var(--color-glow-lime),transparent)]"
          />
          <div className="relative flex max-w-[560px] flex-col gap-2">
            <h2
              id="invite-offer"
              className="text-[26px] leading-tight font-extrabold tracking-[-0.04em] md:text-[32px]"
            >
              {OFFER}
            </h2>
            <p className="text-[15px] text-muted">
              Send your link. For every three people who join through it and stay on any paid plan
              for a month, you get a month free.
            </p>
            {!data.signupOpen && (
              <p className="text-sm font-semibold">
                Dotpane is invite-only for now: your link works for people on the invite list.
              </p>
            )}
          </div>
          <LinkBox link={data.link} />
          <div className="relative flex flex-wrap items-center gap-2">
            <span className="hidden text-[13px] font-semibold text-muted md:inline">
              Or share it:
            </span>
            {canShare && (
              <span className="md:hidden">
                <Button
                  size="sm"
                  onClick={() => {
                    // Dismissing the share sheet is not an error to show.
                    void navigator
                      .share({ text: POST_TEXT, url: data.link })
                      .catch(() => undefined);
                  }}
                >
                  Share…
                </Button>
              </span>
            )}
            <ul
              className={cx('flex-wrap gap-2', canShare ? 'hidden md:flex' : 'flex')}
              aria-label="Post your link"
            >
              {postLinks(data.link).map((p) => (
                <li key={p.label}>
                  <a
                    href={p.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonClasses('secondary', 'sm')}
                  >
                    {p.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="invite-next" className={`${CARD} flex flex-col gap-4 p-6`}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="invite-next" className="text-base font-extrabold">
              Your next free month
            </h2>
            <span className="text-[13px] font-bold text-muted">
              {counted} of {places.length}
            </span>
          </div>
          <ol aria-label="Toward your next free month" className="grid grid-cols-3 gap-2">
            {places.map((place, i) => (
              <li
                key={`${place.text}-${String(i)}`}
                className={cx(
                  'flex flex-col items-center gap-1.5 rounded-row px-2 py-3 text-center',
                  place.state === 'open'
                    ? 'border-2 border-dashed border-border'
                    : 'bg-surface-muted',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cx(
                    'grid size-10 place-items-center rounded-pill text-sm font-extrabold',
                    place.state === 'counted'
                      ? 'bg-accent'
                      : place.state === 'open'
                        ? 'text-muted'
                        : 'bg-surface',
                  )}
                >
                  {place.who === null
                    ? place.state === 'open'
                      ? '+'
                      : '✓'
                    : place.who.charAt(0).toUpperCase()}
                </span>
                <span className="text-xs font-bold">{place.text}</span>
              </li>
            ))}
          </ol>
          <p className="text-[13px] text-muted">{nextText(data)}</p>
          <p className="text-[13px] font-semibold">
            Free months earned so far: {formatNumber(data.monthsEarned)}
          </p>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <section aria-labelledby="invite-people" className={`${CARD} flex flex-col gap-2 p-6`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 id="invite-people" className="text-base font-extrabold">
              People you invited
            </h2>
            <p className="text-[13px] font-semibold text-muted">
              {formatNumber(data.signedUp)} signed up · {formatNumber(data.qualified)} stayed a
              month
            </p>
          </div>
          {people.length === 0 ? (
            <p className="text-sm text-muted">
              Nobody yet. People who sign up with your link show here.
            </p>
          ) : (
            <ul>
              {people.map((p, i) => (
                <li
                  key={`${p.joinedAt}-${String(i)}`}
                  className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-border py-3 first:border-t-0 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]"
                >
                  <span
                    aria-hidden="true"
                    className={cx(
                      'row-span-2 grid size-10 place-items-center rounded-pill text-sm font-extrabold md:row-span-1',
                      p.status === 'counted' ? 'bg-accent' : 'bg-surface-muted',
                    )}
                  >
                    {p.who.charAt(0).toUpperCase()}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-bold">{p.who}</span>
                    <span className="text-xs text-muted">
                      Joined {joined.format(new Date(p.joinedAt))}
                    </span>
                  </span>
                  <span className="col-start-2 flex min-w-0 flex-col gap-1 md:col-start-3">
                    <span className="text-[13px] font-semibold">{stateText(p, daysNeeded)}</span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 overflow-hidden rounded-pill bg-surface-muted"
                    >
                      <span
                        className={cx(
                          'block h-full rounded-pill',
                          p.status === 'counted' ? 'bg-accent' : 'bg-text',
                        )}
                        style={{ width: `${String(progressOf(p, daysNeeded) * 100)}%` }}
                      />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-xs text-muted">We show only the first letter of each address.</p>
        </section>

        <section aria-labelledby="invite-how" className={`${CARD} flex flex-col gap-3 p-6`}>
          <h2 id="invite-how" className="text-base font-extrabold">
            How it works
          </h2>
          <ol className="flex flex-col gap-3">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-3 text-[13px]">
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center rounded-pill bg-text text-xs font-extrabold text-on-dark"
                >
                  {i + 1}
                </span>
                <span>
                  <b className="block">{step.title}</b>
                  <span className="text-muted">{step.text}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted">
            Up to 12 free months a year. Inviting yourself or a second account of yours doesn’t
            count.
          </p>
        </section>
      </div>
    </div>
  );
}

export function InviteView() {
  const invites = useQuery({ queryKey: invitesKey, queryFn: () => api.call(endpoints.invites) });
  // Which day each paying person is on. The page doesn't wait for it.
  const progress = useQuery({
    queryKey: [...invitesKey, 'progress'],
    queryFn: () => api.call(endpoints.inviteProgress),
    retry: false,
  });
  let body;
  if (invites.isPending)
    body = (
      <div
        className="flex flex-col gap-3"
        role="progressbar"
        aria-busy="true"
        aria-label="Loading your invites"
      >
        <Skeleton className="h-64" />
        <Skeleton className="h-28" />
      </div>
    );
  else if (invites.isError)
    body = (
      <ErrorState
        message={errorMessage(invites.error)}
        onRetry={() => {
          void invites.refetch();
        }}
      />
    );
  else body = <Invites data={invites.data} progress={progress.data} />;
  return (
    <>
      <PageHeader title="Invite friends" />
      <div className="flex max-w-[1120px] flex-col gap-4 p-4 md:p-6">{body}</div>
    </>
  );
}
