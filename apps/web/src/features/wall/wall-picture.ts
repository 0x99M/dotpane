// A picture of the public canvas (FR-21.9): today's wall as it is, the same with one pane sharp
// and the others blurred, or that pane alone. Each pane's own PNG (drawn in its frame,
// FrameHost.snapshot) is laid where the wall has it. Everything happens in the browser; the
// picture is never uploaded.
import { WALL, wallPx } from '@dotpane/shared';

export const WALL_PICTURE_KINDS = ['wall', 'focus', 'alone'] as const;
export type WallPictureKind = (typeof WALL_PICTURE_KINDS)[number];

export const WALL_PICTURE_SHAPES = {
  wall: { label: 'As the wall' },
  square: { label: 'Square', width: 1080, height: 1080 },
  tall: { label: 'Tall, for stories', width: 1080, height: 1920 },
} as const;
export type WallPictureShape = keyof typeof WALL_PICTURE_SHAPES;

export interface WallPicturePlacement {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WallPictureLayout {
  width: number;
  height: number;
  /** Where each pane goes, in picture px, and whether it is blurred. */
  panes: {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    radius: number;
    blurred: boolean;
    ring: boolean;
  }[];
  /** The line under the panes: its baseline and text size. */
  caption: { x: number; right: number; y: number; size: number };
  /** Picture px for one CSS px of the wall: the dots and the blur scale with it. */
  scale: number;
}

const MARGIN = 40;
const CAPTION = 64;

/**
 * Where everything goes. `wall` and `focus` show every pane at its place; `alone` shows the
 * focused pane only, at twice its size. A fixed shape (square, tall) fits the content to its
 * width and centres it; "as the wall" is as large as the content needs.
 */
export function layoutWallPicture(
  placements: readonly WallPicturePlacement[],
  kind: WallPictureKind,
  shape: WallPictureShape,
  focusId: string | undefined,
): WallPictureLayout {
  const focus = placements.find((p) => p.id === focusId);
  const shown = kind === 'alone' ? (focus === undefined ? [] : [focus]) : placements;
  // The content's own size, in CSS px of the wall (twice that for a pane alone).
  const zoom = kind === 'alone' ? 2 : 1;
  const left = kind === 'alone' ? (focus?.x ?? 0) : 0;
  const top = kind === 'alone' ? (focus?.y ?? 0) : 0;
  const cols = kind === 'alone' ? (focus?.w ?? 1) : WALL.cols;
  const rows =
    kind === 'alone' ? (focus?.h ?? 1) : Math.max(1, ...placements.map((p) => p.y + p.h));
  const contentW = wallPx(cols) * zoom;
  const contentH = wallPx(rows) * zoom;
  const fixed = shape === 'wall' ? undefined : WALL_PICTURE_SHAPES[shape];
  const width = fixed?.width ?? contentW + 2 * MARGIN;
  const fit = Math.min(1, (width - 2 * MARGIN) / contentW);
  const height = fixed?.height ?? Math.round(contentH * fit) + 2 * MARGIN + CAPTION;
  const scale = Math.min(fit, (height - 2 * MARGIN - CAPTION) / contentH) * zoom;
  const originX = (width - (contentW / zoom) * scale) / 2;
  const originY = (height - CAPTION - (contentH / zoom) * scale) / 2;
  const pitch = WALL.cell + WALL.gap;
  return {
    width,
    height,
    scale,
    panes: shown.map((p) => ({
      id: p.id,
      x: originX + (p.x - left) * pitch * scale,
      y: originY + (p.y - top) * pitch * scale,
      width: wallPx(p.w) * scale,
      height: wallPx(p.h) * scale,
      radius: 20 * scale,
      blurred: kind === 'focus' && p.id !== focusId,
      ring: kind === 'focus' && p.id === focusId,
    })),
    caption: { x: MARGIN, right: width - MARGIN, y: height - 26, size: 22 },
  };
}

export interface WallPictureColors {
  background: string;
  dot: string;
  card: string;
  ink: string;
  muted: string;
  accent: string;
}

/** The picture's colours: app tokens (tokens.css), read when it is drawn. */
export function readWallColors(
  style: Pick<CSSStyleDeclaration, 'getPropertyValue'>,
): WallPictureColors {
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    background: token('--color-picture-dots-bg'),
    dot: token('--color-grid-dot'),
    card: token('--color-surface'),
    ink: token('--color-text'),
    muted: token('--color-muted'),
    accent: token('--color-accent'),
  };
}

function rounded(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * A pane out of focus: its picture drawn very small and stretched back, which blurs it in every
 * browser (canvas filters are not everywhere).
 */
function blurredCopy(image: CanvasImageSource, width: number, height: number): CanvasImageSource {
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(width / 18));
  small.height = Math.max(1, Math.round(height / 18));
  const ctx = small.getContext('2d');
  if (ctx === null) return image;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, small.width, small.height);
  return small;
}

export function paintWallPicture(
  ctx: CanvasRenderingContext2D,
  layout: WallPictureLayout,
  images: ReadonlyMap<string, CanvasImageSource>,
  options: { colors: WallPictureColors; font: string; left: string; right: string },
): void {
  const { colors } = options;
  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, layout.width, layout.height);
  // The dotted grid of a canvas, behind the panes.
  const step = 28 * Math.max(layout.scale, 0.5);
  ctx.fillStyle = colors.dot;
  for (let y = step / 2; y < layout.height; y += step)
    for (let x = step / 2; x < layout.width; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  for (const pane of layout.panes) {
    const image = images.get(pane.id);
    ctx.save();
    if (pane.ring) {
      ctx.fillStyle = colors.accent;
      rounded(ctx, pane.x - 5, pane.y - 5, pane.width + 10, pane.height + 10, pane.radius + 5);
      ctx.fill();
    }
    rounded(ctx, pane.x, pane.y, pane.width, pane.height, pane.radius);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.clip();
    if (image !== undefined) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (pane.blurred) {
        ctx.globalAlpha = 0.8;
        ctx.drawImage(
          blurredCopy(image, pane.width, pane.height),
          pane.x,
          pane.y,
          pane.width,
          pane.height,
        );
      } else ctx.drawImage(image, pane.x, pane.y, pane.width, pane.height);
    }
    ctx.restore();
  }
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${String(layout.caption.size)}px ${options.font}`;
  ctx.fillStyle = colors.muted;
  ctx.textAlign = 'left';
  ctx.fillText(options.left, layout.caption.x, layout.caption.y);
  ctx.fillStyle = colors.ink;
  ctx.textAlign = 'right';
  ctx.fillText(options.right, layout.caption.right, layout.caption.y);
}

/**
 * A phone shows the wall four cells wide: the day's panes in their order, one under the other at
 * their own shape, two small ones side by side.
 */
export function phoneRows<T extends { w: number }>(panes: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (const pane of panes) {
    const last = rows.at(-1);
    if (pane.w === 2 && last?.length === 1 && last[0]?.w === 2) last.push(pane);
    else rows.push([pane]);
  }
  return rows;
}

/** "9 h 12 min", "12 min", or "less than a minute". */
export function untilText(to: Date, now: Date): string {
  const minutes = Math.floor(Math.max(0, to.getTime() - now.getTime()) / 60_000);
  if (minutes < 1) return 'less than a minute';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0
    ? `${String(m)} min`
    : m === 0
      ? `${String(h)} h`
      : `${String(h)} h ${String(m)} min`;
}

/** The address's host, as a link's label; '' if it isn't one. */
export function linkHost(link: string): string {
  try {
    return new URL(link).host.replace(/^www\./u, '');
  } catch {
    return '';
  }
}
