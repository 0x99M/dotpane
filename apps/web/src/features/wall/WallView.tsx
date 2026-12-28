'use client';
// The public canvas (FR-21, OQ-145): anyone can open it, signed in or not. The wall is at the
// top: every public pane in the day's order, as many cells across as the screen holds, loading as
// it is scrolled and running only near the screen (OQ-160); under it is the same order as a list,
// with a search. A category fades the other panes of the wall and moves nothing, and filters the
// list fully. A pane opens into a dialog with the one link its owner gave (WallPaneDialog).
import type { FrameHost } from '@dotpane/frame-host';
import {
  fillWall,
  packWall,
  WALL,
  WALL_CATEGORIES,
  WALL_CATEGORY_LABELS,
  type WallCard,
  type WallCategory,
  type WallGalleryPane,
  wallInvites,
  wallPx,
} from '@dotpane/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { LogoMark } from '../../components/shell/LogoMark.tsx';
import { buttonClasses } from '../../components/ui/Button.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useElementWidth } from '../../lib/dom-hooks.ts';
import { untilText } from './wall-picture.ts';
import { createWallHostApi } from './wall-host.ts';
import { WallEmpty } from './WallEmpty.tsx';
import { wallKeys, WallPane } from './WallPane.tsx';
import { WallPaneDialog } from './WallPaneDialog.tsx';
import { WallPictureDialog } from './WallPictureDialog.tsx';

const PITCH = WALL.cell + WALL.gap;

/** The value, once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [value, ms]);
  return settled;
}

/** The time, kept current to the minute: for "a new order in 9 h 12 min". */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

function Chip({
  label,
  count,
  on,
  onClick,
}: {
  label: string;
  count: number;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        'flex min-h-11 shrink-0 items-center gap-1.5 rounded-pill px-3.5 text-[13px] font-bold whitespace-nowrap shadow-card md:min-h-9',
        on ? 'bg-text text-on-dark' : 'bg-surface text-text hover:bg-surface-muted',
      )}
    >
      {label}
      <span className={cx('font-semibold', on ? 'text-on-dark-muted' : 'text-muted')}>{count}</span>
    </button>
  );
}

/** A pane on the wall: running, with a bar that names it and opens it. */
function Placed({
  pane,
  scale,
  faded,
  keep,
  hostApi,
  onOpen,
  onHost,
}: {
  pane: WallCard;
  scale: number;
  faded: boolean;
  /** Keeps running once started, far from the screen too: the first rows (the picture's). */
  keep: boolean;
  hostApi: ReturnType<typeof createWallHostApi>;
  onOpen: (pane: WallCard) => void;
  onHost: (id: string, host: FrameHost | null) => void;
}) {
  const report = useCallback(
    (host: FrameHost | null) => {
      onHost(pane.id, host);
    },
    [onHost, pane.id],
  );
  return (
    <div
      className={cx('group relative transition-[opacity,filter]', faded && 'opacity-25 grayscale')}
      data-faded={faded}
    >
      <WallPane
        pane={pane}
        hostApi={hostApi}
        scale={scale}
        interactive
        stopAway={!keep}
        onHost={report}
      />
      {/* With a pointer, a bar on hover names the pane. On a phone only the button stays, small. */}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-row bg-surface/95 py-1.5 pr-1.5 pl-3 opacity-0 shadow-overlay transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:inset-x-auto max-md:right-2 max-md:bg-transparent max-md:p-0 max-md:opacity-100 max-md:shadow-none">
        <span className="min-w-0 truncate text-xs font-bold max-md:hidden">
          {pane.name}
          <span className="font-semibold text-muted">
            {' · '}
            {pane.categories.map((c) => WALL_CATEGORY_LABELS[c]).join(', ')}
          </span>
        </span>
        <button
          type="button"
          aria-label={`Open ${pane.name}`}
          onClick={() => {
            onOpen(pane);
          }}
          className="pointer-events-auto min-h-8 shrink-0 rounded-pill bg-text px-3 text-xs font-bold text-on-dark max-md:min-h-11 max-md:px-4 max-md:shadow-overlay"
        >
          Open
        </button>
      </div>
    </div>
  );
}

