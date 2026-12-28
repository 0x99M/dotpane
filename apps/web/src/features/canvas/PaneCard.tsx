'use client';
// One placed pane (OQ-116, screen 4; UI-BASIC §3.2). While viewing, a pane is only what its code
// draws: there is no name bar. While editing it shows an outline, moves by dragging, and opens
// its options on a click. Loading, errors and missing keys are still Dotpane's to draw, on a
// white card under the pane's name. The frame (PaneFrame) is mounted once per (instance,
// version, reload).
import type { CanvasBus, FrameHost } from '@dotpane/frame-host';
import type { ExtendedOpens, FrameSize, InstanceSummarySchema, JsonValue } from '@dotpane/shared';
import { effectiveProps } from '@dotpane/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type * as z from 'zod';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Icon } from '../../components/ui/Icon.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { PaneFrame } from '../panes/PaneFrame.tsx';
import { useExtended } from './extended.tsx';
import { paneState } from './pane-state.ts';

export type Instance = z.infer<typeof InstanceSummarySchema>;

export const runtimeKey = (instanceId: string, versionNumber: number | null) =>
  ['runtime', instanceId, versionNumber] as const;

/** The code, manifest and props a placed pane runs (cached per instance and version). */
export function useInstanceRuntime(instance: Pick<Instance, 'id' | 'versionNumber'>) {
  return useQuery({
    queryKey: runtimeKey(instance.id, instance.versionNumber),
    queryFn: () => api.call(endpoints.instanceRuntime, { params: { id: instance.id } }),
    enabled: instance.versionNumber !== null,
    staleTime: Infinity,
  });
}

export interface PaneCardProps {
  instance: Instance;
  size: FrameSize;
  bus: CanvasBus;
  minRefreshSeconds: number;
  editing: boolean;
  /** Open this pane's options: a click on it while editing, or a state card's button. */
  onSelect: () => void;
  /**
   * False on a board, where a click chooses a pane (FR-03.12): its options then open on a
   * double click, on Enter, or from the chosen pane's toolbar.
   */
  clickOpens?: boolean;
  /**
   * On a dashboard (OQ-132): a click, or focus from the keyboard, chooses the pane, and its tools
   * come to it; its options then open on a double click, on Enter, or from those tools.
   */
  onChoose?: () => void;
  /** Chosen: a solid outline, and nothing dimmed. */
  chosen?: boolean;
  /** View mode: share a picture of this pane (FR-16.1). */
  onShare?: () => void;
  /** The pane's running frame, for its picture (FR-16.2). */
  onHost?: (host: FrameHost | null) => void;
  /** TV mode (FR-18.3): a pane that stops is reloaded on its own after this long. */
  autoReloadAfterMs?: number;
  /** On a board (OQ-96): a pinch or Ctrl + scroll over the pane zooms the board. */
  zoomGestures?: boolean;
  /**
   * LR-56 (OQ-114): the canvas was opened without running its panes. The pane's code isn't started
   * until the user starts it, so a pane that freezes the page can still be removed.
   */
  paused?: boolean;
  /** LR-59: a newer version waits for this placement with keys; opens what it adds. */
  onNewVersion?: () => void;
  /**
   * FR-23: where the pane stands, so it can open its extended view if its manifest names one.
   * Left out where there are none: on a board, and in TV mode.
   */
  extended?: PaneExtended | undefined;
}

/** What the canvas says about extended views, for one pane (FR-23.2, FR-23.3). */
export interface PaneExtended {
  /** The canvas's setting. */
  opens: ExtendedOpens;
  /** This placement's own switch is off. */
  off: boolean;
  /** One cell where the pane stands, in px. */
  cell: { width: number; height: number };
  /** In the list under 768px: the pane only grows taller. */
  stacked?: boolean | undefined;
}

/** How far the pointer may travel between press and release and still count as a click. */
const CLICK_SLOP = 4;

