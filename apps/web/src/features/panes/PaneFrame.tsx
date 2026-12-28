'use client';
// A running pane: a FrameHost mounted once (per key) into a div, for a canvas instance or the
// editor preview. Props and size changes go to the live frame; they never remount it (FR-05.3).
// FrameHost itself pauses the pane while it is off screen or the tab is hidden. A pane's
// dash.openLink opens the app's own "Open this link?" dialog here (FR-06.5, SEC-24).
import {
  type CanvasBus,
  type FetchEntry,
  type FrameContext,
  FrameHost,
  frameUrlFor,
  type HostApi,
  type LogEntry,
} from '@dotpane/frame-host';
import type { FrameSize, JsonValue, Pictures } from '@dotpane/shared';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useRuntime } from '../../components/RuntimeContext.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api } from '../../lib/api/index.ts';
import { watchDark } from '../../lib/theme.ts';
import { createHostApi } from '../canvas/host-api.ts';
import { dashTheme } from '../canvas/theme.ts';

const hostApi = createHostApi(api);

export interface PaneCode {
  html: string;
  css: string;
  js: string;
}

export interface PaneFrameProps {
  title: string;
  context: FrameContext;
  code: PaneCode;
  props: Record<string, JsonValue>;
  size: FrameSize;
  minRefreshSeconds: number;
  /** The manifest's `network`: the hosts the frame may call directly (SEC-27). */
  network: readonly string[];
  /**
   * What the api said the frame may load pictures from (SEC-32): `declared` keeps them to
   * `network`, for a pane someone else wrote.
   */
  pictures: Pictures;
  /** Canvas panes share their canvas's bus; the editor preview has none. */
  bus?: CanvasBus | undefined;
  /** 'editor' delivers logs to `onLog`; 'canvas' drops them (FrameHost). */
  console: 'editor' | 'canvas';
  /** Off in Edit mode, so clicks reach the card. */
  interactive: boolean;
  onError?: (error: { message: string; stack?: string }) => void;
  onStopped?: (message: string) => void;
  onLog?: (entry: LogEntry) => void;
  onFetch?: (entry: FetchEntry) => void;
  /** The running frame, and null when it goes: the Share dialog asks it for a picture (FR-16.2). */
  onHost?: (host: FrameHost | null) => void;
  /** A read-only link's transport (FR-17): its proxy route and in-memory storage. */
  hostApi?: HostApi | undefined;
  /** A read-only link with blurring on (FR-17.5). */
  blurPrivate?: boolean | undefined;
  /** On a board (OQ-96): zoom gestures over the pane zoom the board. */
  zoomGestures?: boolean | undefined;
  /**
   * `never`: the pane's dash.openLink is refused without asking (the public canvas, SEC-35: a
   * pane there leaves Dotpane only by the link its page shows). Otherwise the user is asked.
   */
  links?: 'ask' | 'never' | undefined;
  /**
   * `site`: the frame may run with the public site above the app (OQ-147), for the wall window
   * only. usercontent answers it only for a frame with no hosts and declared pictures.
   */
  above?: 'site' | undefined;
}

interface LinkRequest {
  url: string;
  host: string;
  decide: (opened: boolean) => void;
}

/**
 * SEC-24: the pane only asks; the user sees where the link goes and opens it here, with a real
 * link in the app's own page (so no pop-up blocker is involved, and the new tab gets no opener).
 */
/** LR-58: how long Open waits after the dialog shows. */
export const OPEN_LINK_DELAY_MS = 700;

