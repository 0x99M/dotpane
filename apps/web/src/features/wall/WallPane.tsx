'use client';
// One pane of the public canvas, running (FR-21, SEC-35): the approved code, in the sandboxed
// frame every pane runs in, with no hosts (so its frame can connect nowhere and load pictures
// from nowhere), no way to open a link, and the page's refusing transport (wall-host.ts). It is
// drawn at its own fixed size and scaled to the room it has, so it looks the same on every screen.
import type { FrameHost, HostApi } from '@dotpane/frame-host';
import { type JsonValue, wallPx } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

import { api, endpoints } from '../../lib/api/index.ts';
import { PaneFrame } from '../panes/PaneFrame.tsx';
import { wallKeys } from './wall-keys.ts';

export { wallKeys } from './wall-keys.ts';

const NO_HOSTS: readonly string[] = [];
const NO_PROPS = {};

/** How near the screen a frame starts, and how far from it a frame that may stop stops. */
const START_MARGIN = '400px';
const STOP_MARGIN = '1200px';

/**
 * True while the frame should run. It starts when the element comes near the screen, so frames
 * far down the page don't start until then; with `stopAway` it stops again once the element is
 * far from the screen, so a long wall runs only what is near the screen (OQ-160).
 */
function useNear(
  ref: React.RefObject<HTMLElement | null>,
  eager: boolean,
  stopAway: boolean,
): boolean {
  // Where the browser can't say what is on screen, every frame starts at once.
  const [near, setNear] = useState(() => eager || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (element === null || typeof IntersectionObserver === 'undefined') return undefined;
    if (near && !stopAway) return undefined;
    const observer = near
      ? new IntersectionObserver(
          (entries) => {
            if (entries.every((e) => !e.isIntersecting)) setNear(false);
          },
          { rootMargin: STOP_MARGIN },
        )
      : new IntersectionObserver(
          (entries) => {
            if (entries.some((e) => e.isIntersecting)) setNear(true);
          },
          { rootMargin: START_MARGIN },
        );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref, near, stopAway]);
  return near;
}

export interface WallPaneProps {
  pane: { id: string; name: string; w: number; h: number };
  /** The page's transport: one for the whole page. */
  hostApi: HostApi;
  /** How much of its own size the pane is drawn at (1: full size). */
  scale: number;
  /** Off for a small picture of the pane (a card in the list): clicks go to the card. */
  interactive: boolean;
  /** Starts at once, without waiting to be on screen (an opened pane, the site's window). */
  eager?: boolean;
  /** Stops again when far from the screen, and starts when it comes back (the wall, OQ-160). */
  stopAway?: boolean;
  onHost?: (host: FrameHost | null) => void;
  /**
   * The code to run, where it is not the pane's public one: its owner's preview of a version
   * not sent yet. Without it, the approved code is asked for by the pane's id.
   */
  code?: { html: string; css: string; js: string } | undefined;
  /** `site`: in the wall window, which the public site shows inside its own page (OQ-147). */
  above?: 'site' | undefined;
  /**
   * OQ-161: a Gallery pane filling a free place, named by its slug in `pane.id`: its code is the
   * Gallery's, read from the wall's gallery route, and it runs with its manifest's settings.
   */
  gallery?: { props: Record<string, JsonValue> } | undefined;
}

export function WallPane({
  pane,
  hostApi,
  scale,
  interactive,
  eager = false,
  stopAway = false,
  onHost,
  code: given,
  above,
  gallery,
}: WallPaneProps) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useNear(box, eager, stopAway);
  const width = wallPx(pane.w);
  const height = wallPx(pane.h);
  const code = useQuery({
    queryKey: gallery === undefined ? wallKeys.code(pane.id) : wallKeys.galleryCode(pane.id),
    queryFn: () =>
      gallery === undefined
        ? api.call(endpoints.wallCode, { params: { id: pane.id } })
        : api.call(endpoints.wallGalleryCode, { params: { slug: pane.id } }),
    enabled: seen && given === undefined,
    // Read once a page view: a frame that stops and starts again is not shown twice (FR-21.10).
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const files = given ?? code.data;
  const [stopped, setStopped] = useState(false);
  const size = useMemo(
    () => ({ cols: pane.w, rows: pane.h, width, height }),
    [pane.w, pane.h, width, height],
  );
  let note: string | undefined;
  if (given === undefined && code.isError) note = 'This pane couldn’t be loaded.';
  else if (stopped) note = 'This pane stopped.';
  return (
    <div
      ref={box}
      data-wall-pane={gallery === undefined ? pane.id : undefined}
      data-wall-gallery={gallery === undefined ? undefined : pane.id}
      className="relative overflow-hidden rounded-pane bg-surface shadow-card"
      style={{ width: width * scale, height: height * scale, borderRadius: 20 * scale }}
    >
      <div style={{ width, height, transform: `scale(${String(scale)})`, transformOrigin: '0 0' }}>
        {note === undefined && files !== undefined && seen && (
          <PaneFrame
            title={pane.name}
            context={{
              type: 'instance',
              instanceId: gallery === undefined ? pane.id : `gallery:${pane.id}`,
            }}
            code={files}
            props={gallery?.props ?? NO_PROPS}
            size={size}
            minRefreshSeconds={15}
            network={NO_HOSTS}
            pictures="declared"
            console="canvas"
            interactive={interactive}
            hostApi={hostApi}
            links="never"
            above={above}
            onError={() => {
              setStopped(true);
            }}
            onStopped={() => {
              setStopped(true);
            }}
            {...(onHost === undefined ? {} : { onHost })}
          />
        )}
        {note !== undefined && (
          <div className="grid h-full place-items-center p-4 text-center text-sm text-muted">
            <p>
              <span className="block font-bold text-text">{pane.name}</span>
              {note}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
