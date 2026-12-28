'use client';
// Canvases shared with the signed-in user (FR-20.4, FR-20.8; OQ-116, screen 20): the page listing
// them all (the side menu links to it once something is shared). Each row says who it is from and
// whose data it shows, its state (New, Needs your keys, Paused) and one action; TV mode, Report
// and Leave are in its menu, and leaving asks first.
import type { SharedWithMe } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';
import { useState } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { reportHref } from './SharedNotice.tsx';

export const sharedWithMeKey = ['shared'] as const;

export function useSharedWithMe() {
  return useQuery({ queryKey: sharedWithMeKey, queryFn: () => api.call(endpoints.sharedWithMe) });
}

/** "From sam@example.com · shows their data": who shared it and whose data it shows. */
export function sharedBy(share: Pick<SharedWithMe, 'ownerEmail' | 'keys' | 'paused'>): string {
  const who = share.ownerEmail === null ? 'From a link' : `From ${share.ownerEmail}`;
  if (share.paused) return `${who} · paused: their plan no longer includes sharing`;
  return `${who} · ${share.keys === 'owner' ? 'shows their data' : 'uses your own keys'}`;
}

/**
 * The owner as a sentence names them: the part of their address before the @ when it reads as a
 * name ("Sam" for sam@example.com), otherwise "The owner" (a link never names its owner, and
 * "Ops-team+alerts2" is no name).
 */
export function ownerName(email: string | null): string {
  const name = email?.split('@')[0] ?? '';
  if (!/^[a-z]{2,20}$/iu.test(name)) return 'The owner';
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

export function useLeave(id: string, onLeft?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.call(endpoints.leaveShared, { params: { id } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: sharedWithMeKey });
      onLeft?.();
    },
  });
}

/** "Leave “Team numbers”?": it asks first, wherever Leave is offered. */
export function LeaveDialog({
  share,
  onOpenChange,
  onLeft,
}: {
  share: { id: string; name: string; ownerEmail: string | null } | undefined;
  onOpenChange: (open: boolean) => void;
  onLeft?: () => void;
}) {
  const leave = useLeave(share?.id ?? '', () => {
    onOpenChange(false);
    onLeft?.();
  });
  return (
    <Dialog
      open={share !== undefined}
      onOpenChange={(open) => {
        leave.reset();
        onOpenChange(open);
      }}
      title={`Leave “${share?.name ?? ''}”?`}
      ruled
      description={`It goes from your list. Your keys stay in Keys. ${ownerName(share?.ownerEmail ?? null)} can share it with you again.`}
      footer={
        <>
          <Button
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Stay
          </Button>
          <Button
            variant="danger"
            loading={leave.isPending}
            onClick={() => {
              leave.mutate();
            }}
          >
            Leave
          </Button>
        </>
      }
    >
      {leave.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(leave.error)}
        </p>
      )}
    </Dialog>
  );
}

export const SHARE_MENU = 'z-50 min-w-52 rounded-row bg-surface p-1.5 shadow-overlay outline-none';
export const SHARE_MENU_ITEM =
  'flex min-h-10 cursor-pointer items-center rounded-control px-3 text-sm font-semibold outline-none data-[highlighted]:bg-surface-muted';

const PILL =
  'inline-flex items-center rounded-pill px-2.5 py-0.5 text-xs font-bold whitespace-nowrap';

