'use client';
// My panes with no panes (OQ-134): the three ways a pane gets here, named like the list's own
// filters (From the Gallery, Written by you, Bought). Writing is marked and has the lime button,
// on every plan: Free writes panes too (OQ-136).
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Icon } from '../../components/ui/Icon.tsx';
import { PanePicture } from '../../components/ui/PaneThumb.tsx';

/** The Gallery panes drawn on the cards. A test checks that each still has its picture. */
export const EMPTY_PICTURES = {
  gallery: ['weather', 'clock', 'baremetrics-mrr'],
  bought: 'kanban-board',
} as const;

const TEXT_LINK = 'text-[13px] font-bold underline decoration-border-strong underline-offset-[3px]';
const PICTURE = 'absolute block overflow-hidden rounded-[14px] bg-surface shadow-card';

/** A card's drawing: decorative, on the grid's dots, the same width whatever the card's. */
function Art({ children }: { children: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      className="dp-dots-fine relative h-[216px] overflow-hidden rounded-[18px] bg-bg"
    >
      <div className="absolute top-0 left-1/2 h-full w-[320px] -translate-x-1/2">{children}</div>
    </div>
  );
}

const Bar = ({ className }: { className: string }) => (
  <span className={cx('block h-2 rounded-[4px]', className)} />
);

/** Code beside what it draws. */
function WriteArt() {
  return (
    <Art>
      <div className="absolute top-[30px] left-4 flex h-[152px] w-[196px] flex-col gap-[9px] rounded-[14px] bg-text p-4 shadow-card">
        <Bar className="w-[92px] bg-border-strong" />
        <Bar className="ml-3 w-[126px] bg-accent" />
        <span className="ml-3 font-mono text-[11px] leading-none whitespace-nowrap text-on-dark">
          <span className="text-section-violet">await</span> dash.fetch(url)
        </span>
        <Bar className="ml-3 w-[104px] bg-section-violet" />
        <Bar className="ml-3 w-[74px] bg-border-strong" />
        <Bar className="w-[58px] bg-border-strong" />
      </div>
      <div className="absolute top-[78px] left-[172px] w-[132px] rounded-[14px] bg-surface px-4 py-3.5 shadow-card">
        <span className="block text-[11px] font-bold text-muted">Stars</span>
        <span className="mt-0.5 block text-[30px] leading-[1.1] font-extrabold tracking-[-0.03em]">
          1,284
        </span>
        <span className="mt-1.5 inline-block rounded-pill bg-accent-soft px-2 py-0.5 text-[11px] font-extrabold">
          +12 today
        </span>
      </div>
    </Art>
  );
}

function Way({
  art,
  tag,
  title,
  children,
  actions,
  marked = false,
}: {
  art: ReactNode;
  /** The name the list's filter gives panes that came this way. */
  tag: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
  /** The way the page leads with. */
  marked?: boolean;
}) {
  return (
    <li
      className={cx(
        'flex flex-col rounded-dialog bg-surface p-3.5 pb-5 shadow-card',
        marked && 'ring-2 ring-text ring-inset',
      )}
    >
      {art}
      <div className="flex flex-1 flex-col px-2.5 pt-4.5">
        <span className="self-start rounded-pill bg-surface-muted px-2.5 py-1 text-xs font-extrabold">
          {tag}
        </span>
        <h3 className="mt-3 text-[21px] leading-tight font-extrabold tracking-[-0.025em]">
          {title}
        </h3>
        <p className="mt-2 flex-1 text-sm leading-normal text-muted">{children}</p>
        <div className="mt-4.5 flex flex-wrap items-center gap-3.5">{actions}</div>
      </div>
    </li>
  );
}

export function PanesEmpty({
  onNew,
  onRedeem,
  onImport,
}: {
  onNew: () => void;
  onRedeem: () => void;
  /** Max and Ultra: import panes from a file. Without it, the page says where importing is. */
  onImport?: (() => void) | undefined;
}) {
  return (
    <section aria-labelledby="no-panes">
      <div className="mb-4.5 flex flex-col gap-1 lg:flex-row lg:items-baseline lg:gap-3.5">
        <h2 id="no-panes" className="text-[22px] font-extrabold tracking-[-0.03em]">
          You have no panes yet
        </h2>
        <p className="text-[15px] text-muted">
          A pane is a small HTML, CSS and JS component. They get here three ways.
        </p>
      </div>
      <ul className="grid gap-4 lg:grid-cols-3">
        <Way
          tag="From the Gallery"
          title="Pick a ready-made pane"
          art={
            <Art>
              <PanePicture
                slug={EMPTY_PICTURES.gallery[0]}
                loading="eager"
                className={cx(PICTURE, 'top-10 left-4 w-[150px] -rotate-[7deg]')}
              />
              <PanePicture
                slug={EMPTY_PICTURES.gallery[1]}
                loading="eager"
                className={cx(PICTURE, 'top-[34px] left-[158px] w-[150px] rotate-6')}
              />
              <PanePicture
                slug={EMPTY_PICTURES.gallery[2]}
                loading="eager"
                className={cx(PICTURE, 'top-[66px] left-[66px] w-[196px]')}
              />
            </Art>
          }
          actions={
            <Link href="/gallery" className={buttonClasses('secondary')}>
              Open the Gallery
            </Link>
          }
        >
          Weather, GitHub, Stripe, calendars, games and hundreds more. Add one and it is yours to
          place.
        </Way>
        <Way
          marked
          tag="Written by you"
          title="Write your own"
          art={<WriteArt />}
          actions={
            <Button variant="primary" onClick={onNew}>
              <Icon name="plus" />
              <span className="ml-1.5">New pane</span>
            </Button>
          }
        >
          HTML, CSS and JS with a live preview. Start from a template and change it until it is
          yours.
        </Way>
        <Way
          tag="Bought"
          title="Redeem a key"
          art={
            <Art>
              <PanePicture
                slug={EMPTY_PICTURES.bought}
                loading="eager"
                className={cx(PICTURE, 'top-[30px] left-[122px] w-[176px] rotate-[4deg]')}
              />
              <div className="absolute top-32 left-[18px] flex h-[52px] items-center gap-2.5 rounded-control bg-surface pr-4 pl-3 shadow-card">
                <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-accent text-on-accent">
                  <Icon name="key" size={18} />
                </span>
                <span className="font-mono text-[13px] font-bold tracking-[0.06em]">
                  ••••-••••-••••
                </span>
              </div>
            </Art>
          }
          actions={
            <>
              <Button variant="secondary" onClick={onRedeem}>
                I have a key
              </Button>
              <Link href="/market" className={TEXT_LINK}>
                Open the Marketplace
              </Link>
            </>
          }
        >
          Bought a pane from a seller on the Marketplace? Its key adds the pane here.
        </Way>
      </ul>
      <p className="mt-4.5 text-[13px] text-muted">
        {onImport === undefined ? (
          <>
            Importing panes from a file is on Max.{' '}
            <Link href="/account/plan" className={cx(TEXT_LINK, 'text-text')}>
              See the plans
            </Link>
          </>
        ) : (
          <>
            Have panes in a file?{' '}
            <button type="button" className={cx(TEXT_LINK, 'text-text')} onClick={onImport}>
              Import panes…
            </button>
          </>
        )}
      </p>
    </section>
  );
}
