'use client';
// A read-only link (FR-17): the canvas as anyone with the link sees it, signed in or not. Panes
// run and refresh as on the owner's screen, through the link's own transport (share-host-api.ts):
// their calls only repeat the owner's, and their storage stays in this tab. Nothing can be edited;
// a Marketplace pane shows a card instead (FR-17.4); blurring follows the owner's choice (FR-17.5).
import { CanvasBus, type HostApi } from '@dotpane/frame-host';
import type {
  CanvasView,
  FrameSize,
  InstanceFrameRuntime,
  JsonValue,
  Rect,
  SharedCanvas,
} from '@dotpane/shared';
import { DEFAULT_CANVAS_VIEW, effectiveProps, readingOrder } from '@dotpane/shared';
import { BOARD } from '@dotpane/shared/constants';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { NARROW_QUERY, useElementWidth, useMediaQuery } from '../../lib/dom-hooks.ts';
import { cellsToPx, dotBackground, frameSize, gridDims, type GridDims } from '../canvas/grid.ts';
import { useExtended } from '../canvas/extended.tsx';
import { type PaneExtended, useAutoReload } from '../canvas/PaneCard.tsx';
import { PaneFrame } from '../panes/PaneFrame.tsx';
import { TvBoard } from '../tv/TvBoard.tsx';
import { TvShell, useRetryWhile } from '../tv/TvShell.tsx';
import { createShareHostApi } from './share-host-api.ts';
import { InTheWay, SharedNotice } from '../sharing/SharedNotice.tsx';
import { rememberReturn } from '../auth/return-to.ts';

/** Viewers' panes refresh at most once a minute: their answers are cached that long anyway. */
export const SHARE_MIN_REFRESH_SECONDS = 60;

interface SharedInstance extends Rect {
  id: string;
  paneName: string;
  versionNumber: number | null;
  shown: boolean;
}

/** TV mode on a link (FR-18.1): a stopped pane is reloaded after this long. */
export const TV_AUTO_RELOAD_MS = 60_000;

/**
 * Where a read-only canvas's panes come from and call through: a link's token (FR-17), or a share
 * with people (FR-20), on the owner's keys or the viewer's own.
 */
export interface ShareSource {
  /** Query key for this share's runtimes. */
  key: readonly unknown[];
  /** The runtime, with what the api says its frame may load pictures from (SEC-32). */
  runtime: (instanceId: string) => Promise<InstanceFrameRuntime>;
  /** FR-23.6: how the owner set extended views to open on the canvas. */
  view: () => Promise<CanvasView>;
  hostApi: HostApi;
  minRefreshSeconds: number;
  /** What a Marketplace pane's card says instead of running it. */
  hiddenNote: string;
}

function useLinkSource(token: string): ShareSource {
  return useMemo(
    () => ({
      key: ['shares', token],
      runtime: (id: string) => api.call(endpoints.sharedRuntime, { params: { token, id } }),
      view: () => api.call(endpoints.sharedView, { params: { token } }),
      hostApi: createShareHostApi(api, token),
      minRefreshSeconds: SHARE_MIN_REFRESH_SECONDS,
      hiddenNote: 'This pane isn’t shown on shared links.',
    }),
    [token],
  );
}

