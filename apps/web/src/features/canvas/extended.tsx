'use client';
// A pane's extended view (FR-23, OQ-157; UI-BASIC §3.2). A pane whose manifest names an extended
// size opens it from the canvas: when the pointer rests on the pane (if the canvas says so), or
// from a button in its corner, which is the only way on a touch screen and from the keyboard.
// The pane grows in place, over its neighbours, towards where there is room, and never past the
// part of the canvas that is on screen. It is the same frame, resized: nothing is loaded again and
// the pane is only told its new size. A pinned pane stays open and can be moved by its six dots.
// Everything here is drawn and decided by the app: a pane's code can't open, pin or move itself.
import type { ExtendedOpens, FrameSize } from '@dotpane/shared';
import { EXTENDED } from '@dotpane/shared/constants';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { cx } from '../../components/ui/cx.ts';
import { Icon } from '../../components/ui/Icon.tsx';
import { CARD_INSET } from './grid.ts';

export interface PxRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What a pane needs to open its extended view; without it the pane has none here. */
export interface ExtendedSetup {
  /** The size the pane's manifest names as `size.extended`, in cells. */
  cells: readonly [number, number];
  /** One cell where the pane stands, in px. */
  cell: { width: number; height: number };
  /** How the canvas opens extended views (`off` gives no setup at all). */
  opens: Exclude<ExtendedOpens, 'off'>;
  /** In the list under 768px: the pane keeps its width and only grows taller. */
  stacked?: boolean | undefined;
}

/** A pane's own box inside its cell box: the cell box less the inset on each side. */
export function restBox(slot: Pick<PxRect, 'width' | 'height'>): PxRect {
  return {
    left: CARD_INSET,
    top: CARD_INSET,
    width: Math.max(slot.width - 2 * CARD_INSET, 0),
    height: Math.max(slot.height - 2 * CARD_INSET, 0),
  };
}

/** One axis: on from the pane's own edge if that fits the room, else back from its other edge. */
function along(
  slotStart: number,
  slotSize: number,
  size: number,
  roomStart: number,
  roomSize: number,
): number {
  if (slotStart + CARD_INSET + size <= roomStart + roomSize - CARD_INSET) return CARD_INSET;
  return Math.max(slotSize - CARD_INSET - size, roomStart + CARD_INSET - slotStart);
}

/**
 * Where the extended pane goes, in its cell box's own coordinates. `slot` (the cell box) and
 * `room` (the part of the canvas on screen) are in the same coordinates as each other. The pane
 * is never smaller than at rest and never larger than the room; it grows right and down from its
 * own corner where that fits, and left or up where it does not.
 */
export function extendedBox(
  slot: PxRect,
  room: PxRect,
  want: { width: number; height: number },
): PxRect {
  const rest = restBox(slot);
  const width = Math.max(rest.width, Math.min(want.width, room.width - 2 * CARD_INSET));
  const height = Math.max(rest.height, Math.min(want.height, room.height - 2 * CARD_INSET));
  return {
    left: along(slot.left, slot.width, width, room.left, room.width),
    top: along(slot.top, slot.height, height, room.top, room.height),
    width,
    height,
  };
}

/** A moved pane's place, held to the room: the whole pane stays on the canvas that is on screen. */
export function clampMove(slot: PxRect, room: PxRect, box: PxRect): Pick<PxRect, 'left' | 'top'> {
  const within = (
    at: number,
    size: number,
    slotStart: number,
    roomStart: number,
    roomSize: number,
  ) => {
    const least = roomStart + CARD_INSET - slotStart;
    const most = Math.max(least, roomStart + roomSize - CARD_INSET - slotStart - size);
    return Math.max(least, Math.min(at, most));
  };
  return {
    left: within(box.left, box.width, slot.left, room.left, room.width),
    top: within(box.top, box.height, slot.top, room.top, room.height),
  };
}

