'use client';
// The Marketplace (FR-15.2; OQ-116, screen 13; `revamp/Market.dc.html`): a storefront for panes
// other developers publish. A large search with the order beside it; Everything, Free, Paid and
// topics as chips; the two newest as wide cards with a large picture; then every pane, picture
// first (FR-15.10), with the seller and what it calls in plain words. Searched and filtered in
// the browser, so typing doesn't send a request per keystroke. LR-54: newest publish first, a
// page at a time; while more pages exist, a search also asks the api (after a pause in typing),
// so a pane not loaded yet can still be found.
import { MARKET, type PublicListingSummary } from '@dotpane/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';
import { useEffect, useState } from 'react';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { timeAgo } from '../../lib/format.ts';
import { titled } from '../gallery/needs.ts';
import { ListingCard, marketKeys, useMarketPictures } from './parts.tsx';
import { MarketEmpty } from './MarketEmpty.tsx';
import { RedeemDialog } from './RedeemDialog.tsx';

type Filter = 'all' | 'free' | 'key';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everything' },
  { value: 'free', label: 'Free' },
  { value: 'key', label: 'Paid' },
];

const SORTS = [
  ['new', 'Newest first'],
  ['name', 'Name, A to Z'],
] as const;
type Sort = (typeof SORTS)[number][0];

/** How many topics show before "More topics…", and after. */
const TOPICS = 5;
const MORE_TOPICS = 15;
const WEEK_MS = 7 * 86_400_000;

const CHIP = 'h-10 shrink-0 rounded-pill px-4 text-[13px] font-bold whitespace-nowrap md:h-9';
const MENU =
  'z-30 min-w-48 rounded-card border border-border bg-surface p-2 text-text shadow-overlay';
const MENU_ITEM =
  'flex h-10 cursor-pointer items-center justify-between gap-3 rounded-row px-2.5 text-sm outline-none data-[highlighted]:bg-surface-muted';

/** Name, summary, tags and the seller's handle, every word anywhere. */
export function matches(
  l: PublicListingSummary,
  text: string,
  filter: Filter,
  tag?: string,
): boolean {
  if (filter !== 'all' && l.access !== filter) return false;
  if (tag !== undefined && !l.tags.includes(tag)) return false;
  const hay = [l.name, l.summary, l.seller.handle, l.seller.displayName, ...l.tags]
    .join(' ')
    .toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '')
    .every((w) => hay.includes(w));
}

/** "New this week" for a first version published within a week; otherwise when it changed. */
export function freshness(l: PublicListingSummary, now: Date = new Date()): string {
  const recent = now.getTime() - new Date(l.updatedAt).getTime() < WEEK_MS;
  if (l.version === 1) return recent ? 'New this week' : `Added ${timeAgo(l.updatedAt, now)}`;
  return `Updated ${timeAgo(l.updatedAt, now)}`;
}

/** "8 panes from 3 sellers", "1 pane". */
export function countText(listings: readonly PublicListingSummary[]): string {
  const panes = `${String(listings.length)} ${listings.length === 1 ? 'pane' : 'panes'}`;
  const sellers = new Set(listings.map((l) => l.seller.handle)).size;
  return sellers > 1 ? `${panes} from ${String(sellers)} sellers` : panes;
}

