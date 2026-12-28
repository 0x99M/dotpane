'use client';
// The Seller studio for everyone who is not on Ultra (OQ-153, design B of three drawn): a look
// inside. A sample of the studio's three parts, said to be a sample and kept out of the
// keyboard's and screen readers' way, fades out behind one card that says what this is, what it
// costs and where to get it. Every sentence about selling is from PRD FR-15; the price is the
// shared one the Plan page shows.
import { BILLING, MARKET } from '@dotpane/shared';
import Link from 'next/link';

import { Badge } from '../../components/ui/Badge.tsx';
import { buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';

type State = 'Published' | 'Waiting for review' | 'Draft';

const SAMPLE: readonly { name: string; state: State; version: number; keys: string }[] = [
  { name: 'Runway', state: 'Published', version: 3, keys: '41 this month' },
  { name: 'Standup timer', state: 'Waiting for review', version: 1, keys: '—' },
  { name: 'Invoice tracker', state: 'Published', version: 2, keys: '12 this month' },
  { name: 'Team board', state: 'Draft', version: 1, keys: '—' },
  { name: 'Uptime wall', state: 'Published', version: 5, keys: '8 this month' },
];
const STATE: Record<State, string> = {
  Published: 'bg-success-soft',
  'Waiting for review': 'bg-warning-soft',
  Draft: 'bg-surface-muted',
};
/** Keys redeemed in each of seven months, as bar heights. */
const MONTHS = [28, 40, 36, 58, 52, 74, 92];
const COLUMNS = 'grid grid-cols-[1.6fr_1fr_0.6fr_0.9fr] items-center gap-3 px-4 md:px-5';

/** What the studio looks like, with made-up listings. Decoration: nothing in it can be used. */
function Sample() {
  return (
    <div aria-hidden="true" inert className="select-none">
      <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
        <div className="flex gap-1 rounded-pill bg-surface p-1 text-sm">
          <span className="flex h-9 items-center rounded-pill bg-text px-4 font-bold text-on-dark">
            Listings
          </span>
          <span className="flex h-9 items-center px-4 font-semibold">License keys</span>
          <span className="flex h-9 items-center px-4 font-semibold">Profile</span>
        </div>
        <span className="rounded-pill bg-surface-muted px-3 py-1 text-xs font-bold">
          A sample, not your data
        </span>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="overflow-hidden rounded-pane bg-surface shadow-card">
          <div className={cx(COLUMNS, 'py-3.5 text-xs font-bold text-muted')}>
            <span>Listing</span>
            <span>State</span>
            <span>Version</span>
            <span>Keys redeemed</span>
          </div>
          {SAMPLE.map((row) => (
            <div key={row.name} className={cx(COLUMNS, 'border-t border-border py-3.5 text-sm')}>
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-row bg-surface-muted font-extrabold">
                  {row.name.charAt(0)}
                </span>
                <span className="truncate font-bold">{row.name}</span>
              </span>
              <span>
                <span
                  className={cx(
                    'inline-flex h-6 items-center rounded-pill px-2.5 text-xs font-bold whitespace-nowrap',
                    STATE[row.state],
                  )}
                >
                  {row.state}
                </span>
              </span>
              <span className="text-muted">v{row.version}</span>
              <span className="truncate font-bold">{row.keys}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-4 max-lg:hidden">
          <div className="rounded-pane bg-surface p-5 shadow-card">
            <p className="text-xs font-bold text-muted">Keys redeemed, by month</p>
            <div className="mt-3.5 flex h-24 items-end gap-2">
              {MONTHS.map((height, i) => (
                <span
                  key={height}
                  className={cx(
                    'flex-1 rounded-[8px]',
                    i === MONTHS.length - 1 ? 'bg-accent' : 'bg-surface-muted',
                  )}
                  style={{ height: `${String(height)}%` }}
                />
              ))}
            </div>
          </div>
          <div className="rounded-pane bg-surface p-5 shadow-card">
            <p className="text-xs font-bold text-muted">Your seller page</p>
            <p className="mt-2 font-mono text-sm">app.dotpane.com/u/you</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function StudioPreview() {
  const price = BILLING.prices.ultra;
  return (
    <div className="relative max-w-[1060px]">
      <Sample />
      {/* The sample fades into the page from its third row down. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-36 -bottom-6 bg-linear-to-b from-transparent to-bg to-60%"
      />
      <section
        aria-labelledby="studio-on-ultra"
        className="relative mx-auto -mt-36 flex max-w-[720px] flex-col items-start gap-2.5 rounded-pane bg-surface p-6 shadow-overlay md:p-8"
      >
        <Badge tone="accent">Ultra</Badge>
        <h2
          id="studio-on-ultra"
          className="text-[22px] font-extrabold tracking-[-0.03em] md:text-[26px]"
        >
          This is the Seller studio. It opens on Ultra.
        </h2>
        <p className="text-[15px] text-muted">
          Your listings (up to {MARKET.maxListings}), the license keys for your store and your
          public seller page. You keep every sale: buyers pay you, not Dotpane.
        </p>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[30px] font-extrabold tracking-[-0.03em]">{price.month}</span>
          <span className="text-sm text-muted">
            a month, or {price.year} a year · everything in Max with about twice the room
          </span>
        </p>
        <div className="mt-1.5 flex flex-wrap gap-2.5">
          <Link href="/account/plan" className={buttonClasses('primary')}>
            See the Ultra plan
          </Link>
          <Link href="/market" className={buttonClasses('secondary')}>
            Visit the Marketplace
          </Link>
        </div>
      </section>
    </div>
  );
}
