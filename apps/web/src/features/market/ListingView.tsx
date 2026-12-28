'use client';
// A pane in the Marketplace (FR-15.2, FR-15.4; OQ-116, screen 13; `revamp/MarketPane.dc.html`).
// On the left its pictures at up to three sizes (FR-15.10), the seller's description, what is
// new, and the license. On the right how to get it (a free one is added here once the license is
// accepted; a paid one is bought on the seller's store, a link that leaves Dotpane, SEC-26, and
// its key redeemed here, in three numbered steps), what a buyer can count on, the seller with
// their other panes, and "Report this pane". No live demo: running a paid pane for a visitor
// would hand over its code.
import type { ListingPictureKind, PublicListing } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { Checkbox } from '../../components/ui/Checkbox.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { cx } from '../../components/ui/cx.ts';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatDate, timeAgo } from '../../lib/format.ts';
import { titled } from '../gallery/needs.ts';
import {
  AccessBadge,
  LeaveDialog,
  LICENSE_NAMES,
  ListingLead,
  ListingPicture,
  marketKeys,
  pictureKind,
  ReachChips,
  useMarketPictures,
} from './parts.tsx';
import { RedeemDialog } from './RedeemDialog.tsx';

const STORE_NAMES = { gumroad: 'Gumroad', lemonsqueezy: 'Lemon Squeezy' } as const;

function AddFreeDialog({
  listing,
  open,
  onOpenChange,
}: {
  listing: PublicListing;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [accepted, setAccepted] = useState(false);
  const add = useMutation({
    mutationFn: () =>
      api.call(endpoints.addFreeListing, {
        params: { id: listing.id },
        body: { acceptLicense: true },
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['panes'] });
    },
  });
  const close = (next: boolean) => {
    if (!next) {
      setAccepted(false);
      add.reset();
    }
    onOpenChange(next);
  };
  const added = add.data?.panes[0];
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={added === undefined ? `Add ${listing.name}?` : 'Added to My panes'}
      // Which pane and whose, in the title row (OQ-128).
      lead={<ListingLead listing={listing} />}
      titleNote={
        added === undefined
          ? `by ${listing.seller.displayName} · Free`
          : `${listing.name} · by ${listing.seller.displayName}`
      }
      footer={
        added === undefined ? (
          <>
            <Button
              onClick={() => {
                close(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!accepted}
              loading={add.isPending}
              onClick={() => {
                add.mutate();
              }}
            >
              Add to My panes
            </Button>
          </>
        ) : (
          <>
            <Link href={`/panes/${added.paneId}`} className={buttonClasses('secondary')}>
              Open it
            </Link>
            <Button
              variant="primary"
              onClick={() => {
                close(false);
              }}
            >
              Done
            </Button>
          </>
        )
      }
    >
      {added === undefined ? (
        <div className="flex flex-col gap-3">
          <ReachChips reach={listing.reach} />
          <div className="rounded-row border border-border p-3.5 text-sm">
            <p className="font-bold">License: {LICENSE_NAMES[listing.license]}</p>
            <p className="mt-1 text-muted">{listing.licenseText}</p>
          </div>
          <Checkbox
            label="I accept the seller’s license"
            checked={accepted}
            onChange={(e) => {
              setAccepted(e.target.checked);
            }}
          />
          {add.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(add.error)}
            </p>
          )}
        </div>
      ) : (
        <p
          role="status"
          className="flex items-center gap-2.5 rounded-control bg-accent-soft px-3.5 py-3 text-sm font-bold"
        >
          <Icon name="check" size={16} />
          {added.name} is in My panes, with its source.
        </p>
      )}
    </Dialog>
  );
}

