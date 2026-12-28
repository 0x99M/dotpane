// A shared picture of a canvas or a pane (FR-16.1–16.4, OQ-100). Each pane's own PNG (drawn in its
// frame, FrameHost.snapshot) is laid on the grid at its cells, filling its card, on the
// chosen background, with the canvas name and the "Made with Dotpane" mark. Everything happens in
// the browser; the picture is never uploaded.

export const SHAPES = {
  wide: { label: 'Wide', width: 1600, height: 900 },
  square: { label: 'Square', width: 1080, height: 1080 },
  tall: { label: 'Tall', width: 1080, height: 1350 },
} as const;
export type Shape = keyof typeof SHAPES;

export const BACKGROUNDS = ['glow', 'dots', 'plain', 'night'] as const;
export type Background = (typeof BACKGROUNDS)[number];
export const BACKGROUND_LABEL: Record<Background, string> = {
  glow: 'Glow',
  dots: 'Dots',
  plain: 'Plain',
  night: 'Night',
};

/** The picture's colours: app tokens (tokens.css), read when it is drawn (`readPalette`). */
export const PALETTE_TOKENS = {
  ink: '--color-text',
  muted: '--color-muted',
  surface: '--color-surface',
  surfaceMuted: '--color-surface-muted',
  bg: '--color-bg',
  onDark: '--color-on-dark',
  onDarkMuted: '--color-on-dark-muted',
  night: '--color-picture-night',
  dotsBg: '--color-picture-dots-bg',
  dot: '--color-picture-dot',
  dotNight: '--color-picture-dot-night',
  lime: '--color-picture-glow-lime',
  limeClear: '--color-picture-glow-lime-clear',
  violet: '--color-picture-glow-violet',
  violetClear: '--color-picture-glow-violet-clear',
  blue: '--color-picture-glow-blue',
  blueClear: '--color-picture-glow-blue-clear',
  shadow: '--color-picture-shadow',
  pill: '--color-picture-pill',
  pillNight: '--color-picture-pill-night',
} as const;
export type Palette = Record<keyof typeof PALETTE_TOKENS, string>;

export function readPalette(style: Pick<CSSStyleDeclaration, 'getPropertyValue'>): Palette {
  const entries = Object.entries(PALETTE_TOKENS).map(([key, token]) => [
    key,
    style.getPropertyValue(token).trim(),
  ]);
  return Object.fromEntries(entries) as Palette;
}

export interface PicturePane {
  id: string;
  name: string;
  /** Cells on the canvas. */
  rect: { x: number; y: number; w: number; h: number };
  /** Left out: its space stays empty. */
  hidden: boolean;
  /** The pane's own picture, or undefined to draw a card with its name (FR-16.2). */
  image: CanvasImageSource | undefined;
}

export interface PictureOptions {
  shape: Shape;
  background: Background;
  /** The canvas name, or the pane's name for one pane; undefined: no heading. */
  heading: string | undefined;
  /** "by …" after the heading (FR-16.1, off by default). */
  byline: string | undefined;
  mark: boolean;
  /** Width ÷ height of one cell as the canvas shows it. */
  cellAspect: number;
  /** One cell's height on the live canvas, CSS px: the cards' chrome scales from it. */
  cellHeight: number;
  font: string;
  palette: Palette;
}

/** Live-app sizes in CSS px, scaled with the cards (PaneCard, tokens.css). */
const CARD = { radius: 20, inset: 6 };

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PictureLayout {
  width: number;
  height: number;
  /** Picture px per cell-height px of the live canvas (cards scale by this). */
  scale: number;
  heading: Box | undefined;
  mark: Box | undefined;
  cards: { id: string; box: Box }[];
}

/**
 * Where everything goes. The grid's box is every pane's cells, hidden ones too, so leaving a pane
 * out doesn't move the others; it is scaled to fit between the heading and the mark and centred.
 */
