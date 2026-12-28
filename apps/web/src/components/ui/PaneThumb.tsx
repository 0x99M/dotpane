'use client';
import { useState } from 'react';

import { cx } from './cx.ts';

/** Where the app serves a Gallery pane's picture from (apps/web/scripts/pictures.ts). */
export const panePictureUrl = (slug: string) => `/pane-pictures/${encodeURIComponent(slug)}.webp`;

/**
 * A Gallery pane's picture (OQ-116, screen 12): the pane itself with sample data, as the public
 * site shows it. `fallback` is drawn if the file can't be had, so a missing picture never leaves
 * a broken image.
 */
export function PanePicture({
  slug,
  alt = '',
  className,
  fallback = null,
  loading = 'lazy',
}: {
  slug: string;
  /** Empty where the pane's name is written beside the picture. */
  alt?: string;
  className?: string;
  fallback?: React.ReactNode;
  /** `eager` for the few pictures a page is about, so none is blank until scrolled to. */
  loading?: 'lazy' | 'eager';
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small static files of the app's own origin; next/image would add a resizing service for nothing
    <img
      src={panePictureUrl(slug)}
      alt={alt}
      loading={loading}
      decoding="async"
      className={className}
      onError={() => {
        setFailed(true);
      }}
    />
  );
}

/**
 * A small tile standing for a pane in a list (OQ-116): the Gallery's picture for a Gallery pane,
 * otherwise the pane's first letter. Decorative: the pane's name is always written beside it.
 */
export function PaneThumb({
  name,
  slug,
  className,
}: {
  name: string;
  /** The Gallery pane it is, or is a copy of. */
  slug?: string | null | undefined;
  className?: string;
}) {
  const letter = (
    <span
      aria-hidden="true"
      className={cx(
        'grid h-10 w-14 shrink-0 place-items-center rounded-[10px] bg-surface-muted text-sm font-extrabold text-muted',
        className,
      )}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
  if (slug === undefined || slug === null) return letter;
  return (
    <PanePicture
      slug={slug}
      fallback={letter}
      className={cx(
        'h-10 w-14 shrink-0 rounded-[10px] bg-surface-muted object-cover object-left-top ring-1 ring-border',
        className,
      )}
    />
  );
}

/**
 * The pane a dialog is about, before its title (OQ-121, OQ-125): the Gallery's picture for a copy
 * of a Gallery pane, otherwise the pane's first letter. Decorative: the title names the pane.
 */
export function PaneLead({ name, slug }: { name: string; slug?: string | null | undefined }) {
  const letter = (
    <span aria-hidden="true" className="text-xl font-extrabold text-muted">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
  return (
    <span className="grid h-[62px] w-[88px] shrink-0 place-items-center overflow-hidden rounded-row bg-surface-muted ring-1 ring-border">
      {typeof slug === 'string' ? (
        <PanePicture
          slug={slug}
          className="h-full w-full object-cover object-left-top"
          fallback={letter}
        />
      ) : (
        letter
      )}
    </span>
  );
}
