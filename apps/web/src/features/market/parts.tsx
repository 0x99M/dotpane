'use client';
// Pieces the Marketplace screens share (FR-15): a pane's pictures (FR-15.10), what it reaches,
// its license, its access mark, a card for a list of panes, and the step that says a link leaves
// Dotpane for the seller's own store (SEC-26).
import type { ListingPictureKind, ListingPictures, PublicListingSummary } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { api, endpoints } from '../../lib/api/index.ts';

export const marketKeys = {
  all: ['market'] as const,
  listing: (id: string) => ['market', 'listing', id] as const,
  seller: (handle: string) => ['market', 'seller', handle] as const,
};

/** The link when it is a plain https URL (the api only stores those; checked again here). */
export function httpsUrl(url: string | null): URL | null {
  if (url === null) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.username === '' && u.password === '' ? u : null;
  } catch {
    return null;
  }
}

/** "Free" or "Paid": on a picture, or beside a name. */
export function AccessBadge({
  access,
  long = false,
}: {
  access: PublicListingSummary['access'];
  /** "Paid, with a key", where there is room and no page beside it to say how it is bought. */
  long?: boolean;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-pill px-2.5 py-1 text-xs font-extrabold whitespace-nowrap',
        access === 'free' ? 'bg-accent text-text' : 'bg-text text-on-dark',
      )}
    >
      {access === 'free' ? 'Free' : long ? 'Paid, with a key' : 'Paid'}
    </span>
  );
}

/**
 * What a pane reaches, in the words every Marketplace card uses (the owner, 2026-11-24: one
 * wording for the storefront and a seller's page): "Reaches api.stripe.com", "Reaches api.a.com
 * and 2 more", "Doesn’t use the internet".
 */
export function reachesText(reach: PublicListingSummary['reach']): string {
  const [first, ...rest] = reach.hosts;
  if (first === undefined) return 'Doesn’t use the internet';
  return rest.length === 0
    ? `Reaches ${first}`
    : `Reaches ${first} and ${String(rest.length)} more`;
}

// --- pictures (FR-15.10) -------------------------------------------------------------------------

export type PictureIndex = ReadonlyMap<string, ListingPictures>;

/** Which listings have pictures (a public answer: it works signed out too). */
export function useMarketPictures(): PictureIndex {
  const pictures = useQuery({
    queryKey: [...marketKeys.all, 'pictures'],
    queryFn: () => api.call(endpoints.marketPictures),
    // A list without pictures is still a list: no retries, no error to show.
    retry: false,
    staleTime: 60_000,
  });
  return new Map((pictures.data?.listings ?? []).map((l) => [l.listingId, l]));
}

/** A picture's address: named by its version, so a browser never shows an older one. */
export const listingPictureUrl = (id: string, kind: ListingPictureKind, version: number) =>
  `/api/v1/market/listings/${id}/pictures/${kind}?v=${String(version)}`;

/** The kind asked for when the listing has it, otherwise the nearest it has. */
export function pictureKind(
  pictures: ListingPictures | undefined,
  want: ListingPictureKind = 'usual',
): ListingPictureKind | undefined {
  if (pictures === undefined) return undefined;
  return pictures.kinds.includes(want) ? want : pictures.kinds[0];
}

/**
 * A listing's picture, or its first letter when it has none (or the file can't be had). The
 * picture is the seller's, of the version Dotpane approved.
 */