function rectOf(element: Element): PxRect {
  const r = element.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** The part of the pane's canvas that is on screen (the element marked `data-extended-bounds`). */
function roomFor(slot: Element): PxRect {
  const bounds = slot.closest('[data-extended-bounds]');
  if (bounds === null)
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  const b = rectOf(bounds);
  const left = Math.max(b.left, 0);
  const top = Math.max(b.top, 0);
  const right = Math.min(b.left + b.width, window.innerWidth);
  const bottom = Math.min(b.top + b.height, window.innerHeight);
  return { left, top, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) };
}

/** At its own size; standing one moment at that size, lifted; grown; going back. */
type Stage = 'rest' | 'lift' | 'open' | 'closing';
type Timer = 'rest' | 'leave' | 'lift' | 'tidy' | 'focus';

/** How long the pane stands lifted at its own size, so that its growth is drawn. */
const LIFT_MS = 30;
/** The growth takes 200 ms (the class below); after this the pane is back in its place. */
const SETTLE_MS = 220;

const OUTLINE = 'outline-2 outline-offset-[3px] outline-text outline-solid';
const TOOL =
  'grid h-9 w-9 place-items-center rounded-pill border shadow-card focus-visible:opacity-100';
const TOOL_PLAIN = 'border-border bg-surface text-text hover:bg-surface-muted';
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export interface Extended {
  /**
   * For the pane's cell box, the element the card is placed in: spread onto it, as `card` is. (A
   * value given as `ref=` is taken for a ref by the hooks rule, and with it this whole object.)
   */
  slot: { ref: (element: HTMLDivElement | null) => void };
  /** For the card itself, spread onto it. */
  card: {
    ref: (element: HTMLElement | null) => void;
    style: CSSProperties | undefined;
    'data-extended': 'open' | 'pinned' | 'closing' | undefined;
    onPointerEnter: (event: ReactPointerEvent) => void;
    onPointerLeave: (event: ReactPointerEvent) => void;
  };
  /** The card's place and outline: in its cell at rest, lifted out of it while extended. */
  className: string;
  /** The card is out of its place: opening, open or going back. */
  active: boolean;
  /** The card is shown extended (it has the lifted shadow, and its own tools). */
  raised: boolean;
  /** The frame's size while extended; undefined at the pane's own size. */
  size: FrameSize | undefined;
  /** The corner button at rest; pin, close and the six dots while extended. */
  controls: ReactNode;
}

