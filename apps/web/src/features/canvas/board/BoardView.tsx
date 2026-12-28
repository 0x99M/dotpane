'use client';
// A Board (FR-03.7–FR-03.11): the endless dotted canvas. The world layer moves and scales with
// one CSS transform; panes keep their logical size (their frames see the same width and height
// at any zoom). Only panes on or near the screen run; far away, or below BOARD.lightZoom, they
// rest as light cards with no frame (FR-03.9). Panes and sections snap to whole cells, never
// overlap each other, and every change is reported once, on drop, like the dashboard grid.
import {
  BOARD,
  type FrameSize,
  type Rect,
  readingOrder,
  type Section,
  type SizeBounds,
} from '@dotpane/shared';
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';

import { DropdownMenu as M } from 'radix-ui';

import { Icon } from '../../../components/ui/Icon.tsx';
import { IconButton } from '../../../components/ui/IconButton.tsx';
import { cx } from '../../../components/ui/cx.ts';
import { frameSize, type GridItem } from '../grid.ts';
import type { Instance } from '../PaneCard.tsx';
import {
  aligned,
  anyOverlap,
  boardDims,
  boardDots,
  cellsMoved,
  centreCell,
  centreOn,
  collides,
  firstPaneView,
  fitView,
  inMarquee,
  insideSection,
  loadView,
  mapGeometry,
  paneLook,
  resized,
  saveView,
  sectionAround,
  type Size,
  type View,
  viewFromMap,
  worldBox,
  zoomAt,
} from './board-math.ts';

/** Section colours: tokens.css (--color-section-*). */
export const SECTION_COLOURS: Record<Section['color'], { line: string; fill: string }> = {
  lime: { line: 'var(--color-section-lime)', fill: 'var(--color-section-lime-soft)' },
  blue: { line: 'var(--color-section-blue)', fill: 'var(--color-section-blue-soft)' },
  violet: { line: 'var(--color-section-violet)', fill: 'var(--color-section-violet-soft)' },
  orange: { line: 'var(--color-section-orange)', fill: 'var(--color-section-orange-soft)' },
  gray: { line: 'var(--color-section-gray)', fill: 'var(--color-section-gray-soft)' },
};

const ZOOM_STEP = 1.25;
/** The zoom levels the dock's menu offers, besides Fit all. */
const ZOOM_CHOICES = [0.5, 0.75, 1, 1.5] as const;
const DOCK_ICON =
  'grid h-10 w-10 place-items-center rounded-pill text-muted hover:bg-surface-muted hover:text-text';
const DOCK_MENU_ITEM =
  'flex h-10 cursor-pointer items-center rounded-row px-3 text-sm outline-none data-[highlighted]:bg-surface-muted';
const KEY_PAN = 80;
const MAP_SIZE = { width: 200, height: 128 };
/** What a pane's centre goes to on the cell under the middle of the screen. */
export type CentreCell = () => { x: number; y: number } | undefined;

export interface BoardViewProps {
  canvasId: string;
  cellHeight: number;
  /** Positions (with size bounds) and the instances they place, local edits applied. */
  items: readonly GridItem[];
  instances: readonly Instance[];
  sections: readonly Section[];
  editing: boolean;
  /** Under 768px: look around only (FR-03.11). */
  compact: boolean;
  boundsOf: (id: string) => SizeBounds | undefined;
  renderCard: (instance: Instance, size: FrameSize) => ReactNode;
  /** After a drop: the whole layout, and the sections when they changed. */
  onCommit: (items: GridItem[], sections?: Section[]) => void;
  /** Filled in with a function for the cell at the middle of the screen ("Add pane"). */
  centreRef: RefObject<CentreCell | null>;
  /** Edit: open the options of the one chosen pane (OQ-116). */
  onOptions?: ((instanceId: string) => void) | undefined;
  /** Filled in with "add a section in the middle of the screen", for the top bar's Edit tools. */
  sectionRef?: RefObject<(() => void) | null> | undefined;
}

type Gesture =
  | { kind: 'pan'; id: number; sx: number; sy: number; view: View; moved: boolean }
  | { kind: 'pinch'; distance: number; view: View; cx: number; cy: number }
  /** Board px of where it started, for the selection box (FR-03.12). */
  | { kind: 'select'; id: number; sx: number; sy: number; ax: number; ay: number }
  | {
      kind: 'move';
      id: number;
      target: string;
      sx: number;
      sy: number;
      start: Rect;
      /** Everything that moves with it: the chosen panes when it is one of them. */
      group: Map<string, Rect>;
      shift: boolean;
    }
  | { kind: 'resize'; id: number; target: string; sx: number; sy: number; start: Rect }
  | {
      kind: 'section-move' | 'section-resize';
      id: number;
      target: string;
      sx: number;
      sy: number;
      start: Rect;
    };

