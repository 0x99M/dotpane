'use client';
// The studio's Listings (FR-15.1, FR-15.3, FR-15.9; OQ-116, screen 19): "How selling works" until
// it is hidden, the four numbers, and each listing as a row (a card on a phone) with its picture,
// what is live and what waits for review, free or paid, who has it, and the one next thing to
// do. Edit, See it on the Marketplace and Remove are in the row's menu.
import {
  MARKET,
  type SellerListing,
  type SellerStatsSchema,
  type StudioSourcesResponseSchema,
} from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';
import { useState } from 'react';
import type * as z from 'zod';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { studioKeys } from './keys.ts';
import { PublishDialog } from './PublishDialog.tsx';

const CARD = 'rounded-card bg-surface shadow-card';
const MENU =
  'z-50 min-w-52 rounded-row bg-surface p-1.5 shadow-overlay outline-none data-[side=bottom]:mt-0';
const MENU_ITEM =
  'flex min-h-10 cursor-pointer items-center rounded-control px-3 text-sm font-semibold outline-none data-[highlighted]:bg-surface-muted';

const HOW_KEY = 'dp.studio.how';
function howHidden(): boolean {
  try {
    return localStorage.getItem(HOW_KEY) === 'hidden';
  } catch {
    return false;
  }
}

/** `YYYY-MM` of now in UTC, as the api counts months. */
const thisMonth = () => new Date().toISOString().slice(0, 7);