/** A free place of a wall with few panes: the first is a way to add one, the others a drawing. */
function Invite({ link }: { link: boolean }) {
  const inner = (
    <>
      <Icon name="plus" size={22} />
      <span className="text-[13px] font-extrabold">Your pane here</span>
    </>
  );
  const box =
    'flex size-full flex-col items-center justify-center gap-1 rounded-pane border-[1.5px] border-dashed border-border-strong bg-accent-tint text-center text-text';
  return link ? (
    <Link href="/wall/mine" className={cx(box, 'hover:bg-accent-tint-strong')}>
      {inner}
    </Link>
  ) : (
    <div aria-hidden="true" className={box}>
      {inner}
    </div>
  );
}

/**
 * OQ-161: a Gallery pane in a free place of a young wall. It runs like a public pane, with its
 * Gallery settings, and is marked as the Gallery's: no dialog, no counts, a link to its page.
 */
function FromGallery({
  pane,
  scale,
  faded,
  hostApi,
}: {
  pane: WallGalleryPane;
  scale: number;
  faded: boolean;
  hostApi: ReturnType<typeof createWallHostApi>;
}) {
  const props = useMemo(() => ({ ...pane.props }), [pane.props]);
  return (
    <div
      className={cx('group relative transition-[opacity,filter]', faded && 'opacity-25 grayscale')}
      data-faded={faded}
    >
      <WallPane
        pane={{ id: pane.slug, name: pane.name, w: pane.w, h: pane.h }}
        hostApi={hostApi}
        scale={scale}
        interactive
        stopAway
        gallery={{ props }}
      />
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-row bg-surface/95 py-1.5 pr-1.5 pl-3 opacity-0 shadow-overlay transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:inset-x-auto max-md:right-2 max-md:bg-transparent max-md:p-0 max-md:opacity-100 max-md:shadow-none">
        <span className="min-w-0 truncate text-xs font-bold max-md:hidden">
          {pane.name}
          <span className="font-semibold text-muted"> · From the Gallery</span>
        </span>
        <Link
          href={`/gallery/${pane.slug}`}
          aria-label={`${pane.name}, from the Gallery: see it in the Gallery`}
          className="pointer-events-auto flex min-h-8 shrink-0 items-center rounded-pill bg-surface-muted px-3 text-xs font-bold text-text hover:bg-border max-md:min-h-11 max-md:bg-surface max-md:px-4 max-md:shadow-overlay"
        >
          From the Gallery
        </Link>
      </div>
    </div>
  );
}

/**
 * The wall (FR-21.5, OQ-160): the day's order laid out as many cells across as the box holds,
 * every pane at its own size (a wider one at the wall's width). More of the order is read when
 * the wall's foot comes near the screen.
 */
