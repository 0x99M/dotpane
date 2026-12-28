'use client';
// The wall window (OQ-147): today's wall alone, shown by the public site inside its landing
// page. It offers nothing that acts on an account and reads nothing about the visitor: the day's
// panes run as they do on the public canvas (no hosts, no links, the refusing transport, SEC-35),
// clicks go to links that open the public canvas in the whole tab, and the page around it is
// told one thing: whether there is a wall worth showing, and how tall it is.
import type { FrameHost } from '@dotpane/frame-host';
import { WALL, WALL_WINDOW, type WallCard, type WallToday, wallPx } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, endpoints } from '../../lib/api/index.ts';
import { useElementWidth } from '../../lib/dom-hooks.ts';
import { phoneRows, untilText } from './wall-picture.ts';
import { createWallHostApi } from './wall-host.ts';
import { wallKeys, WallPane } from './WallPane.tsx';

const PITCH = WALL.cell + WALL.gap;
/** Narrower than this the window shows the phone's rows, and only the first of them. */
const NARROW = 640;
const PHONE_ROWS = 2;

/** The time, kept current to the minute: for "a new order in 9 h 12 min". */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/** A pane of the window: running, not clickable itself; the click opens it on the public canvas. */
function Shown({
  pane,
  scale,
  hostApi,
  onRunning,
}: {
  pane: WallCard;
  scale: number;
  hostApi: ReturnType<typeof createWallHostApi>;
  onRunning: () => void;
}) {
  const onHost = useCallback(
    (host: FrameHost | null) => {
      host?.on('ready', onRunning);
    },
    [onRunning],
  );
  return (
    <div className="relative">
      <WallPane
        pane={pane}
        hostApi={hostApi}
        scale={scale}
        interactive={false}
        eager
        above="site"
        onHost={onHost}
      />
      <a
        href={`/wall?pane=${pane.id}`}
        target="_top"
        aria-label={`Open ${pane.name} on the public canvas`}
        className="absolute inset-0 rounded-pane"
      />
    </div>
  );
}

function Wall({
  wall,
  hostApi,
  onRunning,
}: {
  wall: WallToday;
  hostApi: ReturnType<typeof createWallHostApi>;
  onRunning: () => void;
}) {
  // Measured here, where the box is in the page from this component's first render on: the
  // window above renders nothing until there is a wall, and a ref filled later is never observed.
  const box = useRef<HTMLDivElement>(null);
  const width = useElementWidth(box);
  const cards = useMemo(() => new Map(wall.panes.map((p) => [p.id, p])), [wall.panes]);
  const placed = wall.placements.flatMap((p) => {
    const card = cards.get(p.id);
    return card === undefined ? [] : [{ ...p, card }];
  });
  let body = null;
  if (width > 0 && width < NARROW)
    body = (
      <div className="flex flex-col gap-3">
        {phoneRows(placed)
          .slice(0, PHONE_ROWS)
          .map((row) => (
            <div key={row[0]?.id} className="flex gap-3">
              {row.map((p) => (
                <Shown
                  key={p.id}
                  pane={p.card}
                  scale={
                    p.w === 2 ? (width - 12) / 2 / wallPx(2) : Math.min(1, width / wallPx(p.w))
                  }
                  hostApi={hostApi}
                  onRunning={onRunning}
                />
              ))}
            </div>
          ))}
      </div>
    );
  else if (width > 0) {
    const scale = Math.min(1, width / wallPx(WALL.cols));
    body = (
      <div
        className="relative mx-auto"
        style={{ width: wallPx(WALL.cols) * scale, height: wallPx(wall.rows) * scale }}
      >
        {placed.map((p) => (
          <div
            key={p.id}
            className="absolute"
            style={{ left: p.x * PITCH * scale, top: p.y * PITCH * scale }}
          >
            <Shown pane={p.card} scale={scale} hostApi={hostApi} onRunning={onRunning} />
          </div>
        ))}
      </div>
    );
  }
  return <div ref={box}>{body}</div>;
}

export function WallWindowView({ siteOrigin, minPanes }: { siteOrigin: string; minPanes: number }) {
  const hostApi = useMemo(() => createWallHostApi(), []);
  const now = useNow();
  const wall = useQuery({
    queryKey: wallKeys.today,
    queryFn: () => api.call(endpoints.wallToday),
    retry: false,
  });
  const root = useRef<HTMLDivElement>(null);
  // Enough public panes to fill a wall, and a wall drawn today.
  const worth =
    wall.data !== undefined && wall.data.total >= minPanes && wall.data.placements.length > 0;
  // The site swaps its demo for the window only once a pane of it runs, so a window whose frames
  // can't load (a setting missing on one service) is never what a visitor sees.
  const [running, setRunning] = useState(false);
  const onRunning = useCallback(() => {
    setRunning(true);
  }, []);
  const settled = wall.data !== undefined || wall.isError;

  useEffect(() => {
    // Told to the public site only, and only when this page is inside another.
    if (window.parent === window || !settled) return undefined;
    const tell = () => {
      const height = Math.ceil(root.current?.getBoundingClientRect().height ?? 0);
      window.parent.postMessage(
        { type: WALL_WINDOW.message, show: worth && running, height },
        siteOrigin,
      );
    };
    tell();
    const element = root.current;
    if (!worth || element === null) return undefined;
    const observer = new ResizeObserver(tell);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [settled, worth, running, siteOrigin]);

  if (!worth) return <div ref={root} data-wall-window="empty" />;
  const total = wall.data.total;
  return (
    <div ref={root} data-wall-window="shown" className="dp-dots bg-bg px-4 pt-4 pb-5 md:px-6">
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 pb-4">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="text-lg font-extrabold tracking-[-0.03em]">The public canvas</h1>
          <p className="text-[13px] font-semibold text-muted">
            {total === 1 ? '1 pane on the wall' : `${String(total)} panes on the wall`}
            {' · '}a new order in {untilText(new Date(wall.data.nextDrawAt), now)}
          </p>
        </div>
        <a
          href="/wall"
          target="_top"
          className="flex min-h-11 items-center text-sm font-bold underline-offset-4 hover:underline"
        >
          See the whole wall →
        </a>
      </header>
      <Wall wall={wall.data} hostApi={hostApi} onRunning={onRunning} />
    </div>
  );
}