function ReportDialog({
  listing,
  open,
  onOpenChange,
}: {
  listing: PublicListing;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const report = useMutation({
    mutationFn: () =>
      api.call(endpoints.reportListing, {
        params: { id: listing.id },
        body: { reason: reason.trim() },
      }),
    onSuccess: () => {
      setReason('');
      onOpenChange(false);
      toast({ title: 'Thanks. Dotpane will look at it.' });
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Report ${listing.name}`}
      lead={<ListingLead listing={listing} />}
      titleNote={`by ${listing.seller.displayName}`}
      description="Tell Dotpane what is wrong: it steals data, calls something it shouldn’t, copies someone else’s pane, or anything else."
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
            disabled={reason.trim() === ''}
            loading={report.isPending}
            onClick={() => {
              report.mutate();
            }}
          >
            Send report
          </Button>
        </>
      }
    >
      <Textarea
        label="What’s wrong"
        rows={4}
        maxLength={1000}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
        }}
        error={report.isError ? errorMessage(report.error) : undefined}
      />
    </Dialog>
  );
}

const KIND_NAMES: Record<ListingPictureKind, string> = {
  usual: 'Usual size',
  wide: 'Wide',
  phone: 'On a phone',
};
const KIND_ORDER: readonly ListingPictureKind[] = ['usual', 'wide', 'phone'];
const CARD = 'rounded-card bg-surface shadow-card';
const months = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' });

/** What the pane reaches, as a sentence. */
export function reachSentence(reach: PublicListing['reach']): string {
  if (reach.hosts.length === 0) return 'It doesn’t use the internet: it runs in your browser.';
  return `It reaches only ${reach.hosts.join(', ')}.`;
}

export function ListingView({ id }: { id: string }) {
  const listing = useQuery({
    queryKey: marketKeys.listing(id),
    queryFn: () => api.call(endpoints.getMarketListing, { params: { id } }),
  });
  const handle = listing.data?.seller.handle;
  // The seller's other panes and how long they have sold here. The page doesn't wait for it.
  const seller = useQuery({
    queryKey: marketKeys.seller(handle ?? ''),
    queryFn: () => api.call(endpoints.getSeller, { params: { handle: handle ?? '' } }),
    enabled: handle !== undefined,
    retry: false,
  });
  const pictures = useMarketPictures();
  const [kind, setKind] = useState<ListingPictureKind>('usual');
  const [dialog, setDialog] = useState<'add' | 'leave' | 'redeem' | 'report'>();
  const close = (open: boolean) => {
    if (!open) setDialog(undefined);
  };

  if (listing.isPending)
    return (
      <div className="p-4 md:p-6">
        <Skeleton className="h-64" />
      </div>
    );
  if (listing.isError)
    return (
      <div className="p-4 md:p-6">
        <ErrorState
          message={errorMessage(listing.error)}
          onRetry={() => {
            void listing.refetch();
          }}
        />
      </div>
    );
  const l = listing.data;
  const mine = pictures.get(l.id);
  const kinds = KIND_ORDER.filter((k) => mine?.kinds.includes(k) === true);
  const shownKind = pictureKind(mine, kind);
  const [latest, ...earlier] = l.versions;
  const others = (seller.data?.listings ?? []).filter((o) => o.id !== l.id);
  const steps =
    l.buyUrl === null
      ? [
          'Buy it from the seller. The price is theirs; Dotpane takes no part in the sale.',
          'They send you a key.',
          'Paste the key here. The pane, with its source, joins My panes.',
        ]
      : [
          'Buy on the seller’s own store. The price is theirs; Dotpane takes no part in the sale.',
          'Their store sends you a key.',
          'Paste the key here. The pane, with its source, joins My panes.',
        ];
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <Link
        href="/market"
        className="flex h-9 items-center gap-1.5 self-start rounded-pill bg-surface pr-3.5 pl-2.5 text-[13px] font-bold shadow-card hover:bg-surface-muted"
      >
        <Icon name="back" />
        Marketplace
      </Link>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="order-2 flex min-w-0 flex-1 flex-col gap-4 lg:order-1">
          <section aria-label="Pictures" className="flex flex-col gap-3">
            <div className="flex h-[300px] items-center justify-center rounded-card bg-stage bg-[radial-gradient(var(--color-grid-dot)_1.2px,transparent_1.2px)] bg-[length:28px_28px] p-5 md:h-[420px] md:p-7">
              <ListingPicture
                listing={l}
                pictures={mine}
                kind={kind}
                alt={
                  shownKind === undefined ? '' : `${l.name}, ${KIND_NAMES[shownKind].toLowerCase()}`
                }
                className="max-h-full max-w-full rounded-pane object-contain shadow-overlay"
              />
            </div>
            {kinds.length > 1 && (
              <div role="group" aria-label="Sizes" className="flex flex-wrap gap-2">
                {kinds.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={shownKind === k}
                    className={cx(
                      'flex h-16 items-center gap-2.5 rounded-row bg-surface py-1.5 pr-3.5 pl-1.5 text-[13px] font-bold shadow-card',
                      shownKind === k ? 'ring-2 ring-text' : 'hover:bg-surface-muted',
                    )}
                    onClick={() => {
                      setKind(k);
                    }}
                  >
                    <span className="flex h-full w-16 items-center justify-center overflow-hidden rounded-[8px] bg-surface-muted">
                      <ListingPicture
                        listing={l}
                        pictures={mine}
                        kind={k}
                        className="max-h-full max-w-full object-contain"
                      />
                    </span>
                    {KIND_NAMES[k]}
                  </button>
                ))}
              </div>
            )}
            {mine === undefined && (
              <p className="text-[13px] text-muted">
                The seller hasn’t added pictures of this pane yet.
              </p>
            )}
          </section>
          <section aria-labelledby="about" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
            <h2 id="about" className="text-base font-extrabold">
              About this pane
            </h2>
            <p className="text-sm whitespace-pre-line">
              {l.description === '' ? l.summary : l.description}
            </p>
            {l.tags.length > 0 && (
              <ul aria-label="Topics" className="flex flex-wrap gap-1.5">
                {l.tags.map((t) => (
                  <li
                    key={t}
                    className="inline-flex min-h-7 items-center rounded-pill bg-surface-muted px-3 text-xs font-bold"
                  >
                    {titled(t)}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="new" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
            <h2 id="new" className="text-base font-extrabold">
              What’s new
            </h2>
            {latest !== undefined && (
              <div className="text-sm">
                <p className="font-bold">
                  Version {latest.number} · {timeAgo(latest.at)}
                </p>
                <p className="mt-0.5 text-muted">
                  {latest.notes === '' ? 'No notes.' : latest.notes}
                </p>
              </div>
            )}
            {earlier.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-bold">Earlier versions</summary>
                <ul className="mt-2 flex flex-col gap-2">
                  {earlier.map((v) => (
                    <li key={v.number} className="flex gap-3">
                      <span className="w-20 shrink-0 font-bold">Version {v.number}</span>
                      <span className="text-muted">
                        {v.notes === '' ? 'No notes.' : v.notes}{' '}
                        <span className="text-xs">({formatDate(v.at)})</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          <section aria-labelledby="license" className={`${CARD} flex flex-col gap-2 p-5 md:p-6`}>
            <h2 id="license" className="text-base font-extrabold">
              License: {LICENSE_NAMES[l.license].toLowerCase()}
            </h2>
            <p className="text-sm whitespace-pre-line text-muted">{l.licenseText}</p>
          </section>
        </div>
        <aside
          aria-label="Get this pane"
          className="order-1 flex shrink-0 flex-col gap-4 lg:order-2 lg:w-[380px]"
        >
          <section className={`${CARD} flex flex-col gap-4 p-5 md:p-6`}>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-start justify-between gap-3">
                <h1 className="min-w-0 text-2xl font-extrabold tracking-[-0.03em] break-words">
                  {l.name}
                </h1>
                <span className="mt-1 shrink-0">
                  <AccessBadge access={l.access} />
                </span>
              </div>
              {l.summary !== '' && <p className="text-muted">{l.summary}</p>}
            </div>
            {l.access === 'free' ? (
              <>
                <Button
                  variant="primary"
                  onClick={() => {
                    setDialog('add');
                  }}
                >
                  Add to My panes
                </Button>
                <p className="text-[13px] text-muted">
                  Free. It joins My panes with its source once you accept the license.
                </p>
              </>
            ) : (
              <>
                <div className="flex flex-col gap-2">
                  {l.buyUrl !== null && (
                    <Button
                      variant="primary"
                      onClick={() => {
                        setDialog('leave');
                      }}
                    >
                      Buy from {l.seller.displayName}
                    </Button>
                  )}
                  <Button
                    onClick={() => {
                      setDialog('redeem');
                    }}
                  >
                    I have a key
                  </Button>
                </div>
                <ol aria-label="How buying works" className="flex flex-col gap-2 text-[13px]">
                  {steps.map((step, i) => (
                    <li key={step} className="flex gap-2.5">
                      <span
                        aria-hidden="true"
                        className="grid size-5 shrink-0 place-items-center rounded-pill bg-surface-muted text-[11px] font-extrabold"
                      >
                        {i + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
                <p className="text-xs text-muted">
                  {l.storeKeys.length > 0 &&
                    `Keys from ${l.storeKeys.map((s) => STORE_NAMES[s]).join(' and ')} work here too. `}
                  Refunds are the seller’s.
                </p>
              </>
            )}
          </section>
          <section aria-labelledby="count-on" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
            <h2 id="count-on" className="text-base font-extrabold">
              What you can count on
            </h2>
            <ul className="flex flex-col gap-2 text-[13px]">
              <li>
                <p>{reachSentence(l.reach)} A pane can never reach anything it didn’t declare.</p>
                {(l.reach.hosts.length > 0 || l.reach.secrets.length > 0) && (
                  <div className="mt-1.5">
                    <ReachChips reach={l.reach} />
                  </div>
                )}
              </li>
              <li>Checked by Dotpane before this version was listed.</li>
              <li>You get the source and the seller’s later versions.</li>
            </ul>
          </section>
          <section aria-label="The seller" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
            <Link href={`/u/${l.seller.handle}`} className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-10 shrink-0 place-items-center rounded-pill bg-accent font-extrabold"
              >
                {l.seller.displayName.trim().charAt(0).toUpperCase()}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-bold hover:underline">{l.seller.displayName}</span>
                <span className="text-xs text-muted">
                  {seller.data === undefined
                    ? `@${l.seller.handle}`
                    : `Selling here since ${months.format(new Date(seller.data.since))} · ${String(seller.data.listings.length)} ${seller.data.listings.length === 1 ? 'pane' : 'panes'}`}
                </span>
              </span>
            </Link>
            {others.length > 0 && (
              <ul aria-label={`More from ${l.seller.displayName}`} className="flex flex-col gap-1">
                {others.slice(0, 3).map((o) => (
                  <li key={o.id}>
                    <Link
                      href={`/market/${o.id}`}
                      className="flex items-center gap-2.5 rounded-row p-1.5 text-[13px] font-bold hover:bg-surface-muted"
                    >
                      <span className="flex h-9 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-surface-muted [&>span]:text-base">
                        <ListingPicture
                          listing={o}
                          pictures={pictures.get(o.id)}
                          className="max-h-full max-w-full object-contain"
                        />
                      </span>
                      <span className="truncate">{o.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => {
              setDialog('report');
            }}
          >
            Report this pane
          </Button>
        </aside>
      </div>
      <AddFreeDialog listing={l} open={dialog === 'add'} onOpenChange={close} />
      <LeaveDialog
        url={l.buyUrl}
        seller={l.seller.displayName}
        open={dialog === 'leave'}
        onOpenChange={close}
      />
      <RedeemDialog open={dialog === 'redeem'} onOpenChange={close} listingId={l.id} />
      <ReportDialog listing={l} open={dialog === 'report'} onOpenChange={close} />
    </div>
  );
}