function TheWall({
  order,
  total,
  first,
  more,
  onMore,
  category,
  hostApi,
  onOpen,
  onHost,
}: {
  order: readonly WallCard[];
  total: number;
  /** Today's first rows, by id: they keep running once started. */
  first: ReadonlySet<string>;
  more: boolean;
  onMore: () => void;
  category: WallCategory | undefined;
  hostApi: ReturnType<typeof createWallHostApi>;
  onOpen: (pane: WallCard) => void;
  onHost: (id: string, host: FrameHost | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const width = useElementWidth(box);
  const cols = Math.min(
    WALL.maxCols,
    Math.max(WALL.minCols, Math.floor((width + WALL.gap) / PITCH)),
  );
  const cards = useMemo(() => new Map(order.map((p) => [p.id, p])), [order]);
  const { placements, rows } = useMemo(() => packWall(order, cols), [order, cols]);
  const inviting = total < WALL.invitesBelow && !more;
  // OQ-161: while it invites panes, the first free place invites one, and Gallery panes follow
  // until the wall holds a dozen, then fill what is left inside it; any 2 × 2 place still free
  // invites too. Until the Gallery's list is read (or if it can't be), every free place invites.
  const galleryList = useQuery({
    queryKey: wallKeys.gallery,
    queryFn: () => api.call(endpoints.wallGallery),
    enabled: inviting,
    staleTime: 5 * 60_000,
  });
  const galleryPanes = galleryList.data?.panes;
  const filled = useMemo(
    () =>
      inviting && galleryPanes !== undefined
        ? fillWall(
            placements,
            cols,
            WALL.inviteRows,
            galleryPanes.map((g) => ({ id: g.slug, w: g.w, h: g.h })),
            Math.max(0, WALL.youngWallPanes - total),
          )
        : null,
    [inviting, galleryPanes, placements, cols, total],
  );
  const height = filled?.rows ?? (inviting ? Math.max(rows, WALL.inviteRows) : rows);
  const invites = useMemo(() => {
    if (!inviting) return [];
    return filled?.invites ?? wallInvites(placements, cols, height);
  }, [inviting, filled, placements, cols, height]);
  const fromGallery = useMemo(
    () => new Map((galleryPanes ?? []).map((g) => [g.slug, g])),
    [galleryPanes],
  );
  // The next page of the order, when the wall's foot comes within 600 px of the screen.
  useEffect(() => {
    const element = foot.current;
    if (!more || element === null || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onMore();
      },
      { rootMargin: '600px' },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [more, onMore, placements.length]);
  const faded = (pane: WallCard) => category !== undefined && !pane.categories.includes(category);
  return (
    <section aria-label="Today’s wall" className="dp-dots px-4 pt-2 pb-8 md:px-7">
      <div ref={box}>
        {width > 0 && (
          <div
            className="relative mx-auto"
            data-wall-cols={cols}
            style={{ width: wallPx(cols), height: height > 0 ? wallPx(height) : 0 }}
          >
            {placements.map((p) => {
              const card = cards.get(p.id);
              return card === undefined ? null : (
                <div
                  key={p.id}
                  className="absolute"
                  style={{ left: p.x * PITCH, top: p.y * PITCH }}
                >
                  <Placed
                    pane={card}
                    scale={p.scale}
                    faded={faded(card)}
                    keep={first.has(p.id)}
                    hostApi={hostApi}
                    onOpen={onOpen}
                    onHost={onHost}
                  />
                </div>
              );
            })}
            {filled?.extras.map((spot) => {
              const pane = fromGallery.get(spot.id);
              return pane === undefined ? null : (
                <div
                  key={`gallery:${spot.id}`}
                  className="absolute"
                  style={{ left: spot.x * PITCH, top: spot.y * PITCH }}
                >
                  <FromGallery
                    pane={pane}
                    scale={spot.scale}
                    faded={category !== undefined}
                    hostApi={hostApi}
                  />
                </div>
              );
            })}
            {invites.map((spot, i) => (
              <div
                key={`${String(spot.x)},${String(spot.y)}`}
                className="absolute"
                style={{
                  left: spot.x * PITCH,
                  top: spot.y * PITCH,
                  width: wallPx(2),
                  height: wallPx(2),
                }}
              >
                <Invite link={i === 0} />
              </div>
            ))}
          </div>
        )}
        <div ref={foot} aria-hidden="true" />
        {more && (
          <div className="mt-6 text-center">
            <button type="button" className={buttonClasses('secondary', 'sm')} onClick={onMore}>
              Show more of the wall
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function ListCard({
  pane,
  hostApi,
  onOpen,
}: {
  pane: WallCard;
  hostApi: ReturnType<typeof createWallHostApi>;
  onOpen: (pane: WallCard) => void;
}) {
  const scale = Math.min(288 / wallPx(pane.w), 150 / wallPx(pane.h));
  return (
    <li className="relative flex flex-col rounded-pane bg-surface p-4 shadow-card">
      <div className="relative grid h-[170px] place-items-center overflow-hidden rounded-row bg-surface-muted">
        <WallPane pane={pane} hostApi={hostApi} scale={scale} interactive={false} />
        {pane.onWall && (
          <span className="absolute top-2 left-2 rounded-pill bg-accent px-2.5 py-1 text-[11px] font-bold text-on-accent">
            In the first rows today
          </span>
        )}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 truncate text-[15px] font-extrabold tracking-[-0.02em]">
          <button
            type="button"
            className="after:absolute after:inset-0 after:rounded-pane"
            onClick={() => {
              onOpen(pane);
            }}
          >
            {pane.name}
          </button>
        </h3>
        <span className="shrink-0 text-xs font-bold text-muted">
          {pane.w} × {pane.h}
        </span>
      </div>
      <p className="truncate text-[13px] text-muted">by {pane.by}</p>
      <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Categories">
        {pane.categories.map((c) => (
          <li key={c} className="rounded-pill bg-surface-muted px-2.5 py-0.5 text-xs font-bold">
            {WALL_CATEGORY_LABELS[c]}
          </li>
        ))}
      </ul>
    </li>
  );
}

export function WallView({ signedIn, openId }: { signedIn: boolean; openId?: string | undefined }) {
  const hostApi = useMemo(() => createWallHostApi(), []);
  const now = useNow();
  const wall = useQuery({
    queryKey: wallKeys.today,
    queryFn: () => api.call(endpoints.wallToday),
  });
  const mine = useQuery({
    queryKey: wallKeys.mine,
    queryFn: () => api.call(endpoints.wallMine),
    enabled: signedIn,
  });
  const [category, setCategory] = useState<WallCategory | undefined>();
  const [text, setText] = useState('');
  const q = useSettled(text.trim(), 350);
  const list = useInfiniteQuery({
    queryKey: wallKeys.list(category, q),
    queryFn: ({ pageParam }) =>
      api.call(endpoints.wallList, {
        query: {
          ...(category === undefined ? {} : { category }),
          ...(q === '' ? {} : { q }),
          ...(pageParam === 1 ? {} : { page: String(pageParam) }),
        },
      }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
  });
  // The wall's order: the list with no filter, so the two share their pages (OQ-160).
  const order = useInfiniteQuery({
    queryKey: wallKeys.list(undefined, ''),
    queryFn: ({ pageParam }) =>
      api.call(endpoints.wallList, {
        query: pageParam === 1 ? {} : { page: String(pageParam) },
      }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
    enabled: (wall.data?.total ?? 0) > 0,
  });
  const ordered = useMemo(() => order.data?.pages.flatMap((p) => p.panes) ?? [], [order.data]);
  const firstIds = useMemo(
    () => new Set(wall.data?.panes.map((p) => p.id) ?? []),
    [wall.data?.panes],
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = order;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const [opened, setOpened] = useState<WallCard | undefined>();
  // A link to one pane (`/wall?pane=<id>`) opens it.
  const linked = useQuery({
    queryKey: ['wall', 'pane', openId],
    queryFn: () => api.call(endpoints.wallPane, { params: { id: openId ?? '' } }),
    enabled: openId !== undefined,
    retry: false,
  });
  const shownLinked = useRef(false);
  useEffect(() => {
    if (linked.data === undefined || shownLinked.current) return;
    shownLinked.current = true;
    setOpened(linked.data);
  }, [linked.data]);

  // The wall's running panes, for the picture.
  const [hosts, setHosts] = useState<ReadonlyMap<string, FrameHost>>(new Map());
  const onHost = useCallback((id: string, host: FrameHost | null) => {
    setHosts((current) => {
      const next = new Map(current);
      if (host === null) next.delete(id);
      else next.set(id, host);
      return next;
    });
  }, []);
  const [picturing, setPicturing] = useState(false);

  const nextDraw = wall.data === undefined ? '' : untilText(new Date(wall.data.nextDrawAt), now);
  const myId = mine.data?.entry?.id;
  const mineOnWall =
    myId !== undefined && wall.data?.placements.some((p) => p.id === myId) === true
      ? myId
      : undefined;
  const panes = list.data?.pages.flatMap((p) => p.panes) ?? [];
  const drawn = wall.data?.placements.length ?? 0;
  const onWall = wall.data?.total ?? 0;
  const myPaneLabel = mine.data?.entry == null ? 'Add your pane' : 'Your pane';
  const total = list.data?.pages[0]?.total ?? 0;

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-4 pt-4 pb-3 md:px-7 md:pt-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
          <a
            href={signedIn ? '/' : 'https://dotpane.com'}
            className="flex items-center gap-2 text-lg font-extrabold tracking-[-0.03em]"
          >
            <LogoMark size={22} />
            dotpane
          </a>
          <h1 className="text-xl font-extrabold tracking-[-0.03em]">The public canvas</h1>
          {wall.data !== undefined && (
            <p className="flex items-center gap-2 text-[13px] font-semibold text-muted">
              {/* No public pane at all: said in words, with a grey dot where a wall has none. */}
              {wall.data.total === 0 && (
                <span aria-hidden="true" className="size-2 rounded-pill bg-border-strong" />
              )}
              <span>
                {wall.data.total === 0 && 'No panes yet'}
                {wall.data.total > 0 &&
                  (onWall === 1 ? '1 pane on the wall' : `${String(onWall)} panes on the wall`)}
                {' · '}a new order in {nextDraw}
              </span>
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {/* A wall with nothing on it has no picture to save (OQ-156). */}
          {(wall.data === undefined || drawn > 0) && (
            <button
              type="button"
              className={buttonClasses('secondary', 'sm')}
              disabled={wall.data === undefined}
              onClick={() => {
                setPicturing(true);
              }}
            >
              <Icon name="share" size={18} />
              {/* On a phone the icon alone: the three actions fit one row. */}
              <span className="max-md:sr-only">Save a picture</span>
            </button>
          )}
          <Link href="/wall/mine" className={buttonClasses('primary', 'sm')}>
            <Icon name="plus" size={18} />
            {myPaneLabel}
          </Link>
          {!signedIn && (
            <Link href="/sign-in" className={buttonClasses('ghost', 'sm')}>
              Sign in
            </Link>
          )}
        </div>
      </header>

      {wall.data !== undefined && wall.data.total > 0 && (
        <div
          role="group"
          aria-label="Categories"
          className="flex gap-2 overflow-x-auto px-4 pb-4 md:px-7"
        >
          <Chip
            label="All"
            count={wall.data.total}
            on={category === undefined}
            onClick={() => {
              setCategory(undefined);
            }}
          />
          {WALL_CATEGORIES.filter((c) => wall.data.counts[c] > 0).map((c) => (
            <Chip
              key={c}
              label={WALL_CATEGORY_LABELS[c]}
              count={wall.data.counts[c]}
              on={category === c}
              onClick={() => {
                setCategory(category === c ? undefined : c);
              }}
            />
          ))}
        </div>
      )}

      <main className="flex flex-1 flex-col">
        {wall.isPending && (
          <div className="px-4 md:px-7">
            <Skeleton className="h-80" />
          </div>
        )}
        {wall.isError && (
          <div className="px-4 md:px-7">
            <ErrorState
              title="The public canvas couldn’t be loaded."
              message={errorMessage(wall.error)}
              onRetry={() => void wall.refetch()}
            />
          </div>
        )}
        {wall.data !== undefined &&
          (wall.data.total > 0 ? (
            <>
              {order.isPending && (
                <div className="px-4 md:px-7">
                  <Skeleton className="h-80" />
                </div>
              )}
              {order.isError && (
                <div className="px-4 md:px-7">
                  <ErrorState
                    message={errorMessage(order.error)}
                    onRetry={() => void order.refetch()}
                  />
                </div>
              )}
              {order.data !== undefined && (
                <TheWall
                  order={ordered}
                  total={wall.data.total}
                  first={firstIds}
                  more={hasNextPage}
                  onMore={loadMore}
                  category={category}
                  hostApi={hostApi}
                  onOpen={setOpened}
                  onHost={onHost}
                />
              )}
            </>
          ) : (
            <WallEmpty title="Nothing is on the wall yet." action={myPaneLabel} fill />
          ))}

        {wall.data !== undefined && wall.data.total > 0 && (
          <section className="px-4 pt-8 pb-12 md:px-7">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold tracking-[-0.03em]">
                  {category === undefined ? 'All public panes' : WALL_CATEGORY_LABELS[category]}
                  <span className="font-bold text-muted"> · {total}</span>
                </h2>
                <p className="mt-1 text-[13px] text-muted">
                  The wall’s panes as a list, in the same order, to search and filter. A new order
                  each day.
                </p>
              </div>
              <label className="flex h-11 w-full items-center gap-2 rounded-pill bg-surface px-4 text-sm shadow-card md:w-72">
                <span className="text-muted">
                  <Icon name="search" size={17} />
                </span>
                <span className="sr-only">Search the public panes</span>
                <input
                  type="search"
                  value={text}
                  maxLength={WALL.maxSearchLength}
                  onChange={(event) => {
                    setText(event.target.value);
                  }}
                  placeholder="Search the public panes"
                  className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted"
                />
              </label>
            </div>
            {list.isPending && <Skeleton className="mt-5 h-56" />}
            {list.isError && (
              <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
            )}
            {list.data !== undefined && panes.length === 0 && (
              <p className="mt-8 text-center text-sm text-muted">No public pane matches.</p>
            )}
            <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {panes.map((pane) => (
                <ListCard key={pane.id} pane={pane} hostApi={hostApi} onOpen={setOpened} />
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="mt-6 text-center">
                <button
                  type="button"
                  className={buttonClasses('secondary', 'sm')}
                  disabled={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  Show more
                </button>
              </div>
            )}
          </section>
        )}
      </main>

      <WallPaneDialog
        pane={opened}
        hostApi={hostApi}
        nextDraw={nextDraw}
        onClose={() => {
          setOpened(undefined);
        }}
      />
      {wall.data !== undefined && (
        <WallPictureDialog
          open={picturing}
          onClose={() => {
            setPicturing(false);
          }}
          day={wall.data.day}
          placements={wall.data.placements}
          hosts={hosts}
          mine={mineOnWall}
          whyNotMine={
            !signedIn
              ? 'Sign in to choose your own pane.'
              : 'Only on a day your pane is in the first rows.'
          }
        />
      )}
    </div>
  );
}
