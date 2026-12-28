'use client';
// The Gallery (FR-13.1, FR-13.2; OQ-116, screen 12; `revamp/Gallery.dc.html`): ready-made panes,
// each shown as it looks (the picture the public site makes from the pane's own code), with its
// name, one line and what it needs in plain words. One search, and on the left the same ways to
// narrow it as the canvas's "Add pane": everything, panes that work without a key, panes that
// use a key the user has, and topics. A card opens the pane's page, where it is set up and
// added. No code is shown anywhere (FR-13.5); Max panes (FR-13.7) carry a Max mark.
import type { GalleryEntry, KeyService, SecretSummary } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { PanePicture } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatNumber } from '../../lib/format.ts';
import { useKeyServices, useSecrets } from '../secrets/keys.ts';
import { galleryKey, needLine } from './needs.ts';
import { ShowMore, useShowMore } from './paging.tsx';
import { matches, needsSetup, normalise } from './search.ts';
import { addable, FIRST_TOPICS, moreOnMax, topicCount, topicCounts, topicName } from './topics.ts';

export { galleryKey };

type Source = 'all' | 'no-key' | 'my-keys' | `tag:${string}`;

const PILL = 'rounded-pill px-2.5 py-1 text-xs font-bold whitespace-nowrap';

/** "Uses your Todoist key", "Needs an Asana key" or "No key needed", as a small mark. */
export function NeedPill({
  entry,
  secrets,
  services,
}: {
  entry: GalleryEntry;
  secrets: readonly SecretSummary[];
  services: readonly KeyService[];
}) {
  const need = needLine(entry, secrets, services);
  if (need === undefined)
    return <span className={cx(PILL, 'bg-surface-muted text-text')}>No key needed</span>;
  return (
    <span
      className={cx(
        PILL,
        'truncate',
        need.ready ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning',
      )}
    >
      {need.text}
    </span>
  );
}

/** A letter where a picture can't be had, sized by its box. */
export function PictureFallback({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="text-4xl font-extrabold text-border-strong">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function GalleryCard({
  entry,
  secrets,
  services,
}: {
  entry: GalleryEntry;
  secrets: readonly SecretSummary[];
  services: readonly KeyService[];
}) {
  const headingId = `gallery-${entry.slug}`;
  return (
    <li>
      <article
        aria-labelledby={headingId}
        className="relative flex h-full flex-col gap-2.5 rounded-card bg-surface p-3 pb-3.5 shadow-card transition-shadow focus-within:ring-2 focus-within:ring-text hover:shadow-overlay"
      >
        <span className="flex h-[170px] items-center justify-center overflow-hidden rounded-row bg-surface-muted p-2.5">
          <PanePicture
            slug={entry.slug}
            className="max-h-full max-w-full rounded-[8px] object-contain"
            fallback={<PictureFallback name={entry.name} />}
          />
        </span>
        <h2 id={headingId} className="flex items-center gap-2 px-1.5 text-[15px] font-extrabold">
          {/* The whole card is the link. */}
          <Link
            href={`/gallery/${entry.slug}`}
            className="min-w-0 truncate outline-none after:absolute after:inset-0 after:rounded-card"
          >
            {entry.name}
          </Link>
          {entry.plan === 'max' && <span className={cx(PILL, 'bg-text text-on-dark')}>Max</span>}
        </h2>
        <p className="line-clamp-2 h-9 px-1.5 text-[13px] leading-[18px] text-muted">
          {entry.summary}
        </p>
        <div className="flex items-center justify-between gap-2 px-1.5">
          <NeedPill entry={entry} secrets={secrets} services={services} />
          {entry.refresh !== null && (
            <span className="shrink-0 text-xs text-muted">{entry.refresh}</span>
          )}
        </div>
      </article>
    </li>
  );
}

function NarrowButton({
  on,
  onClick,
  count,
  children,
}: {
  on: boolean;
  onClick: () => void;
  count?: number;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        'flex h-10 shrink-0 items-center justify-between gap-3 rounded-pill px-3.5 text-left text-sm whitespace-nowrap lg:rounded-row lg:px-3',
        on
          ? 'bg-text font-bold text-on-dark lg:bg-surface lg:text-text'
          : 'bg-surface hover:bg-surface-muted lg:bg-transparent lg:hover:bg-surface',
      )}
    >
      {children}
      {count !== undefined && (
        <span className={cx('text-xs', on ? 'opacity-70 lg:text-muted' : 'text-muted')}>
          {count}
        </span>
      )}
    </button>
  );
}

const SOURCE_TEXT: Record<Exclude<Source, `tag:${string}`>, string> = {
  all: '',
  'no-key': ' that work without a key',
  'my-keys': ' that use a key you have',
};

/**
 * "836 panes", "12 panes in Finance", "3 panes that work without a key, matching “clock”". The
 * count is of panes the account can add; the Max panes a list also shows are said after it
 * ("73 panes in DevOps, and 68 more on Max").
 */
export function countText(count: number, source: Source, text: string, onMax = 0): string {
  const panes = `${formatNumber(count)} ${count === 1 ? 'pane' : 'panes'}`;
  const where = source.startsWith('tag:')
    ? ` in ${topicName(source.slice(4))}`
    : SOURCE_TEXT[source as keyof typeof SOURCE_TEXT];
  const what = normalise(text) === '' ? '' : `${where === '' ? '' : ','} matching “${text.trim()}”`;
  return `${panes}${where}${what}${moreOnMax(onMax)}`;
}

