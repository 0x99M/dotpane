'use client';
// TV mode's page (FR-18): the canvas alone on the screen. It keeps the screen awake where the
// browser allows (Screen Wake Lock), offers full screen, hides its controls and the pointer after
// a few seconds without movement, and reloads itself every few hours, and when the network comes
// back, so a screen left on for days recovers on its own (FR-18.2). Since OQ-116 (screen 8) the
// controls are a small dark pill at the bottom centre, where they cover no pane's corner; a
// "Night" background suits a dark room; and a note in the corner says when the network is down.
import Link from 'next/link';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { cx } from '../../components/ui/cx.ts';

export const TV_IDLE_MS = 3000;
export const TV_RELOAD_MS = 6 * 60 * 60 * 1000;
/** LR-79: how often a TV that can't reach the app, or shows an error, tries again. */
export const TV_RETRY_MS = 60_000;

/** Whether the app answers now (its api's liveness check), before a planned reload. */
export async function appAnswers(): Promise<boolean> {
  try {
    const res = await fetch('/api/healthz', { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

/** LR-79: while `failed`, calls `retry` every TV_RETRY_MS, so an error screen ends by itself. */
export function useRetryWhile(failed: boolean, retry: () => void): void {
  useEffect(() => {
    if (!failed) return;
    const timer = setInterval(retry, TV_RETRY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [failed, retry]);
}

const onFullscreenChange = (change: () => void) => {
  document.addEventListener('fullscreenchange', change);
  return () => {
    document.removeEventListener('fullscreenchange', change);
  };
};
const never = () => () => undefined;

const onConnection = (change: () => void) => {
  window.addEventListener('online', change);
  window.addEventListener('offline', change);
  return () => {
    window.removeEventListener('online', change);
    window.removeEventListener('offline', change);
  };
};

// The Night background is this screen's choice, kept in the browser (no cookie).
const NIGHT_KEY = 'dp.tv.night';
const NIGHT_EVENT = 'dp:tv-night';
const onNight = (change: () => void) => {
  window.addEventListener(NIGHT_EVENT, change);
  return () => {
    window.removeEventListener(NIGHT_EVENT, change);
  };
};
function readNight(): boolean {
  try {
    return window.localStorage.getItem(NIGHT_KEY) === '1';
  } catch {
    return false;
  }
}
function writeNight(night: boolean): void {
  try {
    if (night) window.localStorage.setItem(NIGHT_KEY, '1');
    else window.localStorage.removeItem(NIGHT_KEY);
  } catch {
    // Storage is blocked: the background still changes for this visit below.
  }
  window.dispatchEvent(new Event(NIGHT_EVENT));
}

const CONTROL =
  'flex h-9 items-center rounded-pill px-3.5 text-[13px] font-bold text-on-dark hover:bg-on-dark/15';

export interface TvShellProps {
  name: string;
  exitHref: string;
  children: ReactNode;
  /** Injected in tests. */
  reload?: () => void;
}

export function TvShell({ name, exitHref, children, reload }: TvShellProps) {
  const [controls, setControls] = useState(true);
  // Known only in the browser: false on the server, so the server's HTML matches.
  const fullscreen = useSyncExternalStore(
    onFullscreenChange,
    () => document.fullscreenElement !== null,
    () => false,
  );
  const canFullscreen = useSyncExternalStore(
    never,
    () => document.fullscreenEnabled,
    () => false,
  );
  const stored = useSyncExternalStore(onNight, readNight, () => false);
  // Where storage is blocked the choice still holds until the page is left.
  const [unsaved, setUnsaved] = useState<boolean>();
  const night = unsaved ?? stored;
  const online = useSyncExternalStore(
    onConnection,
    () => navigator.onLine,
    () => true,
  );
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const doReload = useCallback(() => {
    if (reload !== undefined) reload();
    else window.location.reload();
  }, [reload]);

  // Controls and pointer: shown on any movement, hidden after a few seconds of none.
  const wake = useCallback(() => {
    setControls(true);
    clearTimeout(idle.current);
    idle.current = setTimeout(() => {
      setControls(false);
    }, TV_IDLE_MS);
  }, []);
  useEffect(() => {
    idle.current = setTimeout(() => {
      setControls(false);
    }, TV_IDLE_MS);
    const events = ['pointermove', 'pointerdown', 'keydown'] as const;
    for (const e of events) window.addEventListener(e, wake);
    return () => {
      clearTimeout(idle.current);
      for (const e of events) window.removeEventListener(e, wake);
    };
  }, [wake]);

  // The screen stays awake while the page is visible; the lock is asked for again when it returns.
  useEffect(() => {
    if (!('wakeLock' in navigator)) return undefined;
    const lock = navigator.wakeLock;
    let sentinel: WakeLockSentinel | undefined;
    let gone = false;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      lock.request('screen').then(
        (s) => {
          if (gone) void s.release();
          else sentinel = s;
        },
        () => undefined, // refused (battery saver, no permission): the screen may sleep
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', ask);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);

  // Recovering on its own: a reload every few hours, and one when the network comes back.
  // LR-79: a planned reload first checks the app answers; if not, it waits and asks again, so a
  // TV never reloads into an error page it can't leave by itself.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const planned = async () => {
      if (await appAnswers()) doReload();
      else if (!stopped) timer = setTimeout(() => void planned(), TV_RETRY_MS);
    };
    timer = setTimeout(() => void planned(), TV_RELOAD_MS);
    const online = () => void planned();
    window.addEventListener('online', online);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('online', online);
    };
  }, [doReload]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement === null)
      void document.documentElement.requestFullscreen().catch(() => undefined);
    else void document.exitFullscreen().catch(() => undefined);
  };

  return (
    <div
      className={cx(
        'fixed inset-0 overflow-hidden',
        night ? 'bg-picture-night' : 'bg-bg',
        !controls && 'cursor-none',
      )}
      data-night={night ? '' : undefined}
    >
      <main className="absolute inset-0" aria-label={name}>
        {children}
      </main>
      {/* While the controls are hidden, a clear layer over the panes catches the first movement
          (a pointer over a pane's frame never reaches this page) and hides the pointer there
          too. It goes as soon as the controls show, so the panes can be used. */}
      {!controls && (
        <div
          className="absolute inset-0 z-10 cursor-none"
          data-testid="tv-wake"
          onPointerMove={wake}
          onPointerDown={wake}
        />
      )}
      {!online && (
        <p
          role="status"
          className="absolute right-3 bottom-3 z-20 rounded-pill bg-text/90 px-3.5 py-2 text-xs font-semibold text-on-dark"
        >
          No connection. Trying again…
        </p>
      )}
      <div
        className={cx(
          'absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-0.5 rounded-pill bg-text/95 py-1 pr-1 pl-4 text-on-dark shadow-overlay transition-opacity',
          controls ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        data-testid="tv-controls"
      >
        <span className="mr-2 max-w-[30vw] truncate text-[13px] font-bold">{name}</span>
        <button
          type="button"
          aria-pressed={night}
          title="A dark background, for a dark room"
          className={cx(CONTROL, night && 'bg-on-dark/20')}
          onClick={() => {
            setUnsaved(!night);
            writeNight(!night);
          }}
        >
          Night
        </button>
        {canFullscreen && (
          <button type="button" className={CONTROL} onClick={toggleFullscreen}>
            {fullscreen ? 'Exit full screen' : 'Full screen'}
          </button>
        )}
        <Link href={exitHref} className={cx(CONTROL, 'bg-on-dark/15')}>
          Exit TV mode
        </Link>
      </div>
    </div>
  );
}
