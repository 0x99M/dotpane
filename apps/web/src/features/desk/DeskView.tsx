'use client';
// The operator desk (FR-24, SEC-36; UI-BASIC §3.9): the public canvas's and the Marketplace's
// review in one page. The server gives this page to operators only; the api then answers its
// calls only while the desk is open, which takes a one-time code from the operator's
// authenticator app and lasts thirty minutes. A pane under review is someone else's code: it
// runs in the sandbox every pane runs in, with no network, and its text is shown as text, with
// hidden characters written out.
import {
  DESK,
  type DeskMarketQueue,
  type DeskMarketVersion,
  type DeskWallPane,
  type DeskWallQueue,
  type DeskWallVersion,
  showHidden,
  WALL_SIZES,
} from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { type ReactNode, type SubmitEvent, useMemo, useState } from 'react';

import NotFound from '../../app/not-found.tsx';
import { LogoMark } from '../../components/shell/LogoMark.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { createWallHostApi } from '../wall/wall-host.ts';
import { WallPane } from '../wall/WallPane.tsx';
import {
  type Check,
  diffCount,
  lineDiff,
  manifestFacts,
  marketChecks,
  wallChecks,
} from './review.ts';

const KEY = {
  state: ['desk'],
  wall: ['desk', 'wall'],
  wallPane: (id: string) => ['desk', 'wall', id],
  market: ['desk', 'market'],
  marketVersion: (id: string, n: number) => ['desk', 'market', id, n],
  reports: ['desk', 'reports'],
  log: ['desk', 'log'],
} as const;

type Tab = 'wall' | 'market' | 'reports' | 'log';
const TABS: readonly (readonly [Tab, string])[] = [
  ['wall', 'Public canvas'],
  ['market', 'Marketplace'],
  ['reports', 'Reports'],
  ['log', 'Log'],
];