export function GalleryView({
  initialTag,
  initialText,
}: {
  /** `?tag=`: the topic to open on, e.g. from a pane's page. */
  initialTag?: string | undefined;
  /** `?q=`: the search field's text, e.g. a service's name from the Keys page. */
  initialText?: string | undefined;
}) {
  const gallery = useQuery({
    queryKey: galleryKey,
    queryFn: () => api.call(endpoints.listGallery),
  });
  const secrets = useSecrets(true).data ?? [];
  const services = useKeyServices(true).data?.services ?? [];
  const [text, setText] = useState(initialText ?? '');
  const [source, setSource] = useState<Source>(
    initialTag === undefined ? 'all' : `tag:${initialTag}`,
  );
  const [moreTopics, setMoreTopics] = useState(false);
  const page = useShowMore(`${source} ${text}`);
  const entries = gallery.data ?? [];

  const inSource = (entry: GalleryEntry) => {
    if (source === 'all') return true;
    if (source === 'no-key') return !needsSetup(entry);
    if (source === 'my-keys') return needLine(entry, secrets, services)?.ready === true;
    return entry.tags.includes(source.slice(4));
  };
  const shown = entries.filter(
    (entry) => inSource(entry) && matches(entry, { text, tags: [], setupOnly: false }),
  );
  const clear = () => {
    setText('');
    setSource('all');
  };

  const allTopics = topicCounts(entries);
  const topics = moreTopics ? allTopics : allTopics.slice(0, FIRST_TOPICS);
  // A topic opened from a link stays in the list, whether or not it is one of the chosen.
  const chosenTag = source.startsWith('tag:') ? source.slice(4) : undefined;
  if (chosenTag !== undefined && !topics.some((t) => t.tag === chosenTag))
    topics.push(topicCount(entries, chosenTag));
  const canAdd = addable(shown);

  let body;
  if (gallery.isPending) body = <Skeleton className="h-64" />;
  else if (gallery.isError)
    body = (
      <ErrorState
        message={errorMessage(gallery.error)}
        onRetry={() => {
          void gallery.refetch();
        }}
      />
    );
  else
    body = (
      <div className="flex flex-col gap-4 lg:flex-row">
        <nav
          aria-label="Narrow the Gallery"
          className="-mx-4 flex shrink-0 gap-1.5 overflow-x-auto px-4 pb-1 md:-mx-6 md:px-6 lg:mx-0 lg:w-48 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:px-0 lg:pb-0"
        >
          {(
            [
              ['all', 'Everything'],
              ['no-key', 'Works without a key'],
              ['my-keys', 'Uses a key I have'],
            ] as const
          ).map(([value, label]) => (
            <NarrowButton
              key={value}
              on={source === value}
              onClick={() => {
                setSource(value);
              }}
            >
              {label}
            </NarrowButton>
          ))}
          <h2 className="hidden px-3 pt-4 pb-1 text-xs font-bold tracking-[0.04em] text-muted uppercase lg:block">
            Topics
          </h2>
          {topics.map(({ tag, name, count }) => (
            <NarrowButton
              key={tag}
              on={source === `tag:${tag}`}
              count={count}
              onClick={() => {
                setSource(`tag:${tag}`);
              }}
            >
              {name}
            </NarrowButton>
          ))}
          {!moreTopics && allTopics.length > FIRST_TOPICS && (
            <button
              type="button"
              className="flex h-10 shrink-0 items-center rounded-pill px-3.5 text-left text-sm whitespace-nowrap text-muted hover:bg-surface lg:rounded-row lg:px-3"
              onClick={() => {
                setMoreTopics(true);
              }}
            >
              More topics…
            </button>
          )}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <p role="status" className="sr-only">
            {countText(canAdd, source, text, shown.length - canAdd)}
          </p>
          {shown.length === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-card">
              <h2 className="text-lg font-bold">Nothing in the Gallery matches that yet.</h2>
              <p className="text-sm text-muted">
                {source === 'my-keys' && normalise(text) === ''
                  ? 'No Gallery pane uses a key you have yet. Add a key on the Keys page, or look at everything.'
                  : 'Try another word or topic, or write the pane yourself: any API with a key works through Dotpane.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={clear}>Clear search</Button>
                <Link href="/panes" className={buttonClasses('primary')}>
                  Go to My panes
                </Link>
              </div>
            </div>
          ) : (
            <ul
              aria-label="Gallery panes"
              className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
            >
              {shown.slice(0, page.count).map((entry) => (
                <GalleryCard key={entry.slug} entry={entry} secrets={secrets} services={services} />
              ))}
            </ul>
          )}
          <ShowMore total={shown.length} count={page.count} onMore={page.more} />
        </div>
      </div>
    );

  return (
    <>
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 pt-5 md:px-6 md:pt-6">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] leading-tight font-bold tracking-[-0.035em] md:text-[30px]">
            Gallery
          </h1>
          {gallery.isSuccess && (
            <span className="text-[13px] font-semibold text-muted">
              {formatNumber(entries.length)} ready-made panes
            </span>
          )}
        </div>
        <label className="relative block w-full sm:w-96">
          <span className="sr-only">Search the Gallery</span>
          <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted">
            <Icon name="search" />
          </span>
          <input
            type="search"
            value={text}
            placeholder="Search by name or service, like GitHub"
            className="h-12 w-full rounded-pill bg-surface pr-4 pl-10 text-sm shadow-card outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-text md:h-11"
            onChange={(e) => {
              setText(e.target.value);
            }}
          />
        </label>
      </header>
      <div className="p-4 md:p-6">{body}</div>
    </>
  );
}
