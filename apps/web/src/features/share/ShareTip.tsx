'use client';
// FR-16.5: once a canvas has three or more panes running, a one-time tip offers a picture of it.
// "Not now" (or making a picture) hides it for good in this browser.
import type { FrameHost } from '@dotpane/frame-host';
import { useEffect, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';

const KEY = 'dp:share-tip';
const CHECK_MS = 4000;
export const TIP_MIN_PANES = 3;

function done(): boolean {
  try {
    return localStorage.getItem(KEY) === 'done';
  } catch {
    return true; // no storage: never nag
  }
}

function markDone(): void {
  try {
    localStorage.setItem(KEY, 'done');
  } catch {
    // Nothing to remember it in.
  }
}

/** Panes whose frames are running; counted twice in a row so a slow load doesn't count. */
export function runningCount(frames: ReadonlyMap<string, FrameHost>): number {
  let n = 0;
  for (const host of frames.values()) if (host.state === 'ready') n++;
  return n;
}

export function ShareTip({
  frames,
  onShare,
}: {
  frames: ReadonlyMap<string, FrameHost>;
  onShare: () => void;
}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (done()) return undefined;
    let streak = 0;
    const timer = setInterval(() => {
      streak = runningCount(frames) >= TIP_MIN_PANES ? streak + 1 : 0;
      if (streak >= 2) {
        clearInterval(timer);
        setShow(true);
      }
    }, CHECK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [frames]);

  if (!show) return null;
  return (
    <div
      role="status"
      className="fixed right-5 bottom-5 z-30 flex max-w-[340px] flex-col gap-3 rounded-card bg-text p-4 pl-5 text-on-dark shadow-overlay"
    >
      <div className="flex flex-col gap-1">
        <span className="text-[15px] font-bold">Your canvas is all set up.</span>
        <span className="text-[13px] text-on-dark-muted">
          Want a picture of it to share? Private values are blurred for you.
        </span>
      </div>
      <div className="flex gap-2">
        <Button
          variant="primary"
          onClick={() => {
            markDone();
            setShow(false);
            onShare();
          }}
        >
          Make a picture
        </Button>
        <button
          type="button"
          className="min-h-11 rounded-pill px-4 text-[13px] font-bold text-on-dark hover:bg-on-dark/10"
          onClick={() => {
            markDone();
            setShow(false);
          }}
        >
          Not now
        </button>
      </div>
    </div>
  );
}