const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${String(n)} ${many}`;

type Stats = z.infer<typeof SellerStatsSchema>;
type Source = z.infer<typeof StudioSourcesResponseSchema>['listings'][number];

// --- how selling works ---------------------------------------------------------------------------

function HowItWorks({
  done,
  onHide,
}: {
  done: readonly [boolean, boolean, boolean, boolean];
  onHide: () => void;
}) {
  const steps = [
    ['Set up your profile', 'Your name and your store’s link'],
    ['List a pane', 'Its name, what it does, free or paid'],
    ['We review each version', 'Buyers see it once it’s approved'],
    ['Make keys for your store', 'Sell them there; buyers redeem them here'],
  ] as const;
  return (
    <section aria-label="How selling works" className={`${CARD} flex flex-col gap-3 p-5`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-extrabold">How selling works</h2>
        <button
          type="button"
          className="min-h-9 rounded-pill px-2.5 text-[13px] font-bold text-muted hover:bg-surface-muted hover:text-text"
          onClick={onHide}
        >
          Hide
        </button>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map(([title, text], i) => (
          <li key={title} className="flex items-start gap-2.5">
            <span
              className={cx(
                'grid size-6 shrink-0 place-items-center rounded-pill text-xs font-extrabold',
                done[i] === true ? 'bg-accent text-text' : 'bg-surface-muted text-muted',
              )}
            >
              {done[i] === true ? (
                <>
                  <Icon name="check" size={14} />
                  <span className="sr-only">Done: </span>
                </>
              ) : (
                i + 1
              )}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-bold">{title}</span>
              <span className="text-xs text-muted">{text}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// --- the four numbers ----------------------------------------------------------------------------

function Numbers({ listings, stats }: { listings: SellerListing[]; stats: Stats | undefined }) {
  const month = thisMonth();
  const all = stats ?? [];
  const redeemed = all
    .flatMap((s) => s.redemptionsByMonth)
    .filter((m) => m.month === month)
    .reduce((t, m) => t + m.n, 0);
  const copies = all.flatMap((s) => s.copiesByVersion).reduce((t, c) => t + c.n, 0);
  const free = all.reduce((t, s) => t + s.freeAdds, 0);
  const live = listings.filter((l) => l.liveVersion !== null).length;
  const known = (n: number) => (stats === undefined ? '…' : String(n));
  const numbers = [
    ['On the Marketplace', `${String(live)} of ${String(MARKET.maxListings)}`],
    ['Keys redeemed this month', known(redeemed)],
    ['In use on buyers’ canvases', known(copies)],
    ['Free adds', known(free)],
  ] as const;
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {numbers.map(([label, value]) => (
        <div key={label} className={`${CARD} flex flex-col-reverse justify-end gap-1 p-4`}>
          <dd className="text-2xl font-extrabold tracking-tight">{value}</dd>
          <dt className="text-xs font-semibold text-muted">{label}</dt>
        </div>
      ))}
    </dl>
  );
}

// --- one listing ---------------------------------------------------------------------------------

/** The seller's own picture of the listing's newest version, or its first letter. */
export function OwnPicture({
  listing,
  className = 'size-16 md:h-16 md:w-24',
}: {
  listing: Pick<SellerListing, 'id' | 'name' | 'latestVersion'>;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className={cx(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-row bg-surface-muted',
        className,
      )}
    >
      {listing.latestVersion === null || failed ? (
        <span aria-hidden="true" className="text-2xl font-extrabold text-border-strong">
          {listing.name.trim().charAt(0).toUpperCase()}
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a small file from the app's own api
        <img
          src={`/api/v1/studio/listings/${listing.id}/pictures/usual`}
          alt=""
          loading="lazy"
          decoding="async"
          className="max-h-full max-w-full object-contain"
          onError={() => {
            setFailed(true);
          }}
        />
      )}
    </span>
  );
}

/** What is live, and what waits. */
export function stateLines(l: SellerListing, changed: boolean): { now: string; then?: string } {
  if (l.latestVersion === null) return { now: 'Draft' };
  const then =
    l.liveVersion !== l.latestVersion
      ? `Version ${String(l.latestVersion)} is waiting for review`
      : changed
        ? 'Your pane has a newer saved version'
        : undefined;
  return {
    now: l.liveVersion === null ? 'Not live yet' : `Live · version ${String(l.liveVersion)}`,
    ...(then === undefined ? {} : { then }),
  };
}

/** Who has it, and how many copies are in use. */
export function reachLines(
  l: SellerListing,
  stats: Stats[number] | undefined,
): { who: string; use: string } {
  if (l.liveVersion === null)
    return {
      who: 'No one yet',
      use:
        l.latestVersion === null
          ? 'Publish it to send it for review'
          : 'Buyers see it once it’s approved',
    };
  const behind = (stats?.copiesByVersion ?? [])
    .filter((c) => c.version < (l.liveVersion ?? 0))
    .reduce((t, c) => t + c.n, 0);
  const use = `${String(l.copies)} in use${
    behind > 0 ? ` · ${String(behind)} still on an older version` : ''
  }`;
  if (l.access === 'free') return { who: plural(stats?.freeAdds ?? l.copies, 'add', 'adds'), use };
  return { who: plural(l.buyers, 'buyer', 'buyers'), use };
}

type Next =
  | { kind: 'publish'; label: string }
  | { kind: 'keys'; label: string }
  | { kind: 'edit'; label: string }
  | undefined;

/**
 * The one thing to do next for a listing, if there is one. `known`: the api said where the
 * listing stands against its pane; without that, only a first publish is offered here (the menu
 * offers a new version, and the api says when there is nothing new).
 */
export function nextAction(l: SellerListing, source: Source | undefined, known: boolean): Next {
  if (l.paneId === null) return { kind: 'edit', label: 'Choose its pane' };
  const changed = known && source?.changed === true;
  if (l.latestVersion === null)
    return changed || !known
      ? { kind: 'publish', label: 'Publish' }
      : { kind: 'edit', label: 'Edit listing' };
  if (changed) return { kind: 'publish', label: `Publish version ${String(l.latestVersion + 1)}` };
  if (l.access === 'key' && l.liveVersion !== null) return { kind: 'keys', label: 'Make keys' };
  return undefined;
}

function Row({
  listing,
  source,
  sourcesKnown,
  stats,
  on,
}: {
  listing: SellerListing;
  source: Source | undefined;
  sourcesKnown: boolean;
  stats: Stats[number] | undefined;
  on: {
    edit: (l: SellerListing) => void;
    publish: (l: SellerListing) => void;
    remove: (l: SellerListing) => void;
    keys: (l: SellerListing) => void;
  };
}) {
  const state = stateLines(listing, sourcesKnown && source?.changed === true);
  const reach = reachLines(listing, stats);
  const next = nextAction(listing, source, sourcesKnown);
  const free = listing.access === 'free';
  const live = listing.liveVersion !== null;
  return (
    <li
      aria-label={listing.name}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2.5 p-4 md:grid-cols-[auto_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto_auto] md:gap-x-5 md:px-5"
    >
      <OwnPicture listing={listing} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="truncate text-[15px] font-extrabold">{listing.name}</h3>
        {listing.summary !== '' && (
          <p className="hidden truncate text-[13px] text-muted md:block">{listing.summary}</p>
        )}
        <p className="flex flex-wrap items-center gap-x-2 text-xs">
          <span
            className={cx(
              'inline-flex items-center gap-1.5 font-bold',
              live ? 'text-success' : 'text-muted',
            )}
          >
            <span
              aria-hidden="true"
              className={cx('size-1.5 rounded-pill', live ? 'bg-success' : 'bg-border-strong')}
            />
            {state.now}
          </span>
          {state.then !== undefined && <span className="text-muted">{state.then}</span>}
        </p>
      </div>
      <M.Root>
        <M.Trigger asChild>
          <button
            type="button"
            aria-label={`More for ${listing.name}`}
            className="col-start-3 row-start-1 grid size-11 place-items-center rounded-pill text-muted hover:bg-surface-muted hover:text-text md:col-start-6 md:size-9"
          >
            <Icon name="more" />
          </button>
        </M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={6} className={MENU}>
            <M.Item
              className={MENU_ITEM}
              onSelect={() => {
                on.edit(listing);
              }}
            >
              Edit listing
            </M.Item>
            {!sourcesKnown && listing.latestVersion !== null && listing.paneId !== null && (
              <M.Item
                className={MENU_ITEM}
                onSelect={() => {
                  on.publish(listing);
                }}
              >
                Publish a new version
              </M.Item>
            )}
            {live && (
              <M.Item asChild>
                <Link href={`/market/${listing.id}`} className={MENU_ITEM}>
                  See it on the Marketplace
                </Link>
              </M.Item>
            )}
            <M.Separator className="mx-1 my-1.5 h-px bg-border" />
            <M.Item
              className={cx(MENU_ITEM, 'text-danger')}
              onSelect={() => {
                on.remove(listing);
              }}
            >
              Remove…
            </M.Item>
          </M.Content>
        </M.Portal>
      </M.Root>
      {/* On a phone these two are one line under the name; from a tablet up, a column each. */}
      <div className="col-span-full flex flex-wrap gap-x-1.5 text-[13px] md:contents">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-bold">{free ? 'Free' : 'Paid, with a key'}</span>
          <span className="hidden text-xs text-muted md:block">
            {!live
              ? 'Not on the Marketplace yet'
              : free
                ? 'Anyone adds it in one click'
                : 'Sold on your store'}
          </span>
        </div>
        <span aria-hidden="true" className="text-muted md:hidden">
          ·
        </span>
        <div className="flex min-w-0 flex-col gap-0.5 md:gap-0.5">
          <span className="md:font-bold">{reach.who}</span>
          <span className="text-xs text-muted">{reach.use}</span>
        </div>
      </div>
      <div className="col-span-full md:col-span-1 md:col-start-5 md:row-start-1 md:justify-self-end">
        {next !== undefined && (
          <Button
            size="sm"
            variant={next.kind === 'publish' ? 'primary' : 'secondary'}
            className="w-full md:w-auto"
            aria-label={`${next.label}: ${listing.name}`}
            onClick={() => {
              if (next.kind === 'publish') on.publish(listing);
              else if (next.kind === 'keys') on.keys(listing);
              else on.edit(listing);
            }}
          >
            {next.label}
          </Button>
        )}
      </div>
    </li>
  );
}

// --- removing ------------------------------------------------------------------------------------

function RemoveDialog({
  listing,
  onOpenChange,
}: {
  listing: SellerListing | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => api.call(endpoints.removeListing, { params: { id } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: studioKeys.all });
      onOpenChange(false);
    },
  });
  return (
    <Dialog
      open={listing !== undefined}
      onOpenChange={(open) => {
        remove.reset();
        onOpenChange(open);
      }}
      title={`Remove ${listing?.name ?? 'this listing'}?`}
      description="It leaves the Marketplace and its keys stop working. Buyers keep the copies they have."
      lead={<PaneLead name={listing?.name ?? ''} />}
      footer={
        <>
          <Button
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() => {
              if (listing !== undefined) remove.mutate(listing.id);
            }}
          >
            Remove
          </Button>
        </>
      }
    >
      {remove.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(remove.error)}
        </p>
      )}
    </Dialog>
  );
}

// --- the tab -------------------------------------------------------------------------------------

export function ListingsTab({
  listings,
  hasProfile,
  onEdit,
  onNew,
  onMakeKeys,
  onProfile,
}: {
  listings: SellerListing[];
  hasProfile: boolean;
  onEdit: (listing: SellerListing) => void;
  onNew: () => void;
  onMakeKeys: (listing: SellerListing) => void;
  onProfile: () => void;
}) {
  const stats = useQuery({
    queryKey: studioKeys.stats,
    queryFn: () => api.call(endpoints.studioStats),
  });
  // Where each listing stands against its pane. The rows don't wait for it.
  const sources = useQuery({
    queryKey: studioKeys.sources,
    queryFn: () => api.call(endpoints.studioSources),
    retry: false,
  });
  const keys = useQuery({
    queryKey: studioKeys.keys,
    queryFn: () => api.call(endpoints.studioKeys),
  });
  const [hidden, setHidden] = useState(howHidden);
  const [publishing, setPublishing] = useState<SellerListing>();
  const [removing, setRemoving] = useState<SellerListing>();
  const sourceOf = new Map((sources.data?.listings ?? []).map((s) => [s.listingId, s]));
  const statsOf = new Map((stats.data ?? []).map((s) => [s.listingId, s]));

  return (
    <div className="flex flex-col gap-4">
      {!hidden && (
        <HowItWorks
          done={[
            hasProfile,
            listings.length > 0,
            listings.some((l) => l.liveVersion !== null),
            (keys.data?.length ?? 0) > 0,
          ]}
          onHide={() => {
            setHidden(true);
            try {
              localStorage.setItem(HOW_KEY, 'hidden');
            } catch {
              // Hidden for this visit only.
            }
          }}
        />
      )}
      {!hasProfile && (
        <p role="status" className="rounded-row bg-warning-soft p-3.5 text-sm">
          Set up your profile first: buyers find your panes through it.{' '}
          <button type="button" className="font-bold underline" onClick={onProfile}>
            Open Profile
          </button>
        </p>
      )}
      <Numbers listings={listings} stats={stats.data} />
      {listings.length === 0 ? (
        <section className={`${CARD} flex flex-col items-start gap-3 p-6`}>
          <h2 className="text-base font-extrabold">No listing yet</h2>
          <p className="text-sm text-muted">
            Make a listing from one of your panes, then publish it. Dotpane looks at each version
            before buyers see it.
          </p>
          <Button variant="primary" size="sm" onClick={onNew}>
            New listing
          </Button>
        </section>
      ) : (
        <ul aria-label="Your listings" className={`${CARD} divide-y divide-border`}>
          {listings.map((l) => (
            <Row
              key={l.id}
              listing={l}
              source={sourceOf.get(l.id)}
              sourcesKnown={sources.isSuccess}
              stats={statsOf.get(l.id)}
              on={{
                edit: onEdit,
                publish: setPublishing,
                remove: setRemoving,
                keys: onMakeKeys,
              }}
            />
          ))}
        </ul>
      )}
      <PublishDialog
        key={publishing?.id ?? 'none'}
        listing={publishing}
        reaches={
          publishing === undefined || !sources.isSuccess
            ? undefined
            : (sourceOf.get(publishing.id)?.reaches ?? null)
        }
        onOpenChange={(open) => {
          if (!open) setPublishing(undefined);
        }}
      />
      <RemoveDialog
        listing={removing}
        onOpenChange={(open) => {
          if (!open) setRemoving(undefined);
        }}
      />
    </div>
  );
}