export function ListingPicture({
  listing,
  pictures,
  kind,
  alt = '',
  className,
  small = false,
}: {
  listing: Pick<PublicListingSummary, 'id' | 'name'>;
  pictures: ListingPictures | undefined;
  kind?: ListingPictureKind;
  alt?: string;
  className?: string;
  /** The letter at the size of a small tile (a dialog's title row). */
  small?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const shown = pictureKind(pictures, kind);
  const src =
    pictures === undefined || shown === undefined
      ? undefined
      : listingPictureUrl(listing.id, shown, pictures.version);
  if (src === undefined || failed === src)
    return (
      <span
        aria-hidden="true"
        className={
          small ? 'text-xl font-extrabold text-muted' : 'text-4xl font-extrabold text-border-strong'
        }
      >
        {listing.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small file from the app's own api; next/image would add a resizing service for nothing
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => {
        setFailed(src);
      }}
    />
  );
}

/** The pane a Marketplace dialog is about, before its title (OQ-128): its picture, or its letter. */
export function ListingLead({ listing }: { listing: Pick<PublicListingSummary, 'id' | 'name'> }) {
  const pictures = useMarketPictures().get(listing.id);
  return (
    <span className="grid h-[62px] w-[88px] shrink-0 place-items-center overflow-hidden rounded-row bg-surface-muted ring-1 ring-border">
      <ListingPicture
        listing={listing}
        pictures={pictures}
        small
        className="h-full w-full object-cover object-left-top"
      />
    </span>
  );
}

/**
 * A pane in a list (the Marketplace, a seller's page): picture first, with Free or Paid on it,
 * then the name, the seller and what it reaches. The whole card opens the pane's page.
 */
export function ListingCard({
  listing,
  pictures,
  wide = false,
  note,
  showSeller = true,
  sellerPage = false,
}: {
  listing: PublicListingSummary;
  pictures: ListingPictures | undefined;
  /** A featured pane: a larger picture, with the summary. */
  wide?: boolean;
  /** "New this week", on a featured pane. */
  note?: string | undefined;
  showSeller?: boolean;
  /**
   * On a seller's own page (OQ-116, screen 21): the seller isn't named again, the one line is
   * always there, and the mark says how it is bought.
   */
  sellerPage?: boolean;
}) {
  const headingId = `listing-${listing.id}`;
  return (
    <li>
      <article
        aria-labelledby={headingId}
        className="relative flex h-full flex-col gap-2.5 rounded-card bg-surface p-3 pb-3.5 shadow-card transition-shadow focus-within:ring-2 focus-within:ring-text hover:shadow-overlay"
      >
        <span
          className={cx(
            'relative flex items-center justify-center overflow-hidden rounded-row bg-surface-muted p-2.5',
            wide ? 'h-56 md:h-64' : 'h-40',
          )}
        >
          <ListingPicture
            listing={listing}
            pictures={pictures}
            kind={wide ? 'wide' : 'usual'}
            className="max-h-full max-w-full rounded-[8px] object-contain"
          />
          <span className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
            <AccessBadge access={listing.access} long={sellerPage} />
            {note !== undefined && (
              <span className="rounded-pill bg-surface px-2.5 py-1 text-xs font-bold shadow-card">
                {note}
              </span>
            )}
          </span>
        </span>
        <h3
          id={headingId}
          className={cx('px-1.5 font-extrabold', wide ? 'text-lg' : 'text-[15px]')}
        >
          <Link
            href={`/market/${listing.id}`}
            className="outline-none after:absolute after:inset-0 after:rounded-card"
          >
            {listing.name}
          </Link>
        </h3>
        {(wide || sellerPage) && listing.summary !== '' && (
          <p className="line-clamp-2 px-1.5 text-sm text-muted">{listing.summary}</p>
        )}
        <p className="mt-auto flex flex-wrap items-center gap-x-2 px-1.5 text-xs text-muted">
          {showSeller && !sellerPage && (
            <span className="font-semibold text-text">{listing.seller.displayName}</span>
          )}
          <span>{reachesText(listing.reach)}</span>
        </p>
      </article>
    </li>
  );
}

const chip =
  'inline-flex min-h-7 items-center rounded-pill bg-surface-muted px-3 font-mono text-[12px]';

export function ReachChips({ reach }: { reach: PublicListingSummary['reach'] }) {
  if (reach.hosts.length === 0 && reach.secrets.length === 0)
    return (
      <p className="text-sm text-muted">It doesn’t use the internet: it runs in your browser.</p>
    );
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="What it reaches">
      {reach.hosts.map((h) => (
        <li key={`h-${h}`} className={chip}>
          {h}
        </li>
      ))}
      {reach.secrets.map((s) => (
        <li key={`s-${s}`} className={chip}>
          key: {s}
        </li>
      ))}
    </ul>
  );
}

export const LICENSE_NAMES = {
  personal: 'Personal use',
  commercial: 'Commercial use',
  custom: 'The seller’s own terms',
} as const;

/**
 * Confirms leaving for a seller's store (FR-15.2, SEC-26): the whole address is shown first, and
 * the link opens in a new tab with no opener and no referrer.
 */
export function LeaveDialog({
  url,
  seller,
  open,
  onOpenChange,
}: {
  url: string | null;
  seller: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const target = httpsUrl(url);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="You’re leaving Dotpane"
      titleNote="to the seller’s own store"
      lead={<PaneLead name={seller} />}
      description={`${seller} sells on their own store. Dotpane doesn’t see or handle the payment; receipts and refunds come from them.`}
      footer={
        <>
          <Button
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Stay
          </Button>
          {target !== null && (
            <a
              href={target.href}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClasses('primary')}
              onClick={() => {
                // Close after the browser has followed the link.
                setTimeout(() => {
                  onOpenChange(false);
                }, 0);
              }}
            >
              Open the store
            </a>
          )}
        </>
      }
    >
      {target === null ? (
        <p role="alert" className="text-sm text-danger">
          This link isn’t a safe https:// address, so Dotpane won’t open it.
        </p>
      ) : (
        // Where the link goes, large enough to be read before it is followed.
        <div className="flex items-center gap-3 rounded-control bg-surface-muted p-3.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-row bg-surface">
            <Icon name="external" size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-base font-extrabold [overflow-wrap:anywhere]">{target.host}</p>
            <p className="mt-0.5 font-mono text-xs break-all text-muted">{target.href}</p>
          </div>
        </div>
      )}
      <p className="text-sm text-muted">After you pay, come back and choose “I have a key”.</p>
    </Dialog>
  );
}

/** One key per line under a `license_key` header: what stores' key lists take. */
export function keysCsv(keys: readonly string[]): string {
  return `license_key\n${keys.join('\n')}\n`;
}

export function downloadText(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