export function PaneCard({
  instance,
  size,
  bus,
  minRefreshSeconds,
  editing,
  onSelect,
  clickOpens = true,
  onChoose,
  chosen = false,
  onShare,
  onHost,
  autoReloadAfterMs,
  zoomGestures,
  paused = false,
  onNewVersion,
  extended,
}: PaneCardProps) {
  const runtime = useInstanceRuntime(instance);
  const [started, setStarted] = useState(false);
  const held = paused && !started;
  const [stopped, setStopped] = useState<string | undefined>();
  const [reloads, setReloads] = useState(0);
  useAutoReload(stopped, autoReloadAfterMs, () => {
    setStopped(undefined);
    setReloads((n) => n + 1);
  });
  const manifest = runtime.data?.manifest;
  // Where the press began, to tell a click on the pane from the end of a drag.
  const pressed = useRef<{ x: number; y: number } | null>(null);

  const state = paneState({
    versionNumber: instance.versionNumber,
    manifest,
    loadError: runtime.isError ? errorMessage(runtime.error) : undefined,
    bindings: instance.bindings,
    stopped,
  });

  const data = runtime.data;
  const code = useMemo(
    () => (data === undefined ? undefined : { html: data.html, css: data.css, js: data.js }),
    [data],
  );
  const props = useMemo(
    () =>
      manifest === undefined
        ? {}
        : (effectiveProps(manifest, instance.props) as Record<string, JsonValue>),
    [manifest, instance.props],
  );

  const runs = state.kind === 'running' || state.kind === 'stopped';
  const frameCode = runs && !held ? code : undefined;
  // OQ-116: a pane that says nothing about its look sits on a white, rounded card; one whose
  // manifest says `"card": false` gets nothing behind it, and draws all of itself.
  const card = manifest?.card !== false;

  // FR-23: only a pane that is running as itself, with nothing of Dotpane's drawn over it.
  const extendedCells = manifest?.size.extended;
  const ext = useExtended(
    instance.paneName,
    extended !== undefined &&
      extended.opens !== 'off' &&
      !extended.off &&
      extendedCells !== undefined &&
      !editing &&
      !held &&
      state.kind === 'running' &&
      onNewVersion === undefined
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
          'group/pane',
          ext.className,
          card && 'overflow-hidden rounded-pane bg-surface',
          card && !ext.raised && 'shadow-card',
          // Editing shows only an outline: no name, no bar (the name is in the pane's options).
          editing &&
            'outline-2 outline-offset-[3px] focus-within:outline-text focus-within:outline-solid hover:outline-text hover:outline-solid',
          editing &&
            (chosen ? 'outline-text outline-solid' : 'outline-border-strong outline-dashed'),
          editing && card && 'rounded-pane',
        )}
      >
        <div className={cx('relative h-full', editing && !chosen && 'opacity-70')}>
          {frameCode !== undefined && data !== undefined && (
            <PaneFrame
              key={reloads}
              title={instance.paneName}
              context={{ type: 'instance', instanceId: instance.id }}
              code={frameCode}
              props={props}
              size={ext.size ?? size}
              bus={bus}
              minRefreshSeconds={minRefreshSeconds}
              network={data.manifest.network}
              pictures={data.pictures}
              console="canvas"
              interactive={!editing}
              onError={(error) => {
                setStopped(error.message);
              }}
              onStopped={setStopped}
              {...(onHost === undefined ? {} : { onHost })}
              zoomGestures={zoomGestures}
            />
          )}
          {isApiError(runtime.error, 'PANE_HELD') ? (
            <HeldOverlay
              name={instance.paneName}
              paneId={instance.paneId}
              onKept={() => {
                void runtime.refetch();
              }}
              onSettings={onSelect}
            />
          ) : held && runs ? (
            <StateCard name={instance.paneName}>
              <p className="text-muted">Not started</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  size="sm"
                  aria-label={`Start ${instance.paneName}`}
                  onClick={() => {
                    setStarted(true);
                  }}
                >
                  Start
                </Button>
                <Button
                  size="sm"
                  aria-label={`Options for ${instance.paneName}`}
                  onClick={onSelect}
                >
                  Options
                </Button>
              </div>
            </StateCard>
          ) : (
            <PaneOverlay
              state={state}
              name={instance.paneName}
              paneId={instance.paneId}
              onSettings={onSelect}
              onReload={() => {
                setStopped(undefined);
                setReloads((n) => n + 1);
              }}
              onRetry={() => {
                void runtime.refetch();
              }}
            />
          )}
        </div>
        {editing && (
          // The whole pane is the handle: drag to move it, click (or Enter) for its options.
          <button
            type="button"
            aria-label={`Options for ${instance.paneName}`}
            aria-pressed={onChoose === undefined ? undefined : chosen}
            title={`Drag to move · ${clickOpens ? 'click' : 'double-click'} for options`}
            className={cx(
              'dp-drag-handle absolute inset-0 z-10 cursor-move',
              card && 'rounded-pane',
            )}
            onPointerDown={(e) => {
              pressed.current = { x: e.clientX, y: e.clientY };
            }}
            onFocus={onChoose}
            onClick={(e) => {
              const from = pressed.current;
              pressed.current = null;
              // A keyboard "click" has no press before it and always opens the options.
              if (e.detail === 0) {
                onSelect();
                return;
              }
              // The end of a drag is not a click.
              if (from !== null && Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP)
                return;
              if (clickOpens) onSelect();
              // Not every browser moves focus to a button on a click (Safari doesn't).
              else onChoose?.();
            }}
            onDoubleClick={clickOpens ? undefined : onSelect}
          />
        )}
        {onNewVersion !== undefined && (
          <button
            type="button"
            className="absolute top-2.5 right-2.5 z-20 h-7 rounded-pill bg-accent px-3 text-xs font-bold text-on-accent hover:bg-accent-hover"
            title="A newer version waits: see what it adds"
            onClick={onNewVersion}
          >
            New version
          </button>
        )}
        {!editing &&
          onShare !== undefined &&
          onNewVersion === undefined &&
          !ext.active &&
          state.kind === 'running' && (
            <button
              type="button"
              aria-label={`Share ${instance.paneName}`}
              title="Share a picture of this pane"
              className="absolute top-2.5 right-2.5 z-10 grid h-8 w-8 place-items-center rounded-pill border border-border bg-surface text-text opacity-0 shadow-card group-hover/pane:opacity-100 focus-visible:opacity-100"
              onClick={onShare}
            >
              <Icon name="share" size={14} />
            </button>
          )}
        {ext.controls}
      </article>
    </div>
  );
}