export function SharedCanvasView({ token, tv = false }: { token: string; tv?: boolean }) {
  const source = useLinkSource(token);
  const canvas = useQuery({
    queryKey: ['shares', token],
    queryFn: () => api.call(endpoints.sharedCanvas, { params: { token } }),
    retry: (count, error) => !(isApiError(error) && error.status < 500) && count < 2,
  });
  // A link that doesn't open signed out may be one on viewers' own keys (FR-20.4).
  const notFound = canvas.isError && isApiError(canvas.error) && canvas.error.status === 404;
  const keys = useQuery({
    queryKey: ['shares', token, 'keys'],
    queryFn: () => api.call(endpoints.sharedLinkKeys, { params: { token } }),
    enabled: notFound,
    retry: false,
  });
  // LR-79: on a TV the error is drawn inside the TV shell, whose timers keep running, and the
  // canvas is asked for again by itself (an api restart, a link turned back on).
  const retry = useCallback(() => {
    void canvas.refetch();
  }, [canvas]);
  useRetryWhile(tv && canvas.isError, retry);

  if (canvas.isPending)
    return (
      <Frame name="">
        <div className="p-6">
          <Skeleton className="h-64" />
        </div>
      </Frame>
    );
  if (notFound && keys.data?.keys === 'viewer') return <JoinLink token={token} />;
  if (notFound && keys.isPending)
    return (
      <Frame name="">
        <div className="p-6">
          <Skeleton className="h-64" />
        </div>
      </Frame>
    );
  if (canvas.isError && tv && !(notFound && keys.data?.keys === 'viewer'))
    return (
      <TvShell name="" exitHref={`/v/${token}`}>
        <div className="p-6">
          <ErrorState
            title={notFound ? 'This link doesn’t work.' : 'This canvas couldn’t be loaded.'}
            message={
              notFound
                ? 'It may have been replaced or turned off. Trying again by itself.'
                : `${errorMessage(canvas.error)} Trying again by itself.`
            }
            onRetry={retry}
          />
        </div>
      </TvShell>
    );
  if (canvas.isError)
    return (
      <Frame name="">
        <div className="p-6">
          {notFound ? (
            // One answer for every bad link: turned off, replaced, mistyped or cut short.
            <InTheWay
              mark="×"
              title="This link doesn’t work"
              text="It may have been replaced or turned off by the person who shared it. Ask them for a new one."
              action={{ label: 'Go to dotpane.com', href: 'https://dotpane.com' }}
            />
          ) : (
            <ErrorState
              title="This canvas couldn’t be loaded."
              message={errorMessage(canvas.error)}
              onRetry={() => void canvas.refetch()}
            />
          )}
        </div>
      </Frame>
    );

  if (tv) return <SharedTv source={source} data={canvas.data} exitHref={`/v/${token}`} />;
  return (
    <Frame name={canvas.data.name} tvHref={`/v/${token}?tv=1`}>
      <SharedBoard source={source} data={canvas.data} />
    </Frame>
  );
}

/**
 * A link on viewers' own keys (FR-20.4): signed in, joining it adds it to Shared with you and opens
 * it there; signed out, it asks to sign in first and comes back here.
 */
function JoinLink({ token }: { token: string }) {
  // LR-73: a 401 here means "sign in first", not an ended session: it is caught, so the app's
  // general signed-out handling doesn't leave for /sign-in without this link.
  const join = useQuery({
    queryKey: ['shares', token, 'join'],
    queryFn: async () => {
      try {
        return await api.call(endpoints.joinLink, { params: { token } });
      } catch (e) {
        if (isApiError(e, 'UNAUTHENTICATED')) return null;
        throw e;
      }
    },
    retry: false,
    staleTime: Infinity,
  });
  const id = join.data?.id;
  useEffect(() => {
    if (id !== undefined) window.location.replace(`/s/${id}`);
  }, [id]);
  const signedOut = join.data === null;
  useEffect(() => {
    // Remembered now too, so `/` comes back here after any way of signing in.
    if (signedOut) rememberReturn(`/v/${token}`);
  }, [signedOut, token]);
  return (
    <Frame name="">
      <div className="flex justify-center p-6">
        {join.isPending || id !== undefined ? (
          <Skeleton className="h-64 w-full" />
        ) : signedOut ? (
          <InTheWay
            mark="→"
            title="Sign in to see this canvas"
            text="It uses each viewer’s own keys, so Dotpane needs to know whose to use. Any plan works, including Free."
            action={{
              label: 'Sign in',
              href: `/sign-in?next=${encodeURIComponent(`/v/${token}`)}`,
              primary: true,
            }}
          />
        ) : (
          <ErrorState title="This link couldn’t be opened." message={errorMessage(join.error)} />
        )}
      </div>
    </Frame>
  );
}