export function layoutPicture(
  panes: readonly PicturePane[],
  options: PictureOptions,
): PictureLayout {
  const { width, height } = SHAPES[options.shape];
  const pad = Math.round(width * 0.04);
  const headingH = options.heading === undefined ? 0 : Math.round(width * 0.045);
  const markH = options.mark ? Math.round(width * 0.03) : 0;
  const gap = Math.round(width * 0.02);
  const top = pad + (headingH > 0 ? headingH + gap : 0);
  const bottom = height - pad - (markH > 0 ? markH + gap : 0);
  const area = { x: pad, y: top, w: width - 2 * pad, h: Math.max(1, bottom - top) };

  // Cell units: one cell is `cellAspect` wide and 1 high, in "live cell heights".
  const minX = Math.min(...panes.map((p) => p.rect.x));
  const minY = Math.min(...panes.map((p) => p.rect.y));
  const maxX = Math.max(...panes.map((p) => p.rect.x + p.rect.w));
  const maxY = Math.max(...panes.map((p) => p.rect.y + p.rect.h));
  const gridW = Math.max(1, (maxX - minX) * options.cellAspect);
  const gridH = Math.max(1, maxY - minY);
  const unit = Math.min(area.w / gridW, area.h / gridH);
  const offsetX = area.x + (area.w - gridW * unit) / 2;
  const offsetY = area.y + (area.h - gridH * unit) / 2;

  const cards = panes
    .filter((p) => !p.hidden)
    .map((p) => ({
      id: p.id,
      box: {
        x: offsetX + (p.rect.x - minX) * options.cellAspect * unit,
        y: offsetY + (p.rect.y - minY) * unit,
        w: p.rect.w * options.cellAspect * unit,
        h: p.rect.h * unit,
      },
    }));
  return {
    width,
    height,
    scale: unit / options.cellHeight,
    heading: headingH > 0 ? { x: pad, y: pad, w: width - 2 * pad, h: headingH } : undefined,
    mark: markH > 0 ? { x: pad, y: height - pad - markH, w: width - 2 * pad, h: markH } : undefined,
    cards,
  };
}

function roundRect(ctx: CanvasRenderingContext2D, b: Box, r: number): void {
  ctx.beginPath();
  ctx.roundRect(b.x, b.y, b.w, b.h, r);
}

function dots(ctx: CanvasRenderingContext2D, w: number, h: number, color: string): void {
  const step = Math.round(w / 64);
  ctx.fillStyle = color;
  for (let y = step / 2; y < h; y += step)
    for (let x = step / 2; x < w; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1, w / 900), 0, Math.PI * 2);
      ctx.fill();
    }
}

function glow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  from: string,
  to: string,
) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, from);
  g.addColorStop(1, to);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  layout: PictureLayout,
  bg: Background,
  p: Palette,
) {
  const { width: w, height: h } = layout;
  ctx.fillStyle = bg === 'night' ? p.night : bg === 'dots' ? p.dotsBg : p.bg;
  ctx.fillRect(0, 0, w, h);
  if (bg === 'glow') {
    glow(ctx, w * 0.94, h * 1.02, w * 0.42, p.lime, p.limeClear);
    glow(ctx, w * 0.02, h * 1.06, w * 0.46, p.violet, p.violetClear);
    glow(ctx, w * 0.46, -h * 0.1, w * 0.4, p.blue, p.blueClear);
  }
  if (bg !== 'plain') dots(ctx, w, h, bg === 'night' ? p.dotNight : p.dot);
}

/** The Dotpane mark: three dots and a rounded square, in a `size` box. */
function logo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  const u = size / 24;
  ctx.fillStyle = color;
  for (const [cx, cy] of [
    [6, 6],
    [18, 6],
    [6, 18],
  ] as const) {
    ctx.beginPath();
    ctx.arc(x + cx * u, y + cy * u, 2.2 * u, 0, Math.PI * 2);
    ctx.fill();
  }
  roundRect(ctx, { x: x + 12.5 * u, y: y + 12.5 * u, w: 9 * u, h: 9 * u }, 2.8 * u);
  ctx.fill();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