function Row({
  share,
  needsKeys,
  onLeave,
}: {
  share: SharedWithMe;
  needsKeys: boolean;
  onLeave: () => void;
}) {
  const letter = (share.ownerEmail ?? share.canvasName).trim().charAt(0).toUpperCase();
  const waits = needsKeys && !share.paused;
  return (
    <li
      aria-label={share.canvasName}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-3 p-4 md:grid-cols-[auto_minmax(0,1fr)_auto_auto] md:px-5"
    >
      <span
        aria-hidden="true"
        className="grid size-11 shrink-0 place-items-center rounded-full bg-surface-muted text-base font-extrabold text-muted"
      >
        {letter}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-extrabold">
          <span className="min-w-0 truncate">{share.canvasName}</span>
          {share.paused ? (
            <span className={cx(PILL, 'bg-surface-muted text-muted')}>Paused</span>
          ) : waits ? (
            <span className={cx(PILL, 'bg-warning-soft text-text')}>Needs your keys</span>
          ) : (
            share.isNew && <span className={cx(PILL, 'bg-accent text-text')}>New</span>
          )}
        </h2>
        <p className="text-[13px] break-words text-muted">{sharedBy(share)}</p>
      </div>
      <M.Root>
        <M.Trigger asChild>
          <button
            type="button"
            aria-label={`More for ${share.canvasName}`}
            className="col-start-3 row-start-1 grid size-11 place-items-center rounded-pill text-muted hover:bg-surface-muted hover:text-text md:col-start-4 md:size-9"
          >
            <Icon name="more" />
          </button>
        </M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={6} className={SHARE_MENU}>
            {!share.paused && (
              <M.Item asChild>
                <a href={`/tv/shared/${share.id}`} className={SHARE_MENU_ITEM}>
                  Open in TV mode
                </a>
              </M.Item>
            )}
            <M.Item asChild>
              <a
                href={reportHref(
                  typeof window === 'undefined'
                    ? `/s/${share.id}`
                    : new URL(`/s/${share.id}`, window.location.href).href,
                )}
                className={SHARE_MENU_ITEM}
              >
                Report this canvas
              </a>
            </M.Item>
            <M.Separator className="mx-1 my-1.5 h-px bg-border" />
            <M.Item className={SHARE_MENU_ITEM} onSelect={onLeave}>
              Leave…
            </M.Item>
          </M.Content>
        </M.Portal>
      </M.Root>
      <Link
        href={`/s/${share.id}`}
        aria-label={`${waits ? 'Add keys' : 'Open'}: ${share.canvasName}`}
        className={cx(
          buttonClasses('primary', 'sm'),
          'col-span-full md:col-span-1 md:col-start-3 md:row-start-1',
        )}
      >
        {waits ? 'Add keys' : 'Open'}
      </Link>
    </li>
  );
}

/** /shared: every canvas shared with the user. */
export function SharedWithYouView() {
  const shared = useSharedWithMe();
  // Which of them wait for the viewer's keys. The list doesn't wait for it.
  const needs = useQuery({
    queryKey: [...sharedWithMeKey, 'needs'],
    queryFn: () => api.call(endpoints.sharedNeeds),
    retry: false,
  });
  const [leaving, setLeaving] = useState<SharedWithMe>();
  const waiting = new Set((needs.data?.shares ?? []).filter((s) => s.needsKeys).map((s) => s.id));

  let body;
  if (shared.isPending) body = <Skeleton className="h-40" />;
  else if (shared.isError)
    body = (
      <ErrorState message={errorMessage(shared.error)} onRetry={() => void shared.refetch()} />
    );
  else if (shared.data.shares.length === 0)
    body = (
      <section className="flex flex-col items-center gap-2 rounded-card bg-surface px-6 py-12 text-center shadow-card">
        <h2 className="text-lg font-extrabold">Nothing is shared with you yet</h2>
        <p className="max-w-md text-sm text-muted">
          When someone shares a canvas with your email address, it shows up here and in the side
          menu, and you get an email.
        </p>
      </section>
    );
  else
    body = (
      <ul
        aria-label="Shared with you"
        className="divide-y divide-border rounded-card bg-surface shadow-card"
      >
        {shared.data.shares.map((s) => (
          <Row
            key={s.id}
            share={s}
            // Without the answer (an older api): as before, a new share on your own keys.
            needsKeys={needs.isSuccess ? waiting.has(s.id) : s.keys === 'viewer' && s.isNew}
            onLeave={() => {
              setLeaving(s);
            }}
          />
        ))}
      </ul>
    );
  return (
    <>
      <PageHeader title="Shared with you" />
      <div className="flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6">
        <p className="text-sm text-muted">
          Canvases other people let you see. You can look, not change them, and they don’t count
          toward your plan.
        </p>
        {body}
      </div>
      <LeaveDialog
        share={
          leaving === undefined
            ? undefined
            : { id: leaving.id, name: leaving.canvasName, ownerEmail: leaving.ownerEmail }
        }
        onOpenChange={(open) => {
          if (!open) setLeaving(undefined);
        }}
      />
    </>
  );
}
