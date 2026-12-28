'use client';
// "Add pane" (OQ-116, screen 5, as redrawn in OQ-120; UI-BASIC §3.2, FR-05.1, FR-13.6;
// `docs/design/app/revamp/AddPaneCards.dc.html`). On the left, where to look, each with how many
// panes it holds: the user's own panes, or the Gallery, whole or narrowed to panes that need no
// key, panes that use a key the user has, or a topic. Beside it the panes as cards, the same
// card as the Gallery's: the pane's picture, its name, one line and what it needs, by service
// name. Choosing one opens its keys and settings and "Add to canvas" on the right, so setting a
// pane up never leaves the dialog. One search runs over the user's panes and the Gallery.
import type { GalleryEntry } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { PanePicture } from '../../components/ui/PaneThumb.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatDate, formatNumber } from '../../lib/format.ts';
import { NeedPill, PictureFallback } from '../gallery/GalleryView.tsx';
import { galleryKey, keyFor, needLine } from '../gallery/needs.ts';
import { ShowMore, useShowMore } from '../gallery/paging.tsx';
import { matches, needsSetup, normalise } from '../gallery/search.ts';
import { addable, FIRST_TOPICS, moreOnMax, topicCounts, topicName } from '../gallery/topics.ts';
import { UseGalleryPaneForm } from '../gallery/UseGalleryPane.tsx';
import { hostList, useKeyServices, useSecrets } from '../secrets/keys.ts';

export interface AddPaneDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (paneId: string) => void;
  adding: boolean;
  error?: string | undefined;
  /** The canvas a Gallery pane goes on. */
  canvasId: string;
  /**
   * Where to look first, when the opener says so (the empty canvas's "Browse the Gallery" and
   * "Choose from My panes", OQ-149). Left out: the user's own panes when they have any.
   */
  from?: 'all' | 'mine' | undefined;
  /** Saves the canvas's layout before a Gallery pane is placed. */
  beforeGalleryUse: () => Promise<void>;
  /** A Gallery pane was added to this canvas. */
  onGalleryUsed: () => void;
}

type Source = 'mine' | 'all' | 'no-key' | 'my-keys' | `tag:${string}`;

// A chip in a row under 1024px, a row of the list on the left from there up.
const SOURCE =
  'flex h-10 shrink-0 items-center justify-between gap-2 rounded-pill px-3.5 text-left text-sm whitespace-nowrap lg:rounded-row lg:px-2.5';
const SOURCE_OFF = 'bg-surface hover:bg-border lg:bg-transparent lg:hover:bg-surface-muted';

function SourceButton({
  on,
  onClick,
  count,
  children,
}: {
  on: boolean;
  onClick: () => void;
  /** How many panes it holds, once that is known. */
  count?: number | undefined;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        SOURCE,
        on ? 'bg-text font-bold text-on-dark lg:bg-surface-muted lg:text-text' : SOURCE_OFF,
      )}
    >
      {children}
      {count !== undefined && (
        <span
          className={cx(
            'text-xs font-semibold tabular-nums',
            on ? 'opacity-70 lg:text-muted lg:opacity-100' : 'text-muted',
          )}
        >
          {formatNumber(count)}
        </span>
      )}
    </button>
  );
}

const HEAD = 'hidden px-2.5 pb-1 text-xs font-bold tracking-[0.04em] text-muted uppercase lg:block';

// Two cards across where there is little room (a phone, or beside the chosen pane on a small
// window), three where there is a lot. The widths are the list's own, not the window's.
const GRID = 'grid grid-cols-2 gap-2.5 @md:gap-3 @3xl:grid-cols-3';
const CARD =
  'flex h-full w-full min-w-0 flex-col gap-2 rounded-pane bg-surface p-2.5 pb-3 text-left shadow-card transition-shadow hover:shadow-overlay aria-pressed:ring-2 aria-pressed:ring-text';
const CARD_PICTURE =
  'flex h-[92px] items-center justify-center overflow-hidden rounded-row bg-surface-muted p-2 @md:h-[136px] @md:p-2.5';
const PICTURE = 'max-h-full max-w-full rounded-[6px] object-contain';
const CARD_NAME = 'min-w-0 truncate text-sm font-extrabold @md:text-[15px]';

const paneCount = (count: number) => `${formatNumber(count)} ${count === 1 ? 'pane' : 'panes'}`;

/** A pane's picture in its box: the Gallery's for a Gallery pane, otherwise its first letter. */
function Picture({ name, slug }: { name: string; slug: string | null }) {
  const letter = <PictureFallback name={name} />;
  return slug === null ? letter : <PanePicture slug={slug} className={PICTURE} fallback={letter} />;
}