function paintCard(
  ctx: CanvasRenderingContext2D,
  box: Box,
  pane: PicturePane,
  k: number,
  font: string,
  p: Palette,
): void {
  const inset = CARD.inset * k;
  const card = { x: box.x + inset, y: box.y + inset, w: box.w - 2 * inset, h: box.h - 2 * inset };
  const radius = CARD.radius * k;
  ctx.save();
  ctx.shadowColor = p.shadow;
  ctx.shadowBlur = 24 * k;
  ctx.shadowOffsetY = 8 * k;
  ctx.fillStyle = p.surface;
  roundRect(ctx, card, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRect(ctx, card, radius);
  ctx.clip();
  // No name bar, as on the canvas (OQ-116, screens 4 and 7): the pane's own picture fills its
  // card. A pane without a picture shows its name instead.
  const body = card;
  if (pane.image !== undefined) ctx.drawImage(pane.image, body.x, body.y, body.w, body.h);
  else {
    ctx.textBaseline = 'middle';
    ctx.fillStyle = p.surfaceMuted;
    ctx.fillRect(body.x, body.y, body.w, body.h);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'center';
    ctx.font = `600 ${String(13 * k)}px ${font}`;
    ctx.fillText(
      fitText(ctx, pane.name, body.w - 24 * k),
      body.x + body.w / 2,
      body.y + body.h / 2,
    );
  }
  ctx.restore();
}

/** Draws the whole picture on `ctx` (sized `layout.width × layout.height`). */
export function paintPicture(
  ctx: CanvasRenderingContext2D,
  panes: readonly PicturePane[],
  options: PictureOptions,
): PictureLayout {
  const layout = layoutPicture(panes, options);
  const p = options.palette;
  paintBackground(ctx, layout, options.background, p);
  const ink = options.background === 'night' ? p.onDark : p.ink;
  const byId = new Map(panes.map((p) => [p.id, p]));
  for (const { id, box } of layout.cards) {
    const pane = byId.get(id);
    if (pane !== undefined) paintCard(ctx, box, pane, layout.scale, options.font, p);
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (layout.heading !== undefined && options.heading !== undefined) {
    const { x, y, h, w } = layout.heading;
    logo(ctx, x, y + h * 0.12, h * 0.76, ink);
    ctx.fillStyle = ink;
    ctx.font = `800 ${String(h * 0.62)}px ${options.font}`;
    const title = fitText(ctx, options.heading, w * 0.7);
    ctx.fillText(title, x + h * 0.95, y + h / 2);
    if (options.byline !== undefined && options.byline !== '') {
      const after = x + h * 0.95 + ctx.measureText(title).width + h * 0.35;
      ctx.font = `600 ${String(h * 0.34)}px ${options.font}`;
      ctx.fillStyle = options.background === 'night' ? p.onDarkMuted : p.muted;
      ctx.fillText(fitText(ctx, `by ${options.byline}`, x + w - after), after, y + h * 0.56);
    }
  }
  if (layout.mark !== undefined) {
    const { x, y, w, h } = layout.mark;
    logo(ctx, x, y + h * 0.15, h * 0.7, ink);
    ctx.fillStyle = ink;
    ctx.font = `800 ${String(h * 0.5)}px ${options.font}`;
    ctx.fillText('dotpane', x + h * 0.85, y + h / 2);
    const text = 'Made with Dotpane · dotpane.com';
    ctx.font = `700 ${String(h * 0.42)}px ${options.font}`;
    const tw = ctx.measureText(text).width;
    const pill = { x: x + w - tw - h * 0.9, y, w: tw + h * 0.9, h };
    ctx.fillStyle = options.background === 'night' ? p.pillNight : p.pill;
    roundRect(ctx, pill, h / 2);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.fillText(text, pill.x + h * 0.45, y + h / 2);
  }
  return layout;
}

/** How many device pixels per CSS pixel to ask each pane for, so it stays sharp (1–3). */
export function snapshotScale(layout: PictureLayout): number {
  return Math.min(3, Math.max(1, Math.ceil(layout.scale)));
}
