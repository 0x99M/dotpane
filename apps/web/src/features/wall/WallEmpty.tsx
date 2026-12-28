// The public canvas with no wall to show (FR-21.8, OQ-156): the wall itself, waiting. Its places
// are drawn as dashed outlines in the sizes the plans give (FR-21.2), with two cards among them:
// what the wall is, with the way to add a pane, and how a pane gets onto it. From 1280 px it is
// the wall's own 12 by 6 cells; below that the two cards come first, over one strip of places.
// The outlines are a drawing: no pane, no link, nothing for a screen reader.
import { WALL, WALL_SIZES, wallPx } from '@dotpane/shared';
import Link from 'next/link';

import { buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';

/** A row of the 12-cell wall is as tall as a cell is wide: the width less its 11 gaps, by 12. */
const WALL_GRID =
  'xl:grid-cols-12 xl:grid-rows-[repeat(6,minmax(calc((100cqw_-_132px)_/_12),auto))]';
/** A strip of places that ends unfinished, where the whole wall is not drawn: under 1280 px. */
const FADE = 'max-xl:[mask-image:linear-gradient(black_35%,transparent)]';
/** The same, where the three places stand in one row: from 768 px. */
const FADE_ROW = 'md:max-xl:[mask-image:linear-gradient(black_35%,transparent)]';

const SIZE = {
  free: `${String(WALL_SIZES.free.w)} × ${String(WALL_SIZES.free.h)}`,
  pro: `${String(WALL_SIZES.pro.w)} × ${String(WALL_SIZES.pro.h)}`,
  max: `${String(WALL_SIZES.max.w)} × ${String(WALL_SIZES.max.h)}`,
  ultra: `${String(WALL_SIZES.ultra.w)} × ${String(WALL_SIZES.ultra.h)}`,
} as const;

const BAR = 'block rounded-pill bg-border-strong/25';

/** An empty place: the outline of a pane of one plan's size, with a hint of what goes in it. */
function Place({
  plan,
  lines,
  className,
}: {
  plan: 'Free' | 'Pro' | 'Max';
  /** The widths of the hint's lines, each a different one, the first the heavier. */
  lines: readonly string[];
  className: string;
}) {
  const size = { Free: SIZE.free, Pro: SIZE.pro, Max: SIZE.max }[plan];
  return (
    <div
      aria-hidden="true"
      className={cx(
        'relative overflow-hidden rounded-pane border-[1.5px] border-dashed border-border-strong/60 bg-surface/40',
        className,
      )}
    >
      <div className="flex flex-col gap-[9px] p-5">
        <span className={cx(BAR, 'size-[26px]')} />
        {lines.map((width, i) => (
          <span key={width} className={cx(BAR, i === 0 ? 'h-[18px]' : 'h-2.5')} style={{ width }} />
        ))}
      </div>
      <span className="absolute bottom-3 left-4 text-xs font-extrabold text-muted">
        {size} <span className="font-semibold">· {plan}</span>
      </span>
    </div>
  );
}

const STEPS = [
  ['Write one pane', 'HTML, CSS and JS. It calls nothing.'],
  ['Send it for review', 'Nobody sees it until Dotpane approves it.'],
  ['It is on the wall every day', 'In a new order each day: the same chance for every pane.'],
] as const;

export function WallEmpty({
  title,
  action,
  fill,
}: {
  /** "Nothing is on the wall yet.", or that today's wall is empty. */
  title: string;
  /** The name of the way to the user's own pane: "Add your pane", or "Your pane". */
  action: string;
  /** With nothing under it, the dots go to the foot of the page. */
  fill: boolean;
}) {
  return (
    <section className={cx('dp-dots px-4 pt-2 pb-10 md:px-7', fill && 'flex-1')}>
      <div className="@container mx-auto w-full" style={{ maxWidth: wallPx(WALL.cols) }}>
        <div className={cx('grid grid-cols-4 gap-3 md:grid-cols-8', WALL_GRID)}>
          <div className="col-span-4 flex flex-col justify-center rounded-pane bg-surface px-6 py-7 shadow-card md:p-8 xl:col-start-5 xl:row-span-4 xl:row-start-1">
            <span className="flex h-[30px] items-center gap-2 self-start rounded-pill bg-accent-tint pr-3 pl-2.5 text-[12.5px] font-extrabold">
              <span
                aria-hidden="true"
                className="size-2 rounded-pill bg-accent ring-3 ring-accent-soft"
              />
              A new wall every day
            </span>
            <h2 className="mt-[18px] text-[26px] leading-[1.1] font-extrabold tracking-[-0.035em] md:text-[30px]">
              {title}
            </h2>
            <p className="mt-3 text-[15px] leading-normal text-muted">
              Every account has one pane here to show what it makes: a product, a service, a
              portfolio. Every one is on the wall, in a new order each day.
            </p>
            <Link href="/wall/mine" className={cx(buttonClasses('primary'), 'mt-5.5 self-start')}>
              {action}
            </Link>
            <p className="mt-4 text-[12.5px] font-semibold text-muted">
              {SIZE.free} cells on Free, up to {SIZE.ultra} on Ultra.
            </p>
          </div>

          <ol
            aria-label="How a pane gets onto the wall"
            className="col-span-4 flex flex-col justify-center gap-3.5 rounded-pane bg-surface px-6 py-5.5 shadow-card xl:col-start-5 xl:row-span-2 xl:row-start-5"
          >
            {STEPS.map(([name, line], i) => (
              <li key={name} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="grid size-[26px] shrink-0 place-items-center rounded-pill bg-surface-muted text-[12.5px] font-extrabold"
                >
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-extrabold tracking-[-0.01em]">{name}</span>
                  <span className="block text-[13px] text-muted">{line}</span>
                </span>
              </li>
            ))}
          </ol>

          {/* The strip under the cards on a narrower page; from 1280 px, places of the wall. */}
          <Place
            plan="Free"
            lines={['58%', '36%']}
            className={cx(
              'col-span-2 aspect-square xl:col-start-1 xl:row-span-2 xl:row-start-3 xl:aspect-auto',
              FADE_ROW,
            )}
          />
          <Place
            plan="Free"
            lines={['72%', '50%']}
            className={cx(
              'col-span-2 aspect-square xl:col-start-3 xl:row-span-2 xl:row-start-3 xl:aspect-auto',
              FADE_ROW,
            )}
          />
          <Place
            plan="Pro"
            lines={['82%', '56%']}
            className={cx(
              'col-span-4 aspect-[452/220] xl:col-start-1 xl:row-span-2 xl:row-start-1 xl:aspect-auto',
              FADE,
            )}
          />
          <Place
            plan="Pro"
            lines={['70%', '44%']}
            className="col-span-4 max-xl:hidden xl:col-start-1 xl:row-span-2 xl:row-start-5"
          />
          <Place
            plan="Max"
            lines={['88%', '62%', '44%', '80%', '54%']}
            className="col-span-4 max-xl:hidden xl:col-start-9 xl:row-span-4 xl:row-start-1"
          />
          <Place
            plan="Free"
            lines={['66%', '46%']}
            className="col-span-2 max-xl:hidden xl:col-start-9 xl:row-span-2 xl:row-start-5"
          />
          <Place
            plan="Free"
            lines={['58%', '36%']}
            className="col-span-2 max-xl:hidden xl:col-start-11 xl:row-span-2 xl:row-start-5"
          />
        </div>
      </div>
    </section>
  );
}