/** Where things are while a gesture runs: pane and section rects by id. */
interface Preview {
  panes: Map<string, Rect>;
  sections: Map<string, Rect>;
  ok: boolean;
}

const NONE: ReadonlySet<string> = new Set();

const rectOf = (r: Rect): Rect => ({ x: r.x, y: r.y, w: r.w, h: r.h });

function useElementSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect;
      if (box !== undefined)
        setSize({ width: Math.floor(box.width), height: Math.floor(box.height) });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return size;
}

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function BoardView(props: BoardViewProps) {
  const { canvasId, cellHeight, items, instances, sections, editing, compact, sectionRef } = props;
  const { boundsOf, renderCard, onCommit, centreRef } = props;
  const box = useRef<HTMLDivElement>(null);
  const size = useElementSize(box);
  const [view, setView] = useState<View | null>(null);
  const viewRef = useRef<View | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [sectionId, setSectionId] = useState<string>();
  const [notice, setNotice] = useState('');
  /** The chosen panes in Edit (FR-03.12); ids of panes that are gone are ignored. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(NONE);
  const [marquee, setMarquee] = useState<{ a: [number, number]; b: [number, number] } | null>(null);

  const rects = items.map(rectOf);
  const chosen: ReadonlySet<string> = editing
    ? new Set(items.filter((i) => picked.has(i.i)).map((i) => i.i))
    : NONE;
  const pick = (id: string, add: boolean) => {
    setPicked((now) => {
      if (!add) return new Set([id]);
      const next = new Set([...now].filter((p) => items.some((i) => i.i === p)));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // First view, once the board has a size: the one remembered on this device, else everything
  // on screen. Set while rendering (not in an effect), so the first paint already has it.
  // A phone starts at the first pane, large enough to read (OQ-116, screen 9): fitting everything
  // leaves each pane a few pixels wide. A view remembered from before that only counts there if
  // its panes run.
  if (view === null && size.width > 0) {
    const remembered = loadView(storage(), canvasId);
    if (compact)
      setView(
        remembered !== undefined && remembered.z >= BOARD.lightZoom
          ? remembered
          : firstPaneView(rects, cellHeight),
      );
    else setView(remembered ?? fitView(rects, cellHeight, size));
  }

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  // Remember the view a moment after it stops changing.
  useEffect(() => {
    if (view === null) return undefined;
    const timer = setTimeout(() => {
      saveView(storage(), canvasId, view);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [view, canvasId]);

  useEffect(() => {
    centreRef.current = () => {
      const v = viewRef.current;
      if (v === null) return undefined;
      const c = centreCell(v, size, cellHeight);
      return { x: Math.round(c.x), y: Math.round(c.y) };
    };
    return () => {
      centreRef.current = null;
    };
  }, [centreRef, size, cellHeight]);

  // "+ Section" is in the top bar's Edit tools (OQ-116, screen 9): it adds one in the middle of
  // what is on screen, and opens it to be named.
  useEffect(() => {
    if (sectionRef === undefined) return undefined;
    sectionRef.current = () => {
      const v = viewRef.current;
      if (v === null || sections.length >= BOARD.maxSections) return;
      const c = centreCell(v, size, cellHeight);
      const colours = BOARD.sectionColors;
      const section: Section = {
        // The browser's Web Crypto (not Node's): a fresh id for the new section.
        id: window.crypto.randomUUID(),
        name: `Section ${String(sections.length + 1)}`,
        color: colours[sections.length % colours.length] ?? 'gray',
        x: Math.round(c.x - 4),
        y: Math.round(c.y - 3),
        w: 8,
        h: 6,
      };
      onCommit([...items], [...sections, section]);
      setSectionId(section.id);
    };
    return () => {
      sectionRef.current = null;
    };
  }, [sectionRef, sections, items, size, cellHeight, onCommit]);

  // Ctrl/⌘ + scroll (and a trackpad pinch, which browsers send as one) zooms at the pointer;
  // plain scroll pans. A listener of our own: React's wheel handlers can't preventDefault.
  useEffect(() => {
    const element = box.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent) => {
      const v = viewRef.current;
      if (v === null) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const at = element.getBoundingClientRect();
        const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0025));
        setView(zoomAt(v, v.z * factor, event.clientX - at.left, event.clientY - at.top));
      } else {
        const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
        const dy = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY;
        setView({ ...v, x: v.x - dx, y: v.y - dy });
      }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, []);

  // Hold Space to move around over panes too (their frames would take the pointer otherwise).
  useEffect(() => {
    const down = (event: globalThis.KeyboardEvent) => {
      if (event.code === 'Space' && !event.repeat && !isEditable(event.target)) {
        const inside = box.current?.contains(document.activeElement) ?? false;
        if (!inside && document.activeElement !== document.body) return;
        event.preventDefault();
        setSpaceHeld(true);
      }
    };
    const up = (event: globalThis.KeyboardEvent) => {
      if (event.code === 'Space') setSpaceHeld(false);
    };
    const blur = () => {
      setSpaceHeld(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  if (view === null)
    return <div ref={box} className="relative h-full min-h-80 flex-1" data-testid="board" />;

  const zoomBy = (factor: number) => {
    setView(zoomAt(view, view.z * factor, size.width / 2, size.height / 2));
  };
  const fitAll = () => {
    setView(fitView(rects, cellHeight, size));
  };
  const goTo = (rect: Rect) => {
    const fit = fitView([rect], cellHeight, size);
    setView(centreOn(rect, cellHeight, size, Math.min(1, fit.z)));
  };

  const sectionMoves = (section: Rect, start: Rect, step: { x: number; y: number }) => {
    const panes = new Map<string, Rect>();
    for (const item of insideSection(start, items))
      panes.set(item.i, { ...rectOf(item), x: item.x + step.x, y: item.y + step.y });
    return { panes, section };
  };

  const startGesture = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a !== undefined && b !== undefined) {
        const at = event.currentTarget.getBoundingClientRect();
        gesture.current = {
          kind: 'pinch',
          distance: Math.hypot(a.x - b.x, a.y - b.y),
          view,
          cx: (a.x + b.x) / 2 - at.left,
          cy: (a.y + b.y) / 2 - at.top,
        };
      }
      return;
    }
    if (event.button !== 0 && event.button !== 1) return;
    const base = { id: event.pointerId, sx: event.clientX, sy: event.clientY };
    const handle =
      spaceHeld || event.button === 1 ? null : target.closest<HTMLElement>('[data-board-handle]');
    // A pane's own grip (the card's title bar handle, as on a dashboard) moves it.
    const grip =
      spaceHeld || event.button === 1
        ? null
        : target.closest('.dp-drag-handle')?.closest<HTMLElement>('[data-pane-box]');
    const named =
      handle?.dataset['boardHandle'] ??
      (grip?.dataset['paneBox'] === undefined ? undefined : `move:${grip.dataset['paneBox']}`);
    if (editing && named !== undefined) {
      const [kind, id] = named.split(':');
      const source =
        kind === 'move' || kind === 'resize'
          ? items.find((i) => i.i === id)
          : sections.find((s) => s.id === id);
      if (source === undefined || id === undefined) return;
      if (kind === 'section-move' || kind === 'section-resize') setSectionId(id);
      if (kind === 'move') {
        const together = chosen.has(id) && chosen.size > 1 ? [...chosen] : [id];
        const group = new Map(
          items.filter((i) => together.includes(i.i)).map((i) => [i.i, rectOf(i)] as const),
        );
        gesture.current = {
          kind: 'move',
          target: id,
          start: rectOf(source),
          group,
          shift: event.shiftKey,
          ...base,
        };
      } else {
        gesture.current = {
          kind: kind as 'resize' | 'section-move' | 'section-resize',
          target: id,
          start: rectOf(source),
          ...base,
        };
      }
    } else if (
      spaceHeld ||
      event.button === 1 ||
      target.closest('[data-pane-box], [data-board-control]') === null
    ) {
      if (editing && event.shiftKey && !spaceHeld && event.button === 0) {
        // Shift + drag on empty space: a selection box (FR-03.12).
        const at = event.currentTarget.getBoundingClientRect();
        const ax = event.clientX - at.left;
        const ay = event.clientY - at.top;
        gesture.current = { kind: 'select', ax, ay, ...base };
        setMarquee({ a: [ax, ay], b: [ax, ay] });
      } else {
        gesture.current = { kind: 'pan', view, moved: false, ...base };
        setPanning(true);
      }
    } else {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveGesture = (event: PointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(event.pointerId))
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (g === null) return;
    if (g.kind === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (a === undefined || b === undefined || g.distance === 0) return;
      const ratio = Math.hypot(a.x - b.x, a.y - b.y) / g.distance;
      setView(zoomAt(g.view, g.view.z * ratio, g.cx, g.cy));
      return;
    }
    if (event.pointerId !== g.id) return;
    const dx = event.clientX - g.sx;
    const dy = event.clientY - g.sy;
    if (g.kind === 'pan') {
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
      return;
    }
    if (g.kind === 'select') {
      setMarquee({ a: [g.ax, g.ay], b: [g.ax + dx, g.ay + dy] });
      return;
    }
    const step = cellsMoved(dx, dy, view.z, cellHeight);
    if (g.kind === 'move') {
      const panes = new Map<string, Rect>();
      for (const [id, r] of g.group) panes.set(id, { ...r, x: r.x + step.x, y: r.y + step.y });
      const next = items.map((i) => ({ ...rectOf(i), i: i.i, ...panes.get(i.i) }));
      setPreview({ panes, sections: new Map(), ok: !anyOverlap(next) });
      return;
    }
    if (g.kind === 'resize') {
      const rect = resized(g.start, dx, dy, view.z, cellHeight, boundsOf(g.target));
      setPreview({
        panes: new Map([[g.target, rect]]),
        sections: new Map(),
        ok: !collides(items, g.target, rect),
      });
      return;
    }
    if (g.kind === 'section-move') {
      const section = { ...g.start, x: g.start.x + step.x, y: g.start.y + step.y };
      const moved = sectionMoves(section, g.start, step);
      const next = items.map((i) => ({ ...rectOf(i), i: i.i, ...moved.panes.get(i.i) }));
      setPreview({
        panes: moved.panes,
        sections: new Map([[g.target, section]]),
        ok: [...moved.panes.keys()].every(
          (id) => !collides(next, id, next.find((n) => n.i === id) ?? g.start),
        ),
      });
      return;
    }
    const section = {
      ...g.start,
      w: Math.max(2, g.start.w + step.x),
      h: Math.max(2, g.start.h + step.y),
    };
    setPreview({ panes: new Map(), sections: new Map([[g.target, section]]), ok: true });
  };

  const endGesture = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const g = gesture.current;
    if (g === null) return;
    if (g.kind === 'pinch') {
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    if (event.pointerId !== g.id) return;
    gesture.current = null;
    setPanning(false);
    const result = preview;
    setPreview(null);
    if (g.kind === 'select') {
      const at = event.currentTarget.getBoundingClientRect();
      const ids = inMarquee(
        items,
        view,
        cellHeight,
        { x: g.ax, y: g.ay },
        {
          x: event.clientX - at.left,
          y: event.clientY - at.top,
        },
      );
      setMarquee(null);
      setPicked((now) => new Set([...now, ...ids]));
      return;
    }
    // A click on empty space in Edit (no drag) lets go of the chosen panes.
    if (g.kind === 'pan') {
      if (!g.moved && editing) setPicked(NONE);
      return;
    }
    // A press on a pane that didn't move it: choose it (Shift adds or removes it).
    const step = cellsMoved(event.clientX - g.sx, event.clientY - g.sy, view.z, cellHeight);
    if (g.kind === 'move' && step.x === 0 && step.y === 0) {
      pick(g.target, g.shift);
      return;
    }
    if (result === null) return;
    if (!result.ok) {
      setNotice('That spot overlaps another pane, so nothing moved.');
      return;
    }
    const changed = (a: Rect, b: Rect | undefined) =>
      b !== undefined && (a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h);
    const nextItems = items.map((item) => {
      const at = result.panes.get(item.i);
      return at === undefined ? item : { ...item, ...at };
    });
    const sectionChanged = sections.some((s) => changed(s, result.sections.get(s.id)));
    const panesChanged = items.some((i) => changed(i, result.panes.get(i.i)));
    if (sectionChanged)
      onCommit(
        nextItems,
        sections.map((s) => {
          const at = result.sections.get(s.id);
          return at === undefined ? s : { ...s, ...at };
        }),
      );
    else if (panesChanged) onCommit(nextItems);
    setNotice('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const step = event.shiftKey ? KEY_PAN * 4 : KEY_PAN;
    const pan = (x: number, y: number) => {
      setView({ ...view, x: view.x + x, y: view.y + y });
    };
    const keys: Record<string, () => void> = {
      ArrowLeft: () => {
        pan(step, 0);
      },
      ArrowRight: () => {
        pan(-step, 0);
      },
      ArrowUp: () => {
        pan(0, step);
      },
      ArrowDown: () => {
        pan(0, -step);
      },
      '+': () => {
        zoomBy(ZOOM_STEP);
      },
      '=': () => {
        zoomBy(ZOOM_STEP);
      },
      '-': () => {
        zoomBy(1 / ZOOM_STEP);
      },
      '0': () => {
        setView(zoomAt(view, 1, size.width / 2, size.height / 2));
      },
      '1': fitAll,
      Escape: () => {
        setPicked(NONE);
      },
    };
    const action = keys[event.key];
    if (action !== undefined) {
      event.preventDefault();
      action();
    }
  };

  const changeSection = (id: string, patch: Partial<Section>) => {
    onCommit(
      [...items],
      sections.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    );
  };
  /** Align, Make a section, Zoom to them (FR-03.12). */
  const chosenItems = items.filter((i) => chosen.has(i.i));
  const align = (edge: 'top' | 'left') => {
    const next = aligned(items, chosen, edge);
    if (anyOverlap(next)) {
      setNotice('Lining them up would overlap a pane, so nothing moved.');
      return;
    }
    setNotice('');
    onCommit(next);
  };
  const sectionFromChosen = () => {
    const around = sectionAround(chosenItems);
    if (around === undefined || sections.length >= BOARD.maxSections) return;
    const colours = BOARD.sectionColors;
    const section: Section = {
      id: window.crypto.randomUUID(),
      name: `Section ${String(sections.length + 1)}`,
      color: colours[sections.length % colours.length] ?? 'gray',
      ...around,
    };
    onCommit([...items], [...sections, section]);
    setSectionId(section.id);
  };
  const zoomToChosen = () => {
    setView(fitView(chosenItems.map(rectOf), cellHeight, size));
  };

  const removeSection = (id: string) => {
    onCommit(
      [...items],
      sections.filter((s) => s.id !== id),
    );
    setSectionId(undefined);
  };

  const dims = boardDims(cellHeight);
  const light = view.z < BOARD.lightZoom;
  const labelScale = Math.min(4, Math.max(1, 1 / view.z));
  const selectedSection = editing ? sections.find((s) => s.id === sectionId) : undefined;
  const map = mapGeometry(rects, cellHeight, view, size, MAP_SIZE);
  const zoomLabel = `${String(Math.round(view.z * 100))}%`;

  return (
    <div
      ref={box}
      tabIndex={0}
      role="region"
      aria-label="Board"
      aria-describedby={`board-help-${canvasId}`}
      data-testid="board"
      data-zoom={view.z.toFixed(2)}
      className={cx(
        'relative h-full min-h-80 flex-1 touch-none overflow-hidden outline-none select-none',
        'focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset',
        panning ? 'cursor-grabbing' : 'cursor-grab',
        (panning || preview !== null) && '[&_iframe]:pointer-events-none',
      )}
      style={boardDots(view, cellHeight, editing)}
      onPointerDown={startGesture}
      onPointerMove={moveGesture}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onKeyDown={onKeyDown}
    >
      <p id={`board-help-${canvasId}`} className="sr-only">
        Arrow keys move around, plus and minus zoom, 0 shows 100%, 1 fits every pane. The Panes list
        goes to any pane.
      </p>
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          transform: `translate(${String(view.x)}px, ${String(view.y)}px) scale(${String(view.z)})`,
        }}
      >
        {sections.map((section) => {
          const at = preview?.sections.get(section.id) ?? section;
          const px = worldBox(at, cellHeight);
          const colour = SECTION_COLOURS[section.color];
          return (
            <div
              key={section.id}
              data-section={section.id}
              className="absolute rounded-[28px] border-2 border-dashed"
              style={{
                left: px.left,
                top: px.top,
                width: px.width,
                height: px.height,
                borderColor: colour.line,
                background: colour.fill,
              }}
            >
              <div
                className="absolute bottom-full left-4 mb-1 origin-bottom-left"
                style={{ transform: `scale(${String(labelScale)})` }}
              >
                {editing ? (
                  <button
                    type="button"
                    data-board-handle={`section-move:${section.id}`}
                    data-board-control
                    onClick={() => {
                      setSectionId(section.id);
                    }}
                    className={cx(
                      // Ink on the section's colour in both themes (OQ-152): the colour does not change.
                      'cursor-move rounded-pill px-3 py-1 text-[13px] font-extrabold whitespace-nowrap text-on-accent',
                      section.id === sectionId && 'ring-2 ring-text',
                    )}
                    style={{ background: colour.line }}
                    aria-label={`Section ${section.name}: drag to move it with its panes`}
                  >
                    {section.name}
                  </button>
                ) : (
                  <span
                    className="rounded-pill px-3 py-1 text-[13px] font-extrabold whitespace-nowrap text-on-accent"
                    style={{ background: colour.line }}
                  >
                    {section.name}
                  </span>
                )}
              </div>
              {editing && (
                <span
                  data-board-handle={`section-resize:${section.id}`}
                  aria-hidden="true"
                  className="absolute -right-2 -bottom-2 h-4 w-4 cursor-se-resize rounded-sm border-2 border-text bg-surface"
                />
              )}
            </div>
          );
        })}
        {instances.map((instance) => {
          const at = preview?.panes.get(instance.id) ?? rectOf(instance);
          const px = worldBox(at, cellHeight);
          const look = paneLook(view, size, at, cellHeight);
          const moving = preview?.panes.has(instance.id) ?? false;
          const isChosen = chosen.has(instance.id);
          return (
            <div
              key={instance.id}
              data-pane-box={instance.id}
              data-look={look}
              data-chosen={isChosen ? '' : undefined}
              onClickCapture={(event) => {
                // Shift + click a running pane in Edit: add it to (or take it from) the chosen.
                if (!editing || look !== 'live') return;
                if (event.shiftKey) {
                  event.preventDefault();
                  event.stopPropagation();
                  pick(instance.id, true);
                } else {
                  pick(instance.id, false);
                }
              }}
              className={cx(
                'absolute',
                moving && 'z-10',
                moving && preview?.ok === false && '[&_article]:ring-2 [&_article]:ring-danger',
              )}
              style={{ left: px.left, top: px.top, width: px.width, height: px.height }}
            >
              {look === 'live' ? (
                renderCard(instance, frameSize(instance, dims))
              ) : (
                <div className="h-full p-1.5">
                  <button
                    type="button"
                    data-board-control
                    // Edit: a light card moves by dragging it, and a press chooses it (FR-03.12).
                    {...(editing ? { 'data-board-handle': `move:${instance.id}` } : {})}
                    onClick={() => {
                      if (!editing) goTo(rectOf(instance));
                    }}
                    onKeyDown={(event) => {
                      if (editing && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        pick(instance.id, event.shiftKey);
                      }
                    }}
                    className={cx(
                      'flex h-full w-full items-center justify-center overflow-hidden rounded-pane bg-surface px-3 text-center font-extrabold text-text shadow-card',
                      editing && 'cursor-move',
                    )}
                    style={{ fontSize: Math.min(64, 14 / view.z) }}
                    aria-label={
                      editing
                        ? `${instance.paneName}: drag to move, press to choose`
                        : `${instance.paneName}: go to it`
                    }
                    aria-pressed={editing ? isChosen : undefined}
                  >
                    <span className="line-clamp-2">{instance.paneName}</span>
                  </button>
                </div>
              )}
              {editing && look === 'live' && (
                <span
                  data-board-handle={`resize:${instance.id}`}
                  aria-hidden="true"
                  title="Drag to resize"
                  className="absolute right-0 bottom-0 h-4 w-4 cursor-se-resize rounded-sm border-2 border-text bg-surface"
                />
              )}
              {isChosen && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0.5 rounded-pane ring-[3px] ring-focus"
                  style={{ ['--tw-ring-offset-width' as string]: '0px' }}
                />
              )}
              {moving && (
                <span className="absolute top-2 left-2 z-20 rounded-pill bg-text px-2 py-0.5 text-xs font-medium text-surface">
                  {at.w} × {at.h}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {spaceHeld && <div className="absolute inset-0 z-30" aria-hidden="true" />}

      {marquee !== null && (
        <div
          aria-hidden="true"
          data-testid="board-marquee"
          className="pointer-events-none absolute z-20 rounded-sm border-2 border-text bg-accent/20"
          style={{
            left: Math.min(marquee.a[0], marquee.b[0]),
            top: Math.min(marquee.a[1], marquee.b[1]),
            width: Math.abs(marquee.a[0] - marquee.b[0]),
            height: Math.abs(marquee.a[1] - marquee.b[1]),
          }}
        />
      )}

      {editing && chosen.size > 0 && (
        <div
          role="toolbar"
          aria-label="Chosen panes"
          data-board-control
          className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 flex-wrap items-center gap-1 rounded-pill bg-text p-1 text-on-dark shadow-card"
        >
          <span role="status" className="px-3 text-[13px] font-bold">
            {chosen.size} chosen
          </span>
          {chosen.size === 1 && props.onOptions !== undefined && (
            <button
              type="button"
              onClick={() => {
                const [id] = [...chosen];
                if (id !== undefined) props.onOptions?.(id);
              }}
              className="min-h-10 rounded-pill px-3 text-[13px] font-bold hover:bg-on-dark/15"
            >
              Options
            </button>
          )}
          {(
            [
              [
                'Align tops',
                () => {
                  align('top');
                },
                chosen.size < 2,
              ],
              [
                'Align left edges',
                () => {
                  align('left');
                },
                chosen.size < 2,
              ],
              ['Make a section', sectionFromChosen, sections.length >= BOARD.maxSections],
            ] as const
          ).map(([label, run, off]) => (
            <button
              key={label}
              type="button"
              onClick={run}
              disabled={off}
              className="min-h-10 rounded-pill px-3 text-[13px] font-bold hover:bg-on-dark/15 disabled:opacity-45"
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={zoomToChosen}
            className="min-h-10 rounded-pill bg-accent px-3 text-[13px] font-bold text-on-accent"
          >
            Zoom to them
          </button>
          <button
            type="button"
            aria-label="Let go of the chosen panes"
            title="Let go"
            onClick={() => {
              setPicked(NONE);
            }}
            className="inline-flex h-10 w-10 items-center justify-center rounded-pill hover:bg-on-dark/15"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {instances.length === 0 && sections.length === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
          <div className="max-w-sm rounded-card bg-surface p-5 text-center shadow-card">
            <p className="font-bold">This board is empty.</p>
            <p className="mt-1 text-sm text-muted">
              Add a pane and it lands in the middle of the screen. Drag empty space to move around;
              Ctrl + scroll or pinch to zoom.
            </p>
          </div>
        </div>
      )}

      {light && instances.length > 0 && (
        <p className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-pill bg-text/90 px-3 py-1.5 text-xs text-on-dark">
          Zoomed out: panes rest and don’t refresh. Zoom in to use them.
        </p>
      )}

      <p
        role="status"
        className={
          notice === ''
            ? 'sr-only'
            : 'absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-pill bg-danger px-3 py-1.5 text-xs text-on-danger'
        }
      >
        {notice}
      </p>

      {selectedSection !== undefined && (
        <div data-board-control className="absolute top-3 left-3 z-20 flex flex-wrap gap-2">
          <SectionEditor
            key={selectedSection.id}
            section={selectedSection}
            onChange={(patch) => {
              changeSection(selectedSection.id, patch);
            }}
            onRemove={() => {
              removeSection(selectedSection.id);
            }}
            onClose={() => {
              setSectionId(undefined);
            }}
          />
        </div>
      )}

      {/* One dock (OQ-116, screen 9): in the bottom-right corner, or the bottom centre on a
          phone. The panes list and the map open above it, one at a time; the map stays closed
          until asked for. */}
      <div
        data-board-control
        className={cx(
          'absolute bottom-3 z-20 flex flex-col gap-2',
          compact ? 'left-1/2 -translate-x-1/2 items-center' : 'right-3 items-end',
        )}
      >
        {!compact && listOpen && (
          <PaneList
            id={`board-list-${canvasId}`}
            instances={instances}
            sections={sections}
            {...(editing
              ? {
                  chosen,
                  onChoose: (paneId: string) => {
                    pick(paneId, true);
                  },
                }
              : {})}
            onGo={(rect) => {
              goTo(rect);
            }}
            onClose={() => {
              setListOpen(false);
              box.current?.focus();
            }}
          />
        )}
        {!compact && mapOpen && instances.length > 0 && (
          <button
            type="button"
            aria-label="Map of the board: choose a spot to go there"
            className="relative overflow-hidden rounded-control border border-border bg-surface shadow-card"
            style={{ width: MAP_SIZE.width, height: MAP_SIZE.height }}
            onClick={(event) => {
              const at = event.currentTarget.getBoundingClientRect();
              setView(
                viewFromMap(map, event.clientX - at.left, event.clientY - at.top, view, size),
              );
            }}
          >
            {map.boxes.map((b, n) => (
              <span
                key={items[n]?.i ?? n}
                className="absolute rounded-[2px] bg-grid-dot"
                style={{ left: b.left, top: b.top, width: b.width, height: b.height }}
              />
            ))}
            <span
              className="absolute rounded-[3px] border-2 border-text bg-text/5"
              style={{
                left: map.view.left,
                top: map.view.top,
                width: map.view.width,
                height: map.view.height,
              }}
            />
          </button>
        )}
        <div className="flex items-center gap-0.5 rounded-pill bg-surface p-1 shadow-card">
          {!compact && (
            <>
              <button
                type="button"
                aria-label="Panes"
                title="Panes on this board"
                aria-expanded={listOpen}
                aria-controls={`board-list-${canvasId}`}
                onClick={() => {
                  setMapOpen(false);
                  setListOpen((open) => !open);
                }}
                className={cx(DOCK_ICON, listOpen && 'bg-surface-muted text-text')}
              >
                <Icon name="list" size={18} strokeWidth={1.9} />
              </button>
              <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
            </>
          )}
          <IconButton
            label="Zoom out"
            icon="minus"
            onClick={() => {
              zoomBy(1 / ZOOM_STEP);
            }}
            disabled={view.z <= BOARD.minZoom}
          />
          <M.Root>
            <M.Trigger
              aria-label={`Zoom ${zoomLabel}: choose another`}
              className="flex h-10 min-w-[68px] items-center justify-center gap-1 rounded-pill bg-surface-muted px-2.5 text-[13px] font-bold"
            >
              {zoomLabel}
            </M.Trigger>
            <M.Portal>
              <M.Content
                side="top"
                align="center"
                sideOffset={8}
                className="z-50 flex min-w-36 flex-col rounded-control border border-border bg-surface p-1.5 shadow-overlay"
              >
                {ZOOM_CHOICES.map((z) => (
                  <M.Item
                    key={z}
                    className={DOCK_MENU_ITEM}
                    onSelect={() => {
                      setView(zoomAt(view, z, size.width / 2, size.height / 2));
                    }}
                  >
                    {Math.round(z * 100)}%
                  </M.Item>
                ))}
                <M.Separator className="mx-2 my-1 h-px bg-border" />
                <M.Item className={DOCK_MENU_ITEM} onSelect={fitAll}>
                  Fit all
                </M.Item>
              </M.Content>
            </M.Portal>
          </M.Root>
          <IconButton
            label="Zoom in"
            icon="plus"
            onClick={() => {
              zoomBy(ZOOM_STEP);
            }}
            disabled={view.z >= BOARD.maxZoom}
          />
          <button
            type="button"
            onClick={fitAll}
            className="h-10 rounded-pill px-3 text-[13px] font-bold whitespace-nowrap hover:bg-surface-muted"
          >
            Fit all
          </button>
          {!compact && instances.length > 0 && (
            <button
              type="button"
              aria-pressed={mapOpen}
              onClick={() => {
                setListOpen(false);
                setMapOpen((open) => !open);
              }}
              className={cx(
                'h-10 rounded-pill px-3 text-[13px] font-bold hover:bg-surface-muted',
                mapOpen && 'bg-surface-muted',
              )}
            >
              Map
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** FR-03.8: every pane, grouped by the section it sits in, each one a way to go to it. */
function PaneList({
  id,
  instances,
  sections,
  chosen,
  onChoose,
  onGo,
  onClose,
}: {
  id: string;
  instances: readonly Instance[];
  sections: readonly Section[];
  /** Edit: a checkbox per pane to choose it (FR-03.12, keyboard and screen readers). */
  chosen?: ReadonlySet<string>;
  onChoose?: (id: string) => void;
  onGo: (rect: Rect) => void;
  onClose: () => void;
}) {
  const ordered = readingOrder(instances);
  const groups = sections.map((s) => ({ name: s.name, panes: insideSection(s, ordered) }));
  const grouped = new Set(groups.flatMap((g) => g.panes.map((p) => p.id)));
  const rest = ordered.filter((p) => !grouped.has(p.id));
  if (rest.length > 0)
    groups.push({ name: groups.length > 0 ? 'Elsewhere' : 'All panes', panes: rest });
  return (
    <nav
      id={id}
      aria-label="Panes on this board"
      className="flex max-h-[min(60vh,480px)] w-64 flex-col gap-1 overflow-y-auto rounded-card bg-surface p-3 shadow-card"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      {instances.length === 0 && <p className="text-sm text-muted">No panes yet.</p>}
      {groups
        .filter((g) => g.panes.length > 0)
        .map((group) => (
          <div key={group.name} className="flex flex-col gap-1">
            <p className="mt-1 text-xs font-bold text-muted">{group.name}</p>
            {group.panes.map((pane) => (
              <div key={pane.id} className="flex items-center gap-2">
                {chosen !== undefined && onChoose !== undefined && (
                  <input
                    type="checkbox"
                    aria-label={`Choose ${pane.paneName}`}
                    checked={chosen.has(pane.id)}
                    onChange={() => {
                      onChoose(pane.id);
                    }}
                    className="h-5 w-5 shrink-0 accent-text"
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    onGo(rectOf(pane));
                  }}
                  className="min-h-10 min-w-0 flex-1 truncate rounded-control bg-surface-muted px-3 text-left text-[13px] font-semibold hover:bg-border"
                >
                  {pane.paneName}
                </button>
              </div>
            ))}
          </div>
        ))}
    </nav>
  );
}

/** The selected section: its name, colour, and Delete (FR-03.10). */
function SectionEditor({
  section,
  onChange,
  onRemove,
  onClose,
}: {
  section: Section;
  onChange: (patch: Partial<Section>) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(section.name);
  const commitName = () => {
    const trimmed = name.trim();
    if (trimmed !== '' && trimmed !== section.name) onChange({ name: trimmed });
    else setName(section.name);
  };
  return (
    <div
      role="group"
      aria-label="Section"
      className="flex flex-wrap items-center gap-2 rounded-pill bg-surface py-1 pr-1 pl-3 shadow-card"
    >
      <label className="flex items-center gap-2 text-[13px] font-bold">
        Name
        <input
          value={name}
          maxLength={BOARD.maxSectionNameLength}
          onChange={(e) => {
            setName(e.target.value);
          }}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitName();
          }}
          className="h-8 w-36 rounded-control border border-border-strong px-2 font-semibold"
        />
      </label>
      <div role="radiogroup" aria-label="Colour" className="flex gap-1">
        {BOARD.sectionColors.map((colour) => (
          <button
            key={colour}
            type="button"
            role="radio"
            aria-checked={section.color === colour}
            aria-label={colour}
            onClick={() => {
              onChange({ color: colour });
            }}
            className={cx(
              'h-7 w-7 rounded-pill border-2',
              section.color === colour ? 'border-text' : 'border-transparent',
            )}
            style={{ background: SECTION_COLOURS[colour].line }}
          />
        ))}
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="h-8 rounded-pill px-3 text-[13px] font-bold text-danger hover:bg-danger-soft"
      >
        Delete
      </button>
      <IconButton label="Done" icon="check" size="sm" onClick={onClose} />
    </div>
  );
}