export function OpenLinkDialog({
  pane,
  request,
  onDone,
}: {
  pane: string;
  request: LinkRequest | null;
  onDone: (opened: boolean) => void;
}) {
  // LR-58: Open works only a moment after the dialog shows, so a dialog that appears under the
  // second click of a double-click isn't answered by it.
  const [readyFor, setReadyFor] = useState<LinkRequest | null>(null);
  useEffect(() => {
    if (request === null) return undefined;
    const timer = setTimeout(() => {
      setReadyFor(request);
    }, OPEN_LINK_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [request]);
  const ready = request !== null && readyFor === request;
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(next) => {
        if (!next) onDone(false);
      }}
      title="Open this link?"
      ruled
      description={`The pane “${pane}” wants to open a page on ${request?.host ?? ''}, in a new tab.`}
    >
      <div className="flex flex-col gap-4">
        <p className="rounded-row bg-surface-muted px-3 py-2 font-mono text-xs break-all">
          {request?.url}
        </p>
        <DialogBar>
          <span className="flex-1" />
          <Button
            onClick={() => {
              onDone(false);
            }}
          >
            Cancel
          </Button>
          <a
            href={request?.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!ready}
            className={cx(buttonClasses('primary'), !ready && 'pointer-events-none opacity-60')}
            onClick={(event) => {
              if (!ready) {
                event.preventDefault();
                return;
              }
              // After the browser has followed the link: closing the dialog removes this
              // element, and a link that is no longer in the page is not followed.
              setTimeout(() => {
                onDone(true);
              }, 0);
            }}
          >
            Open {request?.host}
          </a>
        </DialogBar>
      </div>
    </Dialog>
  );
}

