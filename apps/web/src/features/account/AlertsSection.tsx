'use client';
// Settings → Alerts (FR-19.3–19.5; OQ-116, screen 18; `revamp/SettingsSections.dc.html`). "In
// this browser" with its state and, when blocked, how to allow it; "On your phone or in your
// team's chat" with the how-to (Dotpane sends no email or message: a pane reaches a phone or a
// team through the user's own channel); then the latest alerts as a list, each with its pane's
// picture, its canvas, how long ago, and a dot on the ones not seen yet. Opening the section is
// looking: from then none are new. The text came from pane code: it is shown as plain text only.
import type { AlertsSeen } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { PaneThumb } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { timeAgo } from '../../lib/format.ts';

export const alertsKey = ['alerts'] as const;
/** How many alerts are new: the Settings list shows it beside "Alerts". */
export const alertsSeenKey = ['alerts', 'seen'] as const;

type Permission = NotificationPermission | 'unsupported';
const noSubscribe = () => () => undefined;
const readPermission = (): Permission =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

const CARD = 'rounded-card bg-surface shadow-card';
const STATE: Record<Permission, { word: string; text: string }> = {
  granted: {
    word: 'On',
    text: 'An alert shows as a notification while a canvas is open in another tab or window.',
  },
  default: {
    word: 'Off',
    text: 'Turn notifications on to see an alert when Dotpane isn’t in front.',
  },
  denied: {
    word: 'Blocked',
    text: 'Your browser is blocking notifications from Dotpane. Click the icon beside the address, allow Notifications, then come back here.',
  },
  unsupported: { word: 'Not available', text: 'This browser doesn’t show notifications.' },
};

/** Whether an alert came after the user last looked (everything is new before the first look). */
export const isNew = (createdAt: string, seenAt: string | null) =>
  seenAt === null || new Date(createdAt).getTime() > new Date(seenAt).getTime();

export function AlertsSection() {
  const client = useQueryClient();
  const alerts = useQuery({
    queryKey: alertsKey,
    queryFn: () => api.call(endpoints.alerts),
  });
  // Looking marks them seen; the answer says how things stood, so this visit still shows which
  // ones were new.
  const [before, setBefore] = useState<AlertsSeen>();
  const look = useMutation({
    mutationFn: () => api.call(endpoints.markAlertsSeen),
    onSuccess: (state) => {
      setBefore(state);
      client.setQueryData<AlertsSeen>(alertsSeenKey, { ...state, newCount: 0 });
    },
  });
  const { mutate } = look;
  useEffect(() => {
    mutate();
  }, [mutate]);
  // The browser's answer, read again after asking (it changes only through the prompt).
  const [asked, setAsked] = useState(0);
  const [where, setWhere] = useState(false);
  const permission = useSyncExternalStore(
    noSubscribe,
    readPermission,
    () => 'unsupported' as const,
  );
  const slugs = new Map((before?.pictures ?? []).map((p) => [p.alertId, p.gallerySlug]));

  return (
    <div id="alerts" className="flex w-full max-w-3xl flex-col gap-4">
      <section
        aria-labelledby="alerts-browser"
        className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}
        key={asked}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="alerts-browser" className="text-base font-extrabold">
            In this browser
          </h2>
          <span
            className={
              permission === 'granted'
                ? 'rounded-pill bg-success-soft px-2.5 py-0.5 text-xs font-bold text-success'
                : permission === 'denied'
                  ? 'rounded-pill bg-warning-soft px-2.5 py-0.5 text-xs font-bold text-warning'
                  : 'rounded-pill bg-surface-muted px-2.5 py-0.5 text-xs font-bold'
            }
          >
            {STATE[permission].word}
          </span>
        </div>
        <p className="text-sm text-muted">{STATE[permission].text}</p>
        {permission === 'default' && (
          <Button
            size="sm"
            className="self-start"
            onClick={() => {
              void Notification.requestPermission().then(() => {
                setAsked((n) => n + 1);
              });
            }}
          >
            Turn on
          </Button>
        )}
        {permission === 'denied' && (
          <>
            <Button
              size="sm"
              className="self-start"
              aria-expanded={where}
              onClick={() => {
                setWhere((w) => !w);
              }}
            >
              Show me where
            </Button>
            {where && (
              <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
                <li>
                  At the left end of the address bar, click the small icon (a padlock or two
                  sliders).
                </li>
                <li>Find “Notifications” and choose Allow.</li>
                <li>Load this page again: it will say On.</li>
              </ol>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="alerts-own" className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
        <h2 id="alerts-own" className="text-base font-extrabold">
          On your phone or in your team’s chat
        </h2>
        <p className="text-sm text-muted">
          A pane can post an alert to your own ntfy, Slack or Discord, with a key you add for it.
          Dotpane itself sends no email or message.
        </p>
        <a
          href="https://dotpane.com/docs/dash-alert"
          target="_blank"
          rel="noopener noreferrer"
          className="self-start text-sm font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text"
        >
          How to set it up
        </a>
      </section>

      <section aria-labelledby="alerts-latest" className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 id="alerts-latest" className="text-base font-extrabold">
            Latest alerts
          </h2>
          {before !== undefined && before.newCount > 0 && (
            <p className="text-[13px] font-semibold text-muted">
              {before.newCount} new since you last looked
            </p>
          )}
        </div>
        {alerts.isPending ? (
          <Skeleton className="h-24" />
        ) : alerts.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(alerts.error)}
          </p>
        ) : alerts.data.alerts.length === 0 ? (
          <p className="text-sm text-muted">
            No alerts yet. A pane can send one when something needs your attention, such as a value
            crossing a limit.
          </p>
        ) : (
          <ul aria-label="Latest alerts">
            {alerts.data.alerts.map((a) => {
              const fresh = before !== undefined && isNew(a.createdAt, before.seenAt);
              return (
                <li
                  key={a.id}
                  className="flex items-start gap-3 border-t border-border py-3 first:border-t-0"
                >
                  <PaneThumb name={a.paneName} slug={slugs.get(a.id)} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2 text-sm font-bold">
                      {fresh && (
                        <span className="size-2 shrink-0 rounded-pill bg-danger">
                          <span className="sr-only">New: </span>
                        </span>
                      )}
                      <span className="min-w-0 break-words">{a.title}</span>
                    </span>
                    {a.body !== '' && (
                      <span className="text-sm break-words whitespace-pre-line text-muted">
                        {a.body}
                      </span>
                    )}
                    <span className="text-xs text-muted">
                      {a.paneName} ·{' '}
                      {a.canvasId === null ? (
                        a.canvasName
                      ) : (
                        <Link href={`/c/${a.canvasId}`} className="underline">
                          {a.canvasName}
                        </Link>
                      )}
                    </span>
                  </div>
                  <span className="shrink-0 text-xs whitespace-nowrap text-muted">
                    {timeAgo(a.createdAt)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