export function useExtended(name: string, setup: ExtendedSetup | undefined): Extended {
  // The two elements are kept as state, not in refs: what this hook gives back is read while
  // the card renders, and a ref may not be.
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [card, setCard] = useState<HTMLElement | null>(null);
  const cornerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [stage, setStage] = useState<Stage>('rest');
  const [boxes, setBoxes] = useState<{ rest: PxRect; open: PxRect } | null>(null);
  const [moved, setMoved] = useState<Pick<PxRect, 'left' | 'top'> | null>(null);
  const [by, setBy] = useState<'hover' | 'button'>('hover');
  const [pinned, setPinned] = useState(false);
  const [arming, setArming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [timers] = useState(() => new Map<Timer, ReturnType<typeof setTimeout>>());
  const dragFrom = useRef<{ x: number; y: number; box: PxRect; slot: PxRect; room: PxRect }>(null);

  // The pane lost its extended view (Edit mode, the canvas's setting, it stopped): back at once.
  if (setup === undefined && (stage !== 'rest' || arming)) {
    setStage('rest');
    setBoxes(null);
    setMoved(null);
    setPinned(false);
    setArming(false);
    setDragging(false);
  }

  const cancel = (timer: Timer) => {
    clearTimeout(timers.get(timer));
    timers.delete(timer);
  };
  const later = (timer: Timer, ms: number, run: () => void) => {
    clearTimeout(timers.get(timer));
    timers.set(timer, setTimeout(run, ms));
  };

  const open = (how: 'hover' | 'button') => {
    if (setup === undefined || slot === null || stage === 'lift' || stage === 'open') return;
    cancel('rest');
    cancel('leave');
    cancel('tidy');
    const at = rectOf(slot);
    const want = {
      width:
        setup.stacked === true
          ? at.width - 2 * CARD_INSET
          : setup.cells[0] * setup.cell.width - 2 * CARD_INSET,
      height: setup.cells[1] * setup.cell.height - 2 * CARD_INSET,
    };
    setBoxes({ rest: restBox(at), open: extendedBox(at, roomFor(slot), want) });
    setMoved(null);
    setBy(how);
    setPinned(false);
    setArming(false);
    setStage('lift');
    later('lift', LIFT_MS, () => {
      setStage((now) => (now === 'lift' ? 'open' : now));
    });
    // Opened from the keyboard or by a tap: focus goes to the way back.
    if (how === 'button')
      later('focus', LIFT_MS, () => {
        closeRef.current?.focus({ preventScroll: true });
      });
  };

  const close = () => {
    cancel('rest');
    cancel('leave');
    cancel('lift');
    setArming(false);
    setPinned(false);
    setDragging(false);
    setMoved(null);
    if (stage === 'rest' || stage === 'closing') return;
    const hadFocus = card?.contains(document.activeElement) === true;
    setStage('closing');
    later('tidy', SETTLE_MS, () => {
      setStage((now) => (now === 'closing' ? 'rest' : now));
    });
    if (hadFocus)
      later('focus', 0, () => {
        cornerRef.current?.focus({ preventScroll: true });
      });
  };

  // What timers and the page's own listeners call: always the newest of the two.
  const openNow = useRef(open);
  const closeNow = useRef(close);
  useEffect(() => {
    openNow.current = open;
    closeNow.current = close;
  });
  useEffect(
    () => () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
    [timers],
  );

  const raised = stage === 'lift' || stage === 'open';
  const outsideCloses = by === 'button' && !pinned;
  useEffect(() => {
    if (!raised) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeNow.current();
    };
    const onResize = () => {
      closeNow.current();
    };
    // Opened from its button, it stays until its own button, Esc, or a press outside it.
    const onDown = (event: PointerEvent) => {
      if (!outsideCloses || card === null || !(event.target instanceof Node)) return;
      if (!card.contains(event.target)) closeNow.current();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onResize);
    };
  }, [raised, outsideCloses, card]);

  const onPointerEnter = (event: ReactPointerEvent) => {
    if (event.pointerType === 'touch' || setup === undefined) return;
    cancel('leave');
    if (raised || setup.opens !== 'hover') return;
    // Passing over a pane opens nothing: the pointer has to rest on it.
    setArming(true);
    later('rest', EXTENDED.restMs, () => {
      openNow.current('hover');
    });
  };
  const onPointerLeave = (event: ReactPointerEvent) => {
    if (event.pointerType === 'touch') return;
    cancel('rest');
    setArming(false);
    if (raised && by === 'hover' && !pinned)
      later('leave', EXTENDED.graceMs, () => {
        closeNow.current();
      });
  };

  const openBox = boxes === null ? null : { ...boxes.open, ...moved };
  const onGripDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!pinned || slot === null || openBox === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragFrom.current = {
      x: event.clientX,
      y: event.clientY,
      box: openBox,
      slot: rectOf(slot),
      room: roomFor(slot),
    };
    setDragging(true);
  };
  const onGripMove = (event: ReactPointerEvent) => {
    const from = dragFrom.current;
    if (from === null) return;
    setMoved(
      clampMove(from.slot, from.room, {
        ...from.box,
        left: from.box.left + event.clientX - from.x,
        top: from.box.top + event.clientY - from.y,
      }),
    );
  };
  const onGripUp = () => {
    dragFrom.current = null;
    setDragging(false);
  };
  const onGripKey = (event: ReactKeyboardEvent) => {
    const step = ARROWS[event.key];
    if (step === undefined || !pinned || slot === null || openBox === null || setup === undefined)
      return;
    event.preventDefault();
    // A small step, or with Shift one cell.
    const dx = event.shiftKey ? setup.cell.width : EXTENDED.stepPx;
    const dy = event.shiftKey ? setup.cell.height : EXTENDED.stepPx;
    setMoved(
      clampMove(rectOf(slot), roomFor(slot), {
        ...openBox,
        left: openBox.left + step[0] * dx,
        top: openBox.top + step[1] * dy,
      }),
    );
  };

  const active = stage !== 'rest' && boxes !== null;
  const box = !active ? null : stage === 'open' ? openBox : boxes.rest;
  const cols = setup?.cells[0];
  const rows = setup?.cells[1];
  const openWidth = boxes?.open.width;
  const openHeight = boxes?.open.height;
  const size = useMemo<FrameSize | undefined>(
    () =>
      raised &&
      cols !== undefined &&
      rows !== undefined &&
      openWidth !== undefined &&
      openHeight !== undefined
        ? {
            cols,
            rows,
            width: Math.floor(openWidth),
            height: Math.floor(openHeight),
            extended: true,
          }
        : undefined,
    [raised, cols, rows, openWidth, openHeight],
  );

  let controls: ReactNode = null;
  if (setup !== undefined && raised)
    controls = (
      <div className="absolute top-2.5 right-2.5 z-20 flex gap-2">
        {pinned && (
          <button
            type="button"
            aria-label={`Move ${name}. The arrow keys move it too.`}
            title="Drag to move"
            className={cx(
              TOOL,
              'touch-none',
              dragging
                ? 'cursor-grabbing border-accent bg-accent text-on-accent'
                : cx(TOOL_PLAIN, 'cursor-grab'),
            )}
            onPointerDown={onGripDown}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
            onKeyDown={onGripKey}
          >
            <Icon name="grip" size={16} />
          </button>
        )}
        <button
          type="button"
          aria-pressed={pinned}
          aria-label={`Keep ${name} open`}
          title={pinned ? 'Pinned: stays open' : 'Keep open'}
          className={cx(TOOL, pinned ? 'border-accent bg-accent text-on-accent' : TOOL_PLAIN)}
          onClick={() => {
            cancel('leave');
            setPinned(!pinned);
          }}
        >
          <Icon name="pin" size={15} />
        </button>
        <button
          ref={closeRef}
          type="button"
          aria-label={`Close the extended view of ${name}`}
          title="Close"
          className={cx(TOOL, TOOL_PLAIN)}
          onClick={() => {
            close();
          }}
        >
          <Icon name="close" size={15} />
        </button>
      </div>
    );
  else if (setup !== undefined)
    controls = (
      <button
        ref={cornerRef}
        type="button"
        aria-expanded={false}
        aria-label={`Open the extended view of ${name}`}
        title="Open the extended view"
        className={cx(
          TOOL,
          TOOL_PLAIN,
          'absolute right-2.5 bottom-2.5 z-10',
          // Like the pane's share button: there when the pointer is on the pane or the keyboard
          // reaches it, and always on a screen that has no pointer to rest.
          arming
            ? 'opacity-100'
            : 'opacity-0 group-hover/pane:opacity-100 [@media(hover:none)]:opacity-100',
        )}
        onClick={() => {
          cancel('rest');
          open('button');
        }}
      >
        {arming && (
          <svg
            aria-hidden="true"
            viewBox="0 0 36 36"
            className="dp-extended-ring pointer-events-none absolute inset-0 h-full w-full"
          >
            <circle
              cx="18"
              cy="18"
              r="16"
              style={{ animationDuration: `${String(EXTENDED.restMs)}ms` }}
            />
          </svg>
        )}
        <Icon name="expand" size={14} />
      </button>
    );

  let marked: 'open' | 'pinned' | 'closing' | undefined;
  if (active) marked = !raised ? 'closing' : pinned ? 'pinned' : 'open';

  return {
    slot: { ref: setSlot },
    card: {
      ref: setCard,
      style:
        box === null
          ? undefined
          : { left: box.left, top: box.top, width: box.width, height: box.height },
      'data-extended': marked,
      onPointerEnter,
      onPointerLeave,
    },
    className: active
      ? cx(
          'absolute z-30 motion-reduce:transition-none',
          dragging
            ? 'transition-none'
            : 'transition-[left,top,width,height,box-shadow] duration-200 ease-out',
          raised && cx('shadow-overlay', OUTLINE),
        )
      : cx('relative h-full', arming && OUTLINE),
    active,
    raised,
    size,
    controls,
  };
}
