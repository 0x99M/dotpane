'use client';
// The Marketplace with no listings (OQ-134): what it is, where to go meanwhile, a shelf whose
// first place speaks to the developers who could fill it, and how buying a pane works.
import Link from 'next/link';

import { buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';

const STEPS = [
  ['Find a pane', 'Its page shows what it reaches on the internet and which keys it asks for.'],
  [
    'Get it from the seller',
    'A free pane is added once you accept its license. A paid one is bought on the seller’s own store, which gives you a key.',
  ],
  ['Redeem the key', 'The pane is added to My panes, ready to place on a canvas.'],
] as const;

// How wide each empty place's name is drawn, so the shelf does not look stamped.
const NAMES = ['w-[64%]', 'w-[52%]', 'w-[70%]', 'w-[58%]', 'w-[66%]'];

export function MarketEmpty({ onRedeem }: { onRedeem: () => void }) {
  return (
    <>
      <section
        aria-labelledby="market-empty"
        className="flex flex-col gap-7 rounded-dialog bg-surface p-6 shadow-card lg:flex-row lg:gap-9 lg:p-8"
      >
        <div className="flex shrink-0 flex-col lg:w-[400px]">
          <span className="self-start rounded-pill bg-surface-muted px-2.5 py-1 text-xs font-extrabold">
            No listings yet
          </span>
          <h2
            id="market-empty"
            className="mt-4 text-[28px] leading-[1.1] font-extrabold tracking-[-0.035em] lg:text-[34px]"
          >
            Nothing is listed yet.
          </h2>
          <p className="mt-3.5 text-[15px] leading-relaxed text-muted">
            Developers list their panes here and sell them on their own stores. The first listings
            will appear on this page.
          </p>
          <span className="min-h-6 flex-1" />
          <p className="mb-3 text-sm font-bold">
            Meanwhile, the Gallery has hundreds of ready-made panes.
          </p>
          <div className="flex flex-wrap items-center gap-3.5">
            <Link href="/gallery" className={buttonClasses('primary')}>
              Open the Gallery
            </Link>
            <button
              type="button"
              className="text-[13px] font-bold underline decoration-border-strong underline-offset-[3px]"
              onClick={onRedeem}
            >
              Redeem a key
            </button>
          </div>
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="col-span-2 flex min-h-[168px] flex-col rounded-pane bg-accent p-4 text-on-accent sm:col-span-1">
            <span className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold">For developers</span>
              <span className="rounded-pill bg-text/12 px-2.5 py-0.5 text-[11px] font-extrabold">
                On Ultra
              </span>
            </span>
            <span className="mt-2 text-[19px] leading-[1.15] font-extrabold tracking-[-0.025em]">
              Your pane could be the first one here.
            </span>
            <span className="min-h-3 flex-1" />
            <Link href="/studio" className={cx(buttonClasses('ink', 'sm'), 'self-start')}>
              Sell your panes
            </Link>
          </div>
          {NAMES.map((name, i) => (
            <div
              key={name}
              aria-hidden="true"
              className={cx(
                'h-[168px] flex-col gap-2.5 rounded-pane border-[1.5px] border-dashed border-border-strong/60 p-3',
                i < 2 ? 'flex' : 'hidden sm:flex',
              )}
            >
              <span className="block flex-1 rounded-row bg-surface-muted" />
              <span className={cx('block h-[9px] rounded-[5px] bg-border', name)} />
              <span className="flex justify-between">
                <span className="block h-2 w-[36%] rounded-[5px] bg-surface-muted" />
                <span className="block h-2 w-[16%] rounded-[5px] bg-surface-muted" />
              </span>
            </div>
          ))}
        </div>
      </section>
      <section
        aria-labelledby="market-how"
        className="rounded-dialog bg-surface px-6 py-6 shadow-card lg:px-8"
      >
        <h2
          id="market-how"
          className="mb-4 text-[13px] font-extrabold tracking-[0.04em] text-muted uppercase"
        >
          How buying a pane works
        </h2>
        <ol role="list" className="flex flex-col gap-5 lg:flex-row lg:gap-7">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="flex flex-1 gap-3.5">
              <span
                aria-hidden="true"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-pill bg-text text-sm font-extrabold text-on-dark"
              >
                {i + 1}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-[15px] font-extrabold">{title}</span>
                <span className="text-[13px] leading-normal text-muted">{text}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