type Chosen =
  | {
      kind: 'mine';
      id: string;
      name: string;
      version: number;
      savedAt: string;
      /** The Gallery pane it is a copy of, for its picture. */
      slug: string | null;
    }
  | { kind: 'gallery'; entry: GalleryEntry };

export function AddPaneDialog({
  open,
  onOpenChange,
  onAdd,
  adding,
  error,
  canvasId,
  from,
  beforeGalleryUse,
  onGalleryUsed,
}: AddPaneDialogProps) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Source>();
  const [moreTopics, setMoreTopics] = useState(false);
  const [chosen, setChosen] = useState<Chosen>();
  const panes = useQuery({
    queryKey: ['panes'],
    queryFn: () => api.call(endpoints.listPanes),
    enabled: open,
  });
  const gallery = useQuery({
    queryKey: galleryKey,
    queryFn: () => api.call(endpoints.listGallery),
    enabled: open,
  });
  // Nothing is asked for until the dialog is open: a canvas makes only its own calls.
  const keys = useSecrets(open);
  const secrets = keys.data ?? [];
  const services = useKeyServices(open).data?.services ?? [];

  const saved = (panes.data ?? []).filter((p) => p.latestVersionNumber !== null);
  // Until the user picks: their own panes when they have any, otherwise the Gallery.
  const source: Source =
    picked ?? from ?? (panes.data !== undefined && saved.length === 0 ? 'all' : 'mine');
  const term = normalise(text);
  const searching = term !== '';
  const entries = gallery.data ?? [];
  const allTopics = topicCounts(entries);
  const topics = moreTopics ? allTopics : allTopics.slice(0, FIRST_TOPICS);
  // How many panes each place holds that the account can add (OQ-120): the Gallery's once it is
  // read, the keys' once they are.
  const counts = {
    mine: panes.data === undefined ? undefined : saved.length,
    all: gallery.data === undefined ? undefined : addable(entries),
    'no-key':
      gallery.data === undefined ? undefined : addable(entries.filter((e) => !needsSetup(e))),
    'my-keys':
      gallery.data === undefined || keys.data === undefined
        ? undefined
        : addable(entries.filter((e) => needLine(e, secrets, services)?.ready === true)),
  };

  // One search runs over both; without one, the left side says where to look.
  const mine = saved.filter((p) =>
    searching ? p.name.toLowerCase().includes(term) : source === 'mine',
  );
  const fromGallery = entries.filter((entry) => {
    if (searching) return matches(entry, { text, tags: [], setupOnly: false });
    if (source === 'mine') return false;
    if (source === 'no-key') return !needsSetup(entry);
    if (source === 'my-keys') return needLine(entry, secrets, services)?.ready === true;
    if (source.startsWith('tag:')) return entry.tags.includes(source.slice(4));
    return true;
  });
  const page = useShowMore(`${source} ${term}`);
  const pick = (next: Source) => {
    setText('');
    setPicked(next);
  };
  const usesGallery = searching || source !== 'mine';
  const read = panes.data !== undefined && (!usesGallery || gallery.data !== undefined);

  // Opening the right side takes a column from the cards: the chosen one stays in view.
  const cards = useRef<HTMLDivElement>(null);
  const chosenKey =
    chosen === undefined ? undefined : chosen.kind === 'mine' ? chosen.id : chosen.entry.slug;
  useEffect(() => {
    if (chosenKey !== undefined)
      cards.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [chosenKey]);

  const heading = searching
    ? `Your panes and the Gallery matching “${text.trim()}”`
    : source === 'mine'
      ? 'My panes'
      : source === 'all'
        ? 'The Gallery'
        : source === 'no-key'
          ? 'Works without a key'
          : source === 'my-keys'
            ? 'Uses a key I have'
            : topicName(source.slice(4));

  const list = (
    <div
      ref={cards}
      className={cx(
        '@container flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-y-auto bg-bg px-4 pt-2 pb-4 lg:px-5 lg:pt-[18px] lg:pb-5',
        chosen !== undefined && 'max-lg:hidden',
      )}
    >
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <h3 className="text-lg font-extrabold tracking-[-0.02em]">{heading}</h3>
        {read && (
          <span className="text-[13px] font-semibold text-muted">
            {paneCount(mine.length + addable(fromGallery))}
            {moreOnMax(fromGallery.length - addable(fromGallery))}
          </span>
        )}
      </div>
      {(panes.isPending || (gallery.isPending && source !== 'mine')) && (
        <div aria-hidden="true" className={GRID}>
          <div className="h-56 animate-pulse rounded-pane bg-surface" />
          <div className="h-56 animate-pulse rounded-pane bg-surface" />
        </div>
      )}
      {panes.isError && (
        <ErrorState
          message={errorMessage(panes.error)}
          onRetry={() => {
            void panes.refetch();
          }}
        />
      )}
      {gallery.isError && usesGallery && (
        <ErrorState
          message={errorMessage(gallery.error)}
          onRetry={() => {
            void gallery.refetch();
          }}
        />
      )}
      {panes.data !== undefined && !searching && source === 'mine' && saved.length === 0 && (
        <p className="text-sm text-muted">
          You have no saved panes yet.{' '}
          <Link href="/panes" className="font-semibold text-text underline underline-offset-2">
            Write one in the editor
          </Link>
          , or pick one from the Gallery.
        </p>
      )}
      {panes.data !== undefined &&
        gallery.data !== undefined &&
        mine.length + fromGallery.length === 0 &&
        usesGallery && (
          <p className="text-sm text-muted">
            {searching
              ? `Nothing of yours or in the Gallery matches “${text.trim()}”.`
              : source === 'my-keys'
                ? 'No Gallery pane uses a key you have yet. Add a key, or look through the whole Gallery.'
                : 'Nothing here yet.'}
          </p>
        )}
      {mine.length > 0 && (
        <ul aria-label="Panes" className={GRID}>
          {mine.map((pane) => {
            const on = chosen?.kind === 'mine' && chosen.id === pane.id;
            return (
              <li key={pane.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setChosen(
                      on
                        ? undefined
                        : {
                            kind: 'mine',
                            id: pane.id,
                            name: pane.name,
                            version: pane.latestVersionNumber ?? 0,
                            savedAt: pane.updatedAt,
                            slug: pane.gallerySlug,
                          },
                    );
                  }}
                  className={CARD}
                >
                  <span className={CARD_PICTURE}>
                    <Picture name={pane.name} slug={pane.gallerySlug} />
                  </span>
                  <span className={cx(CARD_NAME, 'h-6 px-1 leading-6')}>{pane.name}</span>
                  <span className="px-1 text-xs text-muted">
                    Yours · version {pane.latestVersionNumber} · saved {formatDate(pane.updatedAt)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {fromGallery.length > 0 && (
        <ul aria-label="Gallery panes" className={GRID}>
          {fromGallery.slice(0, page.count).map((entry) => {
            const on = chosen?.kind === 'gallery' && chosen.entry.slug === entry.slug;
            return (
              <li key={entry.slug}>
                <button
                  type="button"
                  aria-label={entry.name}
                  aria-pressed={on}
                  onClick={() => {
                    setChosen(on ? undefined : { kind: 'gallery', entry });
                  }}
                  className={CARD}
                >
                  <span className={CARD_PICTURE}>
                    <Picture name={entry.name} slug={entry.slug} />
                  </span>
                  <span className="flex h-6 items-center gap-2 px-1">
                    <span className={CARD_NAME}>{entry.name}</span>
                    {entry.plan === 'max' && (
                      <span className="rounded-pill bg-text px-2.5 py-1 text-xs font-bold whitespace-nowrap text-on-dark">
                        Max
                      </span>
                    )}
                  </span>
                  {/* The line on what it does, where a card is wide enough to hold it. */}
                  <span className="hidden h-9 px-1 text-[13px] leading-[18px] text-muted @md:line-clamp-2">
                    {entry.summary}
                  </span>
                  <span className="flex min-w-0 px-1">
                    <NeedPill entry={entry} secrets={secrets} services={services} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore total={fromGallery.length} count={page.count} onMore={page.more} />
    </div>
  );

  let setup: ReactNode = null;
  if (chosen?.kind === 'mine')
    setup = (
      <>
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xl font-extrabold tracking-[-0.02em]">{chosen.name}</h3>
          <p className="text-[13px] text-muted">
            Yours · version {chosen.version} · saved {formatDate(chosen.savedAt)}
          </p>
        </div>
        <p className="text-sm text-muted">
          It lands in the first free spot. Its settings and keys are in its options, once it is on
          the canvas.
        </p>
        {error !== undefined && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <span className="flex-1" />
        <Button
          variant="primary"
          loading={adding}
          className="w-full shrink-0"
          onClick={() => {
            onAdd(chosen.id);
          }}
        >
          Add to canvas
        </Button>
      </>
    );
  else if (chosen?.kind === 'gallery') {
    const { entry } = chosen;
    const hosts = entry.manifest.network;
    setup = (
      <>
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xl font-extrabold tracking-[-0.02em]">{entry.name}</h3>
          <p className="text-sm text-muted">{entry.summary}</p>
          <p className="text-[13px] text-muted">
            {entry.refresh === null
              ? 'Doesn’t use the internet'
              : `Updates ${entry.refresh.charAt(0).toLowerCase()}${entry.refresh.slice(1)} · calls ${hostList(hosts)}`}
          </p>
        </div>
        {entry.available ? (
          <UseGalleryPaneForm
            key={entry.slug}
            entry={entry}
            canvasId={canvasId}
            before={beforeGalleryUse}
            submitLabel="Add to canvas"
            plain
            wide
            pinned
            // A key the user already has for the service is chosen to start with.
            initialSlots={Object.fromEntries(
              Object.entries(entry.manifest.secrets).flatMap(([slot, def]) => {
                const key = keyFor(def, secrets);
                return key === undefined ? [] : [[slot, key.id]];
              }),
            )}
            onUsed={() => {
              setChosen(undefined);
              onGalleryUsed();
            }}
          />
        ) : (
          <p className="rounded-control bg-surface-muted p-3 text-sm">
            This is an extended pane, on the Max plan.
          </p>
        )}
        <Link
          href={`/gallery/${entry.slug}`}
          className="self-start text-[13px] font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text"
        >
          {entry.available ? 'How it works' : 'See it in the Gallery'}
        </Link>
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setText('');
          setPicked(undefined);
          setChosen(undefined);
        }
        onOpenChange(next);
      }}
      title="Add pane"
      layout="browser"
      titleBeside={
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted">
            <Icon name="search" />
          </span>
          <input
            type="search"
            aria-label="Search your panes and the Gallery"
            placeholder="Search your panes and the Gallery"
            value={text}
            className="h-12 w-full rounded-pill bg-surface-muted pr-4 pl-11 text-sm outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-text"
            onChange={(e) => {
              setText(e.target.value);
            }}
          />
        </div>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav
          aria-label="Where to look"
          className={cx(
            'flex shrink-0 gap-1.5 overflow-x-auto bg-bg px-4 py-3 lg:w-[236px] lg:flex-col lg:gap-0.5 lg:overflow-x-visible lg:overflow-y-auto lg:border-r lg:border-border lg:bg-surface lg:px-3 lg:py-4',
            chosen !== undefined && 'max-lg:hidden',
          )}
        >
          <span className={HEAD}>Yours</span>
          <SourceButton
            on={!searching && source === 'mine'}
            count={counts.mine}
            onClick={() => {
              pick('mine');
            }}
          >
            My panes
          </SourceButton>
          <Link href="/panes" className={cx(SOURCE, SOURCE_OFF, 'lg:justify-start')}>
            <Icon name="plus" size={16} />
            Write a new pane
          </Link>
          <span className={cx(HEAD, 'pt-4')}>Gallery</span>
          {(
            [
              ['all', 'Everything'],
              ['no-key', 'Works without a key'],
              ['my-keys', 'Uses a key I have'],
            ] as const
          ).map(([value, label]) => (
            <SourceButton
              key={value}
              on={!searching && source === value}
              count={counts[value]}
              onClick={() => {
                pick(value);
              }}
            >
              {label}
            </SourceButton>
          ))}
          {topics.length > 0 && <span className={cx(HEAD, 'pt-4')}>Topics</span>}
          {topics.map(({ tag, name, count }) => (
            <SourceButton
              key={tag}
              on={!searching && source === `tag:${tag}`}
              count={count}
              onClick={() => {
                pick(`tag:${tag}`);
              }}
            >
              {name}
            </SourceButton>
          ))}
          {!moreTopics && allTopics.length > FIRST_TOPICS && (
            <button
              type="button"
              className={cx(SOURCE, SOURCE_OFF, 'text-muted')}
              onClick={() => {
                setMoreTopics(true);
              }}
            >
              More topics…
            </button>
          )}
        </nav>
        {list}
        {chosen !== undefined && (
          <section
            aria-label="Chosen pane"
            className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:w-[380px] lg:flex-none lg:border-l lg:border-border lg:p-6"
          >
            <Button
              size="sm"
              className="shrink-0 self-start lg:hidden"
              onClick={() => {
                setChosen(undefined);
              }}
            >
              Back to the list
            </Button>
            <span className="flex h-44 shrink-0 items-center justify-center overflow-hidden rounded-control bg-surface-muted p-3">
              <Picture
                name={chosen.kind === 'mine' ? chosen.name : chosen.entry.name}
                slug={chosen.kind === 'mine' ? chosen.slug : chosen.entry.slug}
              />
            </span>
            {setup}
          </section>
        )}
      </div>
    </Dialog>
  );
}