/** Loading aside, what Dotpane says in a pane's place: on a white card, under the pane's name. */
function StateCard({
  name,
  alert = false,
  children,
}: {
  name: string;
  alert?: boolean;
  children: ReactNode;
}) {
  return (
    // A small pane can be shorter than the card's text: it then scrolls from the top, name first,
    // rather than cutting the name off (centring alone would clip both ends).
    <div
      role={alert ? 'alert' : undefined}
      className="absolute inset-0 flex overflow-auto rounded-pane bg-surface text-center text-sm shadow-card"
    >
      <div className="m-auto flex max-w-full flex-col items-center gap-2 p-3">
        <p className="max-w-full truncate text-[13px] font-bold">{name}</p>
        {children}
      </div>
    </div>
  );
}

function PaneOverlay({
  state,
  name,
  paneId,
  onSettings,
  onReload,
  onRetry,
}: {
  state: ReturnType<typeof paneState>;
  name: string;
  paneId: string;
  onSettings: () => void;
  onReload: () => void;
  onRetry: () => void;
}) {
  switch (state.kind) {
    case 'running':
      return null;
    case 'loading':
      return (
        <div
          className="absolute inset-0 overflow-hidden rounded-pane bg-surface p-3 shadow-card"
          role="progressbar"
          aria-busy="true"
          aria-label="Loading pane"
        >
          <Skeleton className="h-full" />
        </div>
      );
    case 'no-version':
      return (
        <StateCard name={name}>
          <p className="text-muted">Save a version of this pane in the editor first.</p>
          <Link href={`/panes/${paneId}`} className={buttonClasses('secondary', 'sm')}>
            Open editor
          </Link>
        </StateCard>
      );
    case 'load-error':
      return (
        <StateCard name={name} alert>
          <p className="text-muted">This pane couldn&apos;t load: {state.message}</p>
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        </StateCard>
      );
    case 'needs-binding':
      return (
        <StateCard name={name}>
          <p className="text-muted">
            This pane needs {state.slots.length === 1 ? 'a key' : 'keys'} before it can run:{' '}
            <span className="font-mono text-xs">{state.slots.join(', ')}</span>
          </p>
          <Button size="sm" variant="primary" onClick={onSettings}>
            Choose {state.slots.length === 1 ? 'a key' : 'keys'}
          </Button>
        </StateCard>
      );
    case 'stopped':
      return (
        <StateCard name={name} alert>
          <p className="text-muted">This pane stopped: {state.message}</p>
          <Button size="sm" onClick={onReload}>
            Reload
          </Button>
        </StateCard>
      );
  }
}

/**
 * LR-51: Dotpane removed this copy's listing. The pane stays stopped until the buyer keeps it;
 * its options are where they can remove it from the canvas instead.
 */
function HeldOverlay({
  name,
  paneId,
  onKept,
  onSettings,
}: {
  name: string;
  paneId: string;
  onKept: () => void;
  onSettings: () => void;
}) {
  const keep = useMutation({
    mutationFn: () => api.call(endpoints.keepPane, { params: { id: paneId } }),
    onSuccess: onKept,
  });
  return (
    <StateCard name={name} alert>
      <p className="text-muted">
        Dotpane removed this pane from the Marketplace, so it is stopped. Keep it only if you trust
        its code.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          size="sm"
          loading={keep.isPending}
          onClick={() => {
            keep.mutate();
          }}
        >
          Keep it
        </Button>
        <Button size="sm" onClick={onSettings}>
          Options
        </Button>
      </div>
      {keep.isError && <p className="text-danger">{errorMessage(keep.error)}</p>}
    </StateCard>
  );
}

/** TV mode (FR-18.3): once `stopped`, calls `reload` after `afterMs`, unless it recovers first. */
export function useAutoReload(
  stopped: string | undefined,
  afterMs: number | undefined,
  reload: () => void,
): void {
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  useEffect(() => {
    if (stopped === undefined || afterMs === undefined) return undefined;
    const timer = setTimeout(() => {
      latest.current();
    }, afterMs);
    return () => {
      clearTimeout(timer);
    };
  }, [stopped, afterMs]);
}
