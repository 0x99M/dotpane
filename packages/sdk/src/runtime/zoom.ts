// OQ-96: on a board, a zoom gesture over a pane belongs to the board. Ctrl/⌘ + scroll (which is
// also how Chromium and Firefox send a trackpad pinch) and Safari's gesture events would stay in
// the pane's frame, another origin the board can't listen to. When the host asks (boot
// `zoomGestures`), the runtime stops them here and tells the host, which replays them on the
// board. A pane that handles the gesture itself (calls preventDefault on an element below the
// window) keeps it.
import type { FrameToHost } from '@dotpane/shared';
import { FRAME } from '@dotpane/shared/constants';

/** The board's own zoom per wheel unit (BoardView), so a pinch's scale maps to the same zoom. */
const STEP = 0.0025;

type Send = (message: FrameToHost) => void;

/** Safari's GestureEvent: not in the DOM typings. */
interface GestureLike extends Event {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

const clamp = (d: number) => Math.max(-FRAME.zoomDeltaMax, Math.min(FRAME.zoomDeltaMax, d));
const where = (v: number | undefined, fallback: number) =>
  Math.max(0, v !== undefined && Number.isFinite(v) ? v : fallback);

export function installZoomGestures(win: Window, send: Send): void {
  // On the document: every gesture over the pane bubbles to it, after the pane's own handlers.
  const doc = win.document;
  doc.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (!Number.isFinite(event.deltaY) || event.deltaY === 0) return;
      send({
        type: 'zoom',
        deltaY: clamp(event.deltaY),
        deltaMode: event.deltaMode === 0 ? 0 : 1,
        x: where(event.clientX, 0),
        y: where(event.clientY, 0),
      });
    },
    { passive: false },
  );
  // Safari: a pinch arrives as gesture events carrying the scale since it started.
  let last = 1;
  doc.addEventListener('gesturestart', (event: Event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    last = 1;
  });
  doc.addEventListener('gesturechange', (event: Event) => {
    const gesture = event as GestureLike;
    if (gesture.defaultPrevented) return;
    gesture.preventDefault();
    const scale = Number(gesture.scale);
    if (!(scale > 0) || !(last > 0)) return;
    const deltaY = -Math.log(scale / last) / STEP;
    last = scale;
    if (!Number.isFinite(deltaY) || deltaY === 0) return;
    send({
      type: 'zoom',
      deltaY: clamp(deltaY),
      deltaMode: 0,
      x: where(gesture.clientX, win.innerWidth / 2),
      y: where(gesture.clientY, win.innerHeight / 2),
    });
  });
}