/** A shared canvas in TV mode (FR-18): the canvas fitted to the screen, nothing else. */
export function SharedTv({
  source,
  data,
  exitHref,
}: {
  source: ShareSource;
  data: SharedCanvas;
  exitHref: string;
}) {
  const bus = useMemo(() => new CanvasBus(), []);
  return (
    <TvShell name={data.name} exitHref={exitHref}>
      <TvBoard
        kind={data.kind}
        columns={data.columns}
        cellHeight={data.cellHeight}
        instances={data.instances}
        renderCard={(instance, size) => (
          <SharedPaneCard
            source={source}
            instance={instance}
            size={size}
            blur={data.blur}
            bus={bus}
            autoReloadAfterMs={TV_AUTO_RELOAD_MS}
          />
        )}
      />
    </TvShell>
  );
}

/** The panes, laid out as on the owner's screen. Mounted once the canvas is loaded, so its width is measured. */
export function SharedBoard({ source, data }: { source: ShareSource; data: SharedCanvas }) {
  const bus = useMemo(() => new CanvasBus(), []);
  const board = useRef<HTMLDivElement>(null);
  const width = useElementWidth(board);
  const narrow = useMediaQuery(NARROW_QUERY);
  const isBoard = data.kind === 'board';
  const instances: SharedInstance[] = data.instances;
  // FR-23.6: extended views open as the canvas's owner set them. If the setting can't be read,
  // as on a canvas nobody has set. A board has none (FR-23.5).
  const view = useQuery({ queryKey: [...source.key, 'view'], queryFn: source.view });
  const extendedView = (view.data ?? DEFAULT_CANVAS_VIEW).extended;
  const card = (instance: SharedInstance, dims: GridDims, stacked = false) => (
    <SharedPaneCard
      key={instance.id}
      source={source}
      instance={instance}
      size={frameSize(instance, dims)}
      blur={data.blur}
      bus={bus}
      extended={
        isBoard
          ? undefined
          : {
              opens: extendedView.opens,
              off: extendedView.off.includes(instance.id),
              cell: { width: dims.cellWidth, height: dims.cellHeight },
              stacked,
            }
      }
    />
  );

  // A dashboard fills the width with its columns; a board keeps its fixed cells and scrolls.
  const minX = isBoard ? Math.min(0, ...instances.map((i) => i.x)) : 0;
  const minY = isBoard ? Math.min(0, ...instances.map((i) => i.y)) : 0;
  const dims = isBoard
    ? { columns: 0, width: 0, cellWidth: BOARD.cellWidth, cellHeight: data.cellHeight }
    : gridDims(Math.max(width, 1), data.columns, data.cellHeight);
  const extentX = Math.max(1, ...instances.map((i) => i.x - minX + i.w));
  const extentY = Math.max(1, ...instances.map((i) => i.y - minY + i.h));

  return (
    <div
      ref={board}
      data-extended-bounds=""
      className="relative min-h-80 min-w-0 flex-1 overflow-auto"
    >
      {instances.length === 0 ? (
        <p className="p-6 text-sm text-muted">This canvas is empty.</p>
      ) : narrow ? (
        <ol aria-label="Panes" className="flex flex-col gap-0 p-1">
          {readingOrder(instances).map((instance) => (
            <li key={instance.id} style={{ height: instance.h * data.cellHeight }}>
              {card(instance, gridDims(Math.max(width - 8, 1), instance.w, data.cellHeight), true)}
            </li>
          ))}
        </ol>
      ) : width > 0 || isBoard ? (
        <div
          className="relative"
          data-testid="shared-grid"
          style={{
            ...dotBackground(dims, false),
            width: isBoard ? extentX * dims.cellWidth : '100%',
            height: extentY * dims.cellHeight,
          }}
        >
          {instances.map((instance) => {
            const box = cellsToPx(
              { ...instance, x: instance.x - minX, y: instance.y - minY },
              dims,
            );
            return (
              <div key={instance.id} className="absolute" style={box}>
                {card(instance, dims)}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** The page around the canvas: what it is, that it is read-only, and where it was made. */
function Frame({
  name,
  tvHref,
  children,
}: {
  name: string;
  tvHref?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-4 pt-3 md:px-5">
        <h1 className="min-w-0 flex-1 truncate text-lg font-extrabold md:text-xl">{name}</h1>
        <span className="rounded-pill bg-surface px-2.5 py-0.5 text-xs font-bold text-muted shadow-card">
          Read-only
        </span>
        {tvHref !== undefined && (
          <a href={tvHref} className={buttonClasses('secondary', 'sm')}>
            TV mode
          </a>
        )}
        <a href="https://dotpane.com" rel="noopener" className={buttonClasses('primary', 'sm')}>
          Make your own
        </a>
      </header>
      {/* The safety line stands above the panes, not under them (OQ-116, screen 20). */}
      <SharedNotice className="px-4 pt-1.5 pb-1 md:px-5" />
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
    </div>
  );
}

function SharedPaneCard({
  source,
  instance,
  size,
  blur,
  bus,
  autoReloadAfterMs,
  extended,
}: {
  source: ShareSource;
  instance: SharedInstance;
  size: FrameSize;
  blur: boolean;
  bus: CanvasBus;
  autoReloadAfterMs?: number;
  /** FR-23.6: left out in TV mode and on a board, where there are no extended views. */
  extended?: PaneExtended | undefined;
}) {
  const runtime = useQuery({
    queryKey: [...source.key, 'runtime', instance.id, instance.versionNumber],
    queryFn: () => source.runtime(instance.id),
    enabled: instance.shown && instance.versionNumber !== null,
    staleTime: Infinity,
  });
  const [stopped, setStopped] = useState<string | undefined>();
  const [reloads, setReloads] = useState(0);
  useAutoReload(stopped, autoReloadAfterMs, () => {
    setStopped(undefined);
    setReloads((n) => n + 1);
  });
  const data = runtime.data;
  const code = useMemo(
    () => (data === undefined ? undefined : { html: data.html, css: data.css, js: data.js }),
    [data],
  );
  const props = useMemo(
    () =>
      data === undefined
        ? {}
        : (effectiveProps(data.manifest, data.props) as Record<string, JsonValue>),
    [data],
  );

  let note: string | undefined;
  if (!instance.shown) note = source.hiddenNote;
  else if (instance.versionNumber === null) note = 'This pane has no saved version yet.';
  else if (runtime.isError) note = 'This pane couldn’t be loaded.';
  else if (stopped !== undefined) note = 'This pane stopped.';

  const extendedCells = data?.manifest.size.extended;
  const ext = useExtended(
    instance.paneName,
    extended !== undefined &&
      extended.opens !== 'off' &&
      !extended.off &&
      extendedCells !== undefined &&
      note === undefined
      ? {
          cells: extendedCells,
          cell: extended.cell,
          opens: extended.opens,
          stacked: extended.stacked,
        }
      : undefined,
  );

  return (
    <div {...ext.slot} className="relative h-full p-1.5" data-instance={instance.id}>
      <article
        aria-label={instance.paneName}
        {...ext.card}
        className={cx(
          'group/pane overflow-hidden rounded-pane bg-surface',
          ext.className,
          !ext.raised && 'shadow-card',
        )}
      >
        {/* No name bar (OQ-116, screen 4): the pane fills its card; a note names the pane. */}
        <div className="relative h-full">
          {note === undefined && code !== undefined && data !== undefined && (
            <PaneFrame
              key={reloads}
              title={instance.paneName}
              context={{ type: 'instance', instanceId: instance.id }}
              code={code}
              props={props}
              size={ext.size ?? size}
              bus={bus}
              minRefreshSeconds={source.minRefreshSeconds}
              network={data.manifest.network}
              pictures={data.pictures}
              console="canvas"
              interactive
              hostApi={source.hostApi}
              blurPrivate={blur}
              onError={(error) => {
                setStopped(error.message);
              }}
              onStopped={setStopped}
            />
          )}
          {note !== undefined && (
            <div className="absolute inset-0 flex overflow-auto text-center text-sm">
              <div className="m-auto flex max-w-full flex-col items-center gap-1 p-3">
                <p className="max-w-full truncate text-[13px] font-bold">{instance.paneName}</p>
                <p className="text-muted">{note}</p>
              </div>
            </div>
          )}
        </div>
        {ext.controls}
      </article>
    </div>
  );
}