/** `2026-12-02T07:41:00.000Z` → `2 Dec, 07:41 UTC`: one clock for every operator. */
const when = (iso: string) =>
  `${new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;

export function DeskView() {
  const state = useQuery({
    queryKey: KEY.state,
    queryFn: () => api.call(endpoints.deskState),
    retry: false,
    // An unlock ends by itself after its time: asked again each minute, so the page then shows
    // the code card instead of a desk that can read nothing.
    refetchInterval: 60_000,
  });
  // Not an operator any more (the list changed, the session ended): the page that isn't there.
  if (state.isError) return <NotFound />;
  if (state.data === undefined)
    return (
      <div className="p-6" role="progressbar" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-64" />
      </div>
    );
  return state.data.unlocked ? <Desk until={state.data.until} /> : <Unlock />;
}

function Unlock() {
  const client = useQueryClient();
  const [code, setCode] = useState('');
  const unlock = useMutation({
    mutationFn: () => api.call(endpoints.deskUnlock, { body: { code } }),
    onSuccess: (data) => {
      client.setQueryData(KEY.state, data);
    },
    onError: () => {
      setCode('');
    },
  });
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (/^[0-9]{6}$/.test(code)) unlock.mutate();
  };
  return (
    <main className="dp-dots flex min-h-dvh items-center justify-center bg-bg p-4">
      <form
        onSubmit={submit}
        className="flex w-full max-w-md flex-col gap-4 rounded-dialog bg-surface p-8 shadow-overlay"
      >
        <span className="grid h-11 w-11 place-items-center rounded-control bg-text text-on-dark">
          <LogoMark size={20} />
        </span>
        <h1 className="text-2xl font-extrabold tracking-[-0.035em]">Operator desk</h1>
        <Input
          label="Code from your authenticator app"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/[^0-9]/g, ''));
          }}
          {...(unlock.isError ? { error: errorMessage(unlock.error) } : {})}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={!/^[0-9]{6}$/.test(code)}
          loading={unlock.isPending}
        >
          Unlock for {DESK.unlockMinutes} minutes
        </Button>
        <p className="text-xs text-muted">
          A code works once. After {DESK.codeTries} tries the desk refuses codes for{' '}
          {DESK.lockMinutes} minutes. Every unlock is written to the log and emailed to you.
        </p>
      </form>
    </main>
  );
}

function Desk({ until }: { until: string | null }) {
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>('wall');
  /** A pane opened from a report, which may not be in the queue. */
  const [wallId, setWallId] = useState<string>();
  const wall = useQuery({ queryKey: KEY.wall, queryFn: () => api.call(endpoints.deskWallQueue) });
  const market = useQuery({
    queryKey: KEY.market,
    queryFn: () => api.call(endpoints.deskMarketQueue),
  });
  const lock = useMutation({
    mutationFn: () => api.call(endpoints.deskLock),
    onSuccess: (data) => {
      // The state first, so the page goes back to the code card; then everything the desk had
      // read is dropped. (The state's own query stays: the page is watching that one.)
      client.setQueryData(KEY.state, data);
      client.removeQueries({
        predicate: (query) => query.queryKey[0] === 'desk' && query.queryKey.length > 1,
      });
    },
  });
  const counts: Partial<Record<Tab, number | undefined>> = {
    wall: wall.data?.panes.length,
    market: market.data?.listings.length,
  };
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-text px-5 py-3 text-on-dark">
        <h1 className="flex items-center gap-2.5 text-base font-extrabold tracking-[-0.02em]">
          <LogoMark size={20} />
          Operator desk
        </h1>
        <div role="group" aria-label="What to review" className="flex flex-wrap gap-1">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => {
                setTab(id);
              }}
              className={cx(
                'flex min-h-9 items-center gap-2 rounded-pill px-3.5 text-[13.5px] font-bold',
                tab === id ? 'bg-surface text-text' : 'text-on-dark-muted hover:text-on-dark',
              )}
            >
              {label}
              {(counts[id] ?? 0) > 0 && (
                <span className="grid h-5 min-w-5 place-items-center rounded-pill bg-accent px-1.5 text-[11.5px] font-extrabold text-on-accent">
                  {counts[id]}
                </span>
              )}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {until !== null && (
          <span className="text-[13px] text-on-dark-muted">Open until {when(until)}</span>
        )}
        <Button
          size="sm"
          loading={lock.isPending}
          onClick={() => {
            lock.mutate();
          }}
        >
          Lock now
        </Button>
      </header>
      <main className="flex min-h-0 flex-1 flex-col p-4 md:p-5">
        {tab === 'wall' && (
          <WallReview
            queue={wall}
            chosen={wallId}
            onChoose={setWallId}
            onDecided={() => {
              setWallId(undefined);
              void client.invalidateQueries({ queryKey: KEY.wall });
              void client.invalidateQueries({ queryKey: KEY.log });
            }}
          />
        )}
        {tab === 'market' && (
          <MarketReview
            queue={market}
            onDecided={() => {
              void client.invalidateQueries({ queryKey: KEY.market });
              void client.invalidateQueries({ queryKey: KEY.log });
            }}
          />
        )}
        {tab === 'reports' && (
          <Reports
            onOpenPane={(id) => {
              setWallId(id);
              setTab('wall');
            }}
          />
        )}
        {tab === 'log' && <Log />}
      </main>
    </div>
  );
}

// --- shared pieces -------------------------------------------------------------------------------

const COLUMN = 'rounded-card bg-surface shadow-card';

function Layout({ list, children }: { list: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <nav aria-label="Waiting, oldest first" className={cx(COLUMN, 'self-start p-3')}>
        <h2 className="px-2 pt-1 pb-2 text-[13px] font-extrabold text-muted">
          Waiting, oldest first
        </h2>
        {list}
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function QueueItem({
  on,
  title,
  tag,
  lines,
  onClick,
}: {
  on: boolean;
  title: string;
  tag: string;
  lines: readonly string[];
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        'flex w-full flex-col gap-0.5 rounded-row px-3 py-2.5 text-left',
        on ? 'bg-accent-tint ring-2 ring-text ring-inset' : 'hover:bg-surface-muted',
      )}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-[14.5px] font-extrabold">{showHidden(title)}</span>
        <span className="shrink-0 rounded-pill bg-surface-muted px-2 py-0.5 text-[11.5px] font-extrabold text-muted">
          {tag}
        </span>
      </span>
      {lines.map((line) => (
        <span key={line} className="truncate text-[12.5px] text-muted">
          {line}
        </span>
      ))}
    </button>
  );
}

function Checks({ checks }: { checks: readonly Check[] }) {
  return (
    <ul
      aria-label="Checked for you"
      className="flex flex-col gap-1.5 rounded-row bg-surface-muted px-3.5 py-3 text-[13px]"
    >
      {checks.map((check) => (
        <li key={check.text} className="flex items-start gap-2 font-semibold">
          <span
            aria-hidden="true"
            className={cx(
              'mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-pill text-[10px] font-extrabold',
              check.ok ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning',
            )}
          >
            {check.ok ? '✓' : '!'}
          </span>
          <span>
            <span className="sr-only">{check.ok ? 'Fine: ' : 'Look at this: '}</span>
            {check.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Facts({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="flex flex-col text-[13px]">
      {rows.map(([name, value]) => (
        <div key={name} className="flex justify-between gap-3 border-t border-border py-2">
          <dt className="shrink-0 text-muted">{name}</dt>
          <dd className="min-w-0 text-right font-bold break-words">{showHidden(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Files side by side as tabs; with an earlier version, only what changed is marked. */
function Code({
  files,
  before,
}: {
  files: readonly (readonly [string, string])[];
  before?: Readonly<Record<string, string>> | undefined;
}) {
  const [open, setOpen] = useState(files[0]?.[0] ?? '');
  const text = files.find(([name]) => name === open)?.[1] ?? '';
  const earlier = before?.[open];
  const diff = useMemo(
    () => (earlier === undefined ? undefined : lineDiff(earlier, text)),
    [earlier, text],
  );
  const changed = diff === undefined ? undefined : diffCount(diff);
  return (
    <section aria-label="Its code" className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 px-4 pt-3">
        {files.map(([name]) => (
          <button
            key={name}
            type="button"
            aria-pressed={open === name}
            onClick={() => {
              setOpen(name);
            }}
            className={cx(
              'min-h-9 rounded-t-row px-3 font-mono text-[12.5px]',
              open === name ? 'bg-text text-on-dark' : 'text-muted hover:text-text',
            )}
          >
            {name}
          </button>
        ))}
        <span className="ml-auto text-[12.5px] font-semibold text-muted">
          {before === undefined
            ? 'First version: nothing to compare with'
            : changed === undefined
              ? 'Too long to compare: shown whole'
              : `Since the version that is live: +${String(changed.added)} −${String(changed.removed)} lines`}
        </span>
      </div>
      <pre className="mx-4 mb-4 max-h-[420px] overflow-auto rounded-row rounded-tl-none bg-text p-4 font-mono text-[12.5px] leading-relaxed text-on-dark">
        {diff === undefined
          ? showHidden(text)
          : diff.map((line, n) => (
              <span
                // The lines of one comparison never move: their place names them.
                key={n}
                className={cx(
                  'block',
                  line.kind === 'added' && 'bg-accent/20',
                  line.kind === 'removed' && 'bg-danger-on-dark/15 text-danger-on-dark',
                )}
              >
                {line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}
                {showHidden(line.text)}
              </span>
            ))}
      </pre>
    </section>
  );
}

/** The pane running, in the sandbox, at a wall cell's size, able to call nothing. */
function Running({
  id,
  name,
  w,
  h,
  code,
  say,
}: {
  id: string;
  name: string;
  w: number;
  h: number;
  code: { html: string; css: string; js: string };
  say: string;
}) {
  const hostApi = useMemo(() => createWallHostApi(), []);
  return (
    <div className="dp-dots relative grid place-items-center overflow-auto rounded-t-card bg-stage p-6">
      <WallPane
        pane={{ id, name, w, h }}
        hostApi={hostApi}
        scale={1}
        interactive
        eager
        code={code}
      />
      <p className="mt-4 rounded-pill bg-surface px-3 py-1 text-[12.5px] font-semibold text-muted">
        {say}
      </p>
    </div>
  );
}

// --- the public canvas ---------------------------------------------------------------------------

function WallReview({
  queue,
  chosen,
  onChoose,
  onDecided,
}: {
  queue: UseQueryResult<DeskWallQueue>;
  chosen: string | undefined;
  onChoose: (id: string | undefined) => void;
  onDecided: () => void;
}) {
  const id = chosen ?? queue.data?.panes[0]?.id;
  const pane = useQuery({
    queryKey: KEY.wallPane(id ?? ''),
    queryFn: () => api.call(endpoints.deskWallPane, { params: { id: id ?? '' } }),
    enabled: id !== undefined,
  });
  return (
    <Layout
      list={
        <>
          {queue.isPending && <Skeleton className="h-24" />}
          {queue.isError && <ErrorState message={errorMessage(queue.error)} />}
          {queue.data?.panes.length === 0 && (
            <p className="px-2 pb-2 text-sm text-muted">Nothing is waiting.</p>
          )}
          {queue.data?.panes.map((p) => (
            <QueueItem
              key={p.id}
              on={p.id === id}
              title={p.name}
              tag={p.publicNow === 'no' ? 'First time' : 'New version'}
              lines={[`${p.sizePlan} · ${p.account} · sent ${when(p.sentAt)}`]}
              onClick={() => {
                onChoose(p.id);
              }}
            />
          ))}
          <WallRedraw />
        </>
      }
    >
      {id === undefined ? (
        <p className={cx(COLUMN, 'p-6 text-sm text-muted')}>
          Nothing is waiting for the public canvas.
        </p>
      ) : pane.isError ? (
        <ErrorState message={errorMessage(pane.error)} />
      ) : pane.data === undefined ? (
        <Skeleton className="h-96" />
      ) : (
        <WallPaneReview key={pane.data.id} pane={pane.data} onDecided={onDecided} />
      )}
    </Layout>
  );
}

/**
 * FR-24.2: read the panes' sizes again. Every public pane is on the wall at once (OQ-160); each
 * pane's size is read from its owner's plan on the day's first visit, and here again on demand.
 */
function WallRedraw() {
  const toast = useToast();
  const redraw = useMutation({
    mutationFn: () => api.call(endpoints.deskWallRedraw),
    onSuccess: (result) => {
      toast(
        result.done
          ? { title: 'Sizes will be read again', description: 'On the next visit.' }
          : { title: 'No sizes were read yet today', description: 'The first visit reads them.' },
      );
    },
    onError: (error) => {
      toast({ title: 'Not done', description: errorMessage(error), tone: 'danger' });
    },
  });
  return (
    <section
      aria-labelledby="desk-today"
      className="mt-3 border-t border-border px-2 pt-3 pb-1 text-[13px]"
    >
      <h2 id="desk-today" className="font-extrabold text-muted">
        Today’s wall
      </h2>
      <p className="mt-1 text-muted">
        Every approved pane is on it at once. Each pane’s size is read from its owner’s plan on the
        day’s first visit; read them again after a plan changes.
      </p>
      <Button
        size="sm"
        className="mt-2"
        loading={redraw.isPending}
        onClick={() => {
          redraw.mutate();
        }}
      >
        Read the sizes again
      </Button>
    </section>
  );
}

function WallPaneReview({ pane, onDecided }: { pane: DeskWallPane; onDecided: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const version: DeskWallVersion | null = pane.pending ?? pane.live;
  const size = WALL_SIZES[pane.sizePlan];
  const decide = useMutation({
    mutationFn: (what: 'approve' | 'reject' | 'remove') =>
      what === 'approve'
        ? api.call(endpoints.deskWallApprove, { params: { id: pane.id } })
        : api.call(what === 'reject' ? endpoints.deskWallReject : endpoints.deskWallRemove, {
            params: { id: pane.id },
            body: { note },
          }),
    onSuccess: (result, what) => {
      const did = { approve: 'Approved', reject: 'Sent back', remove: 'Taken down' }[what];
      if (result.done)
        toast({
          title: did,
          description: result.emailed
            ? 'The owner was emailed.'
            : 'The owner could not be emailed: they see it on their page.',
        });
      else toast({ title: 'Nothing to decide: someone was faster', tone: 'danger' });
      onDecided();
    },
    onError: (error) => {
      toast({ title: 'Not done', description: errorMessage(error), tone: 'danger' });
    },
  });
  if (version === null) return null;
  const noted = note.trim() !== '';
  const before =
    pane.pending !== null && pane.live !== null
      ? { 'index.html': pane.live.html, 'style.css': pane.live.css, 'component.js': pane.live.js }
      : undefined;
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className={cx(COLUMN, 'min-w-0 overflow-hidden')}>
        <Running
          id={pane.id}
          name={version.name}
          w={size.w}
          h={size.h}
          code={version}
          say="Running in the sandbox with no network: a public pane can call nothing."
        />
        <Code
          files={[
            ['index.html', version.html],
            ['style.css', version.css],
            ['component.js', version.js],
          ]}
          before={before}
        />
      </div>
      <aside className={cx(COLUMN, 'flex flex-col gap-3 self-start p-5')}>
        <h2 className="text-xl font-extrabold tracking-[-0.03em]">{showHidden(version.name)}</h2>
        <p className="-mt-2 text-[13px] text-muted">
          by {showHidden(version.by)}
          {version.tagline === '' ? '' : ` · ${showHidden(version.tagline)}`}
        </p>
        <Facts
          rows={[
            // Shown as text, never as a link: where it leads has not been looked at.
            ['Link', version.link],
            ['Categories', version.categories.join(', ')],
            ['Size', `${String(size.w)} × ${String(size.h)} cells (${pane.sizePlan})`],
            ['Account', pane.account],
            ['Sent', when(pane.sentAt)],
            [
              'Public now',
              { no: 'No', yes: 'Yes: an earlier version', taken_down: 'Taken down' }[
                pane.publicNow
              ],
            ],
          ]}
        />
        <Checks checks={wallChecks(version)} />
        <Textarea
          label="Note to the owner"
          hint="Needed to send it back or take it down. Sent by email with your decision."
          maxLength={DESK.maxNoteLength}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
        {pane.pending !== null && (
          <>
            <Button
              variant="primary"
              loading={decide.isPending}
              onClick={() => {
                decide.mutate('approve');
              }}
            >
              Approve
            </Button>
            <Button
              disabled={!noted || decide.isPending}
              onClick={() => {
                decide.mutate('reject');
              }}
            >
              Send back
            </Button>
          </>
        )}
        {pane.publicNow === 'yes' && (
          <Button
            variant="ghost"
            className="text-danger"
            disabled={!noted || decide.isPending}
            onClick={() => {
              decide.mutate('remove');
            }}
          >
            Take the public version down
          </Button>
        )}
      </aside>
    </div>
  );
}

// --- the Marketplace -----------------------------------------------------------------------------

function MarketReview({
  queue,
  onDecided,
}: {
  queue: UseQueryResult<DeskMarketQueue>;
  onDecided: () => void;
}) {
  const [chosen, setChosen] = useState<string>();
  const row = queue.data?.listings.find((l) => l.id === chosen) ?? queue.data?.listings[0];
  const version = useQuery({
    queryKey: KEY.marketVersion(row?.id ?? '', row?.latestVersion ?? 0),
    queryFn: () =>
      api.call(endpoints.deskMarketVersion, {
        params: { id: row?.id ?? '', number: row?.latestVersion ?? 0 },
      }),
    enabled: row !== undefined,
  });
  return (
    <Layout
      list={
        <>
          {queue.isPending && <Skeleton className="h-24" />}
          {queue.isError && <ErrorState message={errorMessage(queue.error)} />}
          {queue.data?.listings.length === 0 && (
            <p className="px-2 pb-2 text-sm text-muted">Nothing is waiting.</p>
          )}
          {queue.data?.listings.map((l) => (
            <QueueItem
              key={l.id}
              on={l.id === row?.id}
              title={l.name}
              tag={l.approvedVersion === null ? 'First time' : `Version ${String(l.latestVersion)}`}
              lines={[
                `${l.seller} · sent ${when(l.sentAt)}`,
                l.hosts.length === 0 ? 'Calls nothing' : `Calls ${l.hosts.join(', ')}`,
              ]}
              onClick={() => {
                setChosen(l.id);
              }}
            />
          ))}
        </>
      }
    >
      {row === undefined ? (
        <p className={cx(COLUMN, 'p-6 text-sm text-muted')}>
          Nothing is waiting for the Marketplace.
        </p>
      ) : version.isError ? (
        <ErrorState message={errorMessage(version.error)} />
      ) : version.data === undefined ? (
        <Skeleton className="h-96" />
      ) : (
        <ListingReview
          key={`${version.data.id}:${String(version.data.version.number)}`}
          listing={version.data}
          onDecided={() => {
            setChosen(undefined);
            onDecided();
          }}
        />
      )}
    </Layout>
  );
}

/** A manifest's default size, held to what the desk's stage shows: a wall's largest pane. */
function stageSize(manifest: unknown): { w: number; h: number } {
  const size = (manifest as { size?: { default?: unknown } } | null)?.size?.default;
  const pair: unknown[] = Array.isArray(size) ? (size as unknown[]) : [];
  const cells = (n: unknown, most: number) =>
    typeof n === 'number' && Number.isInteger(n) ? Math.min(Math.max(n, 2), most) : 2;
  return { w: cells(pair[0], 6), h: cells(pair[1], 4) };
}

function ListingReview({
  listing,
  onDecided,
}: {
  listing: DeskMarketVersion;
  onDecided: () => void;
}) {
  const toast = useToast();
  const [sure, setSure] = useState<'remove' | 'block'>();
  const facts = manifestFacts(listing.version.manifest);
  const size = stageSize(listing.version.manifest);
  const newest = listing.version.number === listing.latestVersion;
  const decide = useMutation({
    mutationFn: (what: 'approve' | 'remove' | 'block') =>
      what === 'approve'
        ? api.call(endpoints.deskMarketApprove, {
            params: { id: listing.id },
            body: { version: listing.version.number },
          })
        : api.call(what === 'remove' ? endpoints.deskMarketRemove : endpoints.deskMarketBlock, {
            params: { id: listing.id },
          }),
    onSuccess: (result, what) => {
      const did = {
        approve: `Version ${String(listing.version.number)} is on the Marketplace`,
        remove: 'The listing is removed; its buyers’ copies are stopped until each keeps it',
        block: 'The seller can’t sell; their listings are removed',
      }[what];
      if (result.done) toast({ title: did });
      else
        toast({
          title: 'Nothing changed: it is not the newest version, or it is gone',
          tone: 'danger',
        });
      onDecided();
    },
    onError: (error) => {
      toast({ title: 'Not done', description: errorMessage(error), tone: 'danger' });
    },
  });
  const text = (v: DeskMarketVersion['version']) => ({
    'index.html': v.html,
    'style.css': v.css,
    'component.js': v.js,
    'manifest.json': JSON.stringify(v.manifest, null, 2),
  });
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className={cx(COLUMN, 'min-w-0 overflow-hidden')}>
        <Running
          id={listing.id}
          name={listing.name}
          w={size.w}
          h={size.h}
          code={listing.version}
          say="Running in the sandbox with no key and no network: every call it makes is refused."
        />
        {listing.pictures.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
            <span className="text-[12.5px] font-bold text-muted">Its pictures</span>
            {listing.pictures.map((p) => (
              // The seller's own picture: a still the api checked when it was uploaded (SEC-33).
              // eslint-disable-next-line @next/next/no-img-element -- bytes from the api, not a file
              <img
                key={p.kind}
                src={`data:${p.mime};base64,${p.data}`}
                alt={`The ${p.kind} picture`}
                width={p.width}
                height={p.height}
                className="h-16 w-auto rounded-row ring-1 ring-border"
              />
            ))}
          </div>
        )}
        <Code
          files={Object.entries(text(listing.version))}
          before={listing.approved === null ? undefined : text(listing.approved)}
        />
      </div>
      <aside className={cx(COLUMN, 'flex flex-col gap-3 self-start p-5')}>
        <h2 className="text-xl font-extrabold tracking-[-0.03em]">{showHidden(listing.name)}</h2>
        <p className="-mt-2 text-[13px] text-muted">
          {listing.seller} · version {listing.version.number}
          {listing.approved === null
            ? ' (the first)'
            : ` (version ${String(listing.approved.number)} is live)`}
        </p>
        <Facts
          rows={[
            ['Hosts', facts.hosts.length === 0 ? 'None' : facts.hosts.join(', ')],
            ['Keys it asks for', facts.slots.length === 0 ? 'None' : facts.slots.join(', ')],
            ['Listing', listing.status],
          ]}
        />
        <Checks checks={marketChecks(listing)} />
        <Button
          variant="primary"
          disabled={!newest}
          loading={decide.isPending}
          onClick={() => {
            decide.mutate('approve');
          }}
        >
          Approve version {listing.version.number}
        </Button>
        {!newest && (
          <p className="text-xs text-muted">A newer version came since: read that one instead.</p>
        )}
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {sure === undefined ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="ghost"
                className="text-danger"
                onClick={() => {
                  setSure('remove');
                }}
              >
                Remove the listing…
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-danger"
                onClick={() => {
                  setSure('block');
                }}
              >
                Block this seller…
              </Button>
            </div>
          ) : (
            <>
              <p className="text-[13px]">
                {sure === 'remove'
                  ? 'Remove this listing from the Marketplace? Its keys stop working and its buyers’ copies are stopped until each buyer keeps theirs.'
                  : 'Stop this seller selling? Every listing of theirs is removed and its copies are stopped.'}
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  loading={decide.isPending}
                  onClick={() => {
                    decide.mutate(sure);
                  }}
                >
                  {sure === 'remove' ? 'Remove the listing' : 'Block the seller'}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setSure(undefined);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

// --- reports and the log -------------------------------------------------------------------------

function Reports({ onOpenPane }: { onOpenPane: (id: string) => void }) {
  const reports = useQuery({
    queryKey: KEY.reports,
    queryFn: () => api.call(endpoints.deskReports),
  });
  if (reports.isError) return <ErrorState message={errorMessage(reports.error)} />;
  if (reports.data === undefined) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={cx(COLUMN, 'p-5')}>
        <h2 className="text-[15px] font-extrabold">Public canvas</h2>
        {reports.data.wall.length === 0 && <p className="mt-2 text-sm text-muted">No reports.</p>}
        <ul className="mt-2 flex flex-col">
          {reports.data.wall.map((r) => (
            <li
              key={`${r.at}${r.paneId}${r.reason}`}
              className="flex items-start justify-between gap-3 border-t border-border py-2.5 text-[13px]"
            >
              <span className="min-w-0">
                <span className="block font-bold">{showHidden(r.name)}</span>
                <span className="block text-muted">{showHidden(r.reason)}</span>
                <span className="block text-xs text-muted">{when(r.at)}</span>
              </span>
              <Button
                size="sm"
                aria-label={`Look at ${r.name}`}
                onClick={() => {
                  onOpenPane(r.paneId);
                }}
              >
                Look
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <section className={cx(COLUMN, 'p-5')}>
        <h2 className="text-[15px] font-extrabold">Marketplace</h2>
        {reports.data.market.length === 0 && <p className="mt-2 text-sm text-muted">No reports.</p>}
        <ul className="mt-2 flex flex-col">
          {reports.data.market.map((r) => (
            <li
              key={`${r.at}${r.listingId}${r.reason}`}
              className="border-t border-border py-2.5 text-[13px]"
            >
              <span className="block font-bold">
                {showHidden(r.name)} <span className="font-semibold text-muted">· {r.status}</span>
              </span>
              <span className="block text-muted">{showHidden(r.reason)}</span>
              <span className="block font-mono text-xs text-muted">
                {when(r.at)} · {r.listingId}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Log() {
  const log = useQuery({ queryKey: KEY.log, queryFn: () => api.call(endpoints.deskLog) });
  if (log.isError) return <ErrorState message={errorMessage(log.error)} />;
  if (log.data === undefined) return <Skeleton className="h-64" />;
  return (
    <section className={cx(COLUMN, 'overflow-x-auto p-5')}>
      <h2 className="text-[15px] font-extrabold">What operators did, newest first</h2>
      <table className="mt-3 w-full text-left text-[13px]">
        <thead className="text-xs text-muted">
          <tr>
            <th className="py-1.5 pr-4 font-bold">When</th>
            <th className="py-1.5 pr-4 font-bold">What</th>
            <th className="py-1.5 pr-4 font-bold">From</th>
            <th className="py-1.5 pr-4 font-bold">On</th>
            <th className="py-1.5 font-bold">Note</th>
          </tr>
        </thead>
        <tbody>
          {log.data.entries.map((e, n) => (
            // The log is read once and never reordered: a row's place names it.
            <tr key={n} className="border-t border-border">
              <td className="py-2 pr-4 whitespace-nowrap">{when(e.at)}</td>
              <td className="py-2 pr-4 font-bold">{e.action}</td>
              <td className="py-2 pr-4">{e.by === '' ? '—' : e.by}</td>
              <td className="py-2 pr-4 font-mono text-xs">{e.target ?? '—'}</td>
              <td className="py-2">{e.note === null ? '—' : showHidden(e.note)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