export function PaneFrame(props: PaneFrameProps) {
  const { title, context, code, size, minRefreshSeconds, bus, interactive } = props;
  const { runtimeUrl: baseUrl } = useRuntime();
  // A change of hosts, or of what pictures may load, loads a new frame (its CSP is fixed when
  // it loads).
  const networkKey = [...props.network].sort().join(',');
  const { pictures } = props;
  const above = props.above ?? 'app';
  const runtimeUrl = useMemo(
    () => frameUrlFor(baseUrl, networkKey === '' ? [] : networkKey.split(','), pictures, above),
    [baseUrl, networkKey, pictures, above],
  );
  const container = useRef<HTMLDivElement>(null);
  const host = useRef<FrameHost | null>(null);
  // What the mount effect reads without depending on it: these never remount the frame.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const contextKey = context.type === 'instance' ? context.instanceId : context.paneId;
  const [link, setLink] = useState<LinkRequest | null>(null);
  // LR-88: the pane's saved data didn't load, or a change wasn't saved. Shown on the pane, since
  // its log isn't shown on a canvas.
  const [storageNote, setStorageNote] = useState<StorageNote | null>(null);

  useEffect(() => {
    const element = container.current;
    if (element === null) return undefined;
    const current = latest.current;
    const frame = new FrameHost();
    frame.mount(element, {
      runtimeUrl,
      title,
      context: current.context,
      code,
      props: current.props,
      theme: dashTheme(getComputedStyle(document.documentElement)),
      size: current.size,
      limits: { minRefreshSeconds },
      api: current.hostApi ?? hostApi,
      ...(bus === undefined ? {} : { bus }),
      console: current.console,
      ...(current.blurPrivate === true ? { blurPrivate: true } : {}),
      ...(current.zoomGestures === true ? { zoomGestures: true } : {}),
    });
    // OQ-152: the app's colours go to the pane as --dash-* when it starts, and again whenever
    // the page turns dark or light, so a running pane follows the switch.
    const unwatch = watchDark(() => {
      frame.setTheme(dashTheme(getComputedStyle(document.documentElement)));
    });
    const off = [
      unwatch,
      frame.on('error', (error) => {
        latest.current.onError?.(error);
      }),
      frame.on('stopped', ({ reason }) => {
        latest.current.onStopped?.(
          reason === 'refused'
            ? 'the pane kept sending messages the app refused'
            : 'the pane navigated away',
        );
      }),
      frame.on('log', (entry) => {
        latest.current.onLog?.(entry);
      }),
      frame.on('fetch', (entry) => {
        latest.current.onFetch?.(entry);
      }),
      frame.on('link', (request) => {
        if (latest.current.links === 'never') request.decide(false);
        else setLink(request);
      }),
      frame.on('storage', (problem) => {
        // A failed load outranks a later failed save: it says why saves are refused.
        setStorageNote((shown) =>
          shown?.problem === 'not_loaded' ? shown : { ...problem, text: storageText(problem) },
        );
      }),
    ];
    // Test-only (TEST-PLAN §6.7): E2E builds expose every frame's events to Playwright. The flag is
    // inlined as '0' or '1' at build time, so production builds drop this block entirely
    // (TC-HDR-007 checks the bundles).
    if (process.env.NEXT_PUBLIC_DP_TEST === '1') {
      const w = window as unknown as { __dpTestEvents?: unknown[] };
      const events = (w.__dpTestEvents ??= []);
      const record = (type: string, detail?: unknown) => {
        events.push({ at: Date.now(), context: contextKey, title, type, detail });
      };
      const iframe = frame.iframe;
      record('mount', {
        src: iframe?.src,
        sandbox: iframe?.getAttribute('sandbox'),
      });
      off.push(
        frame.on('ready', () => {
          record('ready');
        }),
        frame.on('log', (entry) => {
          record('log', entry);
        }),
        frame.on('error', (error) => {
          record('error', error);
        }),
        frame.on('fetch', (entry) => {
          record('fetch', entry);
        }),
        frame.on('stopped', (detail) => {
          record('stopped', detail);
        }),
        frame.on('rejected', (detail) => {
          record('rejected', detail);
        }),
        frame.on('link', (request) => {
          record('link', { url: request.url, host: request.host });
        }),
      );
    }
    host.current = frame;
    latest.current.onHost?.(frame);
    return () => {
      latest.current.onHost?.(null);
      for (const f of off) f();
      frame.destroy();
      host.current = null;
      setLink(null);
      setStorageNote(null);
    };
  }, [runtimeUrl, title, contextKey, code, bus, minRefreshSeconds]);

  useEffect(() => {
    host.current?.setProps(props.props);
  }, [props.props]);

  useEffect(() => {
    host.current?.resize(size);
  }, [size]);

  return (
    <>
      <div className="relative h-full w-full">
        <div
          ref={container}
          data-testid="pane-frame"
          className={cx(
            'h-full w-full [&_iframe]:block [&_iframe]:h-full [&_iframe]:w-full [&_iframe]:border-0',
            !interactive && '[&_iframe]:pointer-events-none',
          )}
        />
        {storageNote !== null && (
          <div
            role="status"
            data-testid="pane-storage-note"
            className="absolute inset-x-1 bottom-1 flex items-start gap-2 rounded-control bg-danger-soft px-2 py-1 text-xs text-danger shadow-card"
          >
            <span className="min-w-0 flex-1">{storageNote.text}</span>
            <button
              type="button"
              className="shrink-0 underline"
              onClick={() => {
                setStorageNote(null);
              }}
            >
              Dismiss
            </button>
          </div>
        )}
      </div>
      <OpenLinkDialog
        pane={title}
        request={link}
        onDone={(opened) => {
          link?.decide(opened);
          setLink(null);
        }}
      />
    </>
  );
}

interface StorageNote {
  problem: 'not_loaded' | 'not_saved';
  text: string;
}

/** LR-88: what the pane's storage problem means for the user, in a sentence or two. */
export function storageText(problem: {
  problem: 'not_loaded' | 'not_saved';
  code: string;
}): string {
  if (problem.problem === 'not_loaded')
    return "This pane's saved data didn't load, so nothing is saved over it. Reload the pane to try again.";
  switch (problem.code) {
    case 'STORAGE_NOT_LOADED':
      return "A change wasn't saved: this pane's saved data didn't load. Reload the pane to try again.";
    case 'LIMIT_REACHED':
      return "A change wasn't saved: this pane's storage is full.";
    case 'VALIDATION_FAILED':
      return "A change wasn't saved: the value is too large or not allowed.";
    default:
      return "A change wasn't saved. Try again in a moment.";
  }
}