/** `value`, once it has stayed the same for `ms`. */
function useSettled(value: string, ms: number): string {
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

export function MarketView() {
  const market = useInfiniteQuery({
    queryKey: [...marketKeys.all, 'browse'],
    queryFn: ({ pageParam }) =>
      api.call(
        endpoints.listMarket,
        pageParam === 0 ? undefined : { query: { page: String(pageParam) } },
      ),
    initialPageParam: 0,
    getNextPageParam: (last, all) =>
      last.length === MARKET.browsePageSize && all.length <= MARKET.browseMaxPage
        ? all.length
        : undefined,
  });
  const pictures = useMarketPictures();
  const [text, setText] = useState('');
  const words = useSettled(text.trim(), 400);
  // Only when the loaded pages aren't the whole Marketplace: the api's first page of matches.
  const remote = useQuery({
    queryKey: [...marketKeys.all, 'search', words],
    queryFn: () => api.call(endpoints.listMarket, { query: { q: words } }),
    enabled: words !== '' && market.hasNextPage,
  });
  const [filter, setFilter] = useState<Filter>('all');
  const [tag, setTag] = useState<string>();
  const [sort, setSort] = useState<Sort>('new');
  const [moreTopics, setMoreTopics] = useState(false);
  const [redeeming, setRedeeming] = useState(false);

  let body;
  if (market.isPending) body = <Skeleton className="h-64" />;
  else if (market.isError)
    body = (
      <ErrorState
        message={errorMessage(market.error)}
        onRetry={() => {
          void market.refetch();
        }}
      />
    );
  else {
    const loaded = market.data.pages.flat();
    const searching = remote.data !== undefined && words !== '' && text.trim() === words;
    const narrowed = text.trim() !== '' || filter !== 'all' || tag !== undefined;
    const found = (searching ? remote.data : loaded).filter((l) => matches(l, text, filter, tag));
    const shown = sort === 'name' ? [...found].sort((a, b) => a.name.localeCompare(b.name)) : found;
    // The two newest lead the page while nothing narrows it and there is more to show under them.
    const featured = !narrowed && sort === 'new' && shown.length >= 4 ? shown.slice(0, 2) : [];
    const rest = shown.slice(featured.length);
    const counts = new Map<string, number>();
    for (const l of loaded) for (const t of l.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    const allTopics = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const topics = allTopics.slice(0, moreTopics ? MORE_TOPICS : TOPICS).map(([t]) => t);
    if (tag !== undefined && !topics.includes(tag)) topics.push(tag);
    const chip = (on: boolean) =>
      cx(CHIP, on ? 'bg-text text-on-dark' : 'bg-surface hover:bg-surface-muted');
    body =
      loaded.length === 0 ? (
        <MarketEmpty
          onRedeem={() => {
            setRedeeming(true);
          }}
        />
      ) : (
        <>
          <div className="flex items-center gap-2">
            <label className="relative block min-w-0 flex-1">
              <span className="sr-only">Search the Marketplace</span>
              <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted">
                <Icon name="search" size={18} />
              </span>
              <input
                type="search"
                value={text}
                placeholder="Search panes, sellers and topics"
                className="h-14 w-full rounded-pill bg-surface pr-5 pl-12 shadow-card outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-text"
                onChange={(e) => {
                  setText(e.target.value);
                }}
              />
            </label>
            <M.Root>
              <M.Trigger asChild>
                <button
                  type="button"
                  aria-label={`Sort: ${SORTS.find(([value]) => value === sort)?.[1] ?? ''}`}
                  className="flex h-14 shrink-0 items-center gap-1.5 rounded-pill bg-surface px-4 text-[13px] font-bold shadow-card hover:bg-surface-muted"
                >
                  <span className="hidden sm:inline">
                    {SORTS.find(([value]) => value === sort)?.[1]}
                  </span>
                  <Icon name="chevronDown" />
                </button>
              </M.Trigger>
              <M.Portal>
                <M.Content align="end" sideOffset={6} className={MENU}>
                  <M.RadioGroup
                    value={sort}
                    onValueChange={(value) => {
                      setSort(value as Sort);
                    }}
                  >
                    {SORTS.map(([value, label]) => (
                      <M.RadioItem key={value} value={value} className={MENU_ITEM}>
                        {label}
                        <M.ItemIndicator>
                          <Icon name="check" />
                        </M.ItemIndicator>
                      </M.RadioItem>
                    ))}
                  </M.RadioGroup>
                </M.Content>
              </M.Portal>
            </M.Root>
          </div>
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
            <div role="group" aria-label="Show" className="flex shrink-0 gap-1.5">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={filter === f.value}
                  className={chip(filter === f.value)}
                  onClick={() => {
                    setFilter(f.value);
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {topics.length > 0 && (
              <div role="group" aria-label="Topics" className="flex shrink-0 gap-1.5 md:flex-wrap">
                <span aria-hidden="true" className="mx-1 w-px self-stretch bg-border-strong" />
                {topics.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={tag === t}
                    className={chip(tag === t)}
                    onClick={() => {
                      setTag(tag === t ? undefined : t);
                    }}
                  >
                    {titled(t)}
                  </button>
                ))}
                {!moreTopics && allTopics.length > TOPICS && (
                  <button
                    type="button"
                    className={cx(CHIP, 'text-muted hover:bg-surface')}
                    onClick={() => {
                      setMoreTopics(true);
                    }}
                  >
                    More topics…
                  </button>
                )}
              </div>
            )}
          </div>
          {featured.length > 0 && (
            <section aria-labelledby="market-new" className="flex flex-col gap-3">
              <h2 id="market-new" className="text-lg font-extrabold tracking-[-0.02em]">
                New and updated
              </h2>
              <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {featured.map((l) => (
                  <ListingCard
                    key={l.id}
                    listing={l}
                    pictures={pictures.get(l.id)}
                    wide
                    note={freshness(l)}
                  />
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="market-all" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 id="market-all" className="text-lg font-extrabold tracking-[-0.02em]">
                {narrowed ? 'Panes' : 'All panes'}
              </h2>
              <p role="status" className="text-[13px] font-semibold text-muted">
                {countText(shown)}
              </p>
            </div>
            {shown.length === 0 ? (
              <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-card">
                <p className="text-sm">No pane matches. Try another word or filter.</p>
                <Button
                  size="sm"
                  onClick={() => {
                    setText('');
                    setFilter('all');
                    setTag(undefined);
                  }}
                >
                  Show everything
                </Button>
              </div>
            ) : (
              <ul
                aria-label="Panes"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
              >
                {rest.map((l) => (
                  <ListingCard key={l.id} listing={l} pictures={pictures.get(l.id)} />
                ))}
              </ul>
            )}
            {market.hasNextPage && !searching && (
              <div>
                <Button
                  variant="secondary"
                  disabled={market.isFetchingNextPage}
                  onClick={() => {
                    void market.fetchNextPage();
                  }}
                >
                  {market.isFetchingNextPage ? 'Loading…' : 'Show more'}
                </Button>
              </div>
            )}
          </section>
        </>
      );
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3 px-4 pt-5 md:px-6 md:pt-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-[26px] leading-tight font-bold tracking-[-0.035em] md:text-[30px]">
            Marketplace
          </h1>
          <p className="max-w-xl text-sm text-muted">
            Panes made by other developers. Each one is checked by Dotpane before it is listed.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/studio" className={buttonClasses('secondary', 'sm')}>
            Sell your panes
          </Link>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setRedeeming(true);
            }}
          >
            I have a key
          </Button>
        </div>
      </header>
      <div className="flex flex-col gap-5 p-4 md:p-6">{body}</div>
      <RedeemDialog open={redeeming} onOpenChange={setRedeeming} />
    </>
  );
}
