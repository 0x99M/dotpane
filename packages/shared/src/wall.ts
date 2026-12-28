// The public canvas (FR-21, OQ-145, SEC-35): one pane for each account, written in HTML, CSS and
// JS only, that anyone can see. Its size comes from its owner's plan; every public pane is on the
// wall, in an order drawn each day, laid out as wide as the screen (OQ-160). Everything here is
// pure: the sizes, the categories, the layout, and the shapes the api and the app exchange.
import * as z from 'zod';

import { MANIFEST, PANE } from './constants.ts';
import { JsonValueSchema } from './json.ts';
import { type Plan, PLANS } from './limits.ts';

export const WALL = {
  /**
   * The first rows, in cells: what the site's window and the picture show (OQ-160). The wall
   * itself is as wide as the screen and as tall as the order.
   */
  cols: 12,
  rows: 6,
  /** How many columns the wall takes at most and at least, whatever the screen. */
  maxCols: 24,
  minCols: 2,
  /** While fewer panes than this are public, the wall's free places invite one. */
  invitesBelow: 20,
  /** And the wall is then at least this many rows tall. */
  inviteRows: 4,
  /** And Gallery panes are added until it holds this many panes in all (OQ-161). */
  youngWallPanes: 12,
  /** One cell and the gap between two, in CSS px: a pane's own size never changes with the screen. */
  cell: 104,
  gap: 12,
  maxByLength: 40,
  maxTaglineLength: 140,
  maxLinkLength: 2048,
  maxCategories: 3,
  maxReasonLength: 1000,
  maxNoteLength: 500,
  /** Cards in one page of the list; the first page of the order is today's first rows. */
  pageSize: 24,
  maxPageSize: 48,
  maxSearchLength: 60,
  /** SEC-19: a version sent for review, per account a day. */
  sendsPerDay: 10,
  /** Per address: reads of the wall and its list, of panes' code, and reports. */
  publicReadsPerMinute: 120,
  codeReadsPerMinute: 240,
  reportsPerHour: 5,
  /** Opens and clicks counted for the owner (FR-21.10), per address a minute. */
  hitsPerMinute: 60,
  /** How many days of counts the owner sees. */
  statsDays: 7,
  /**
   * FR-21.15: a public pane is shown while its owner has been seen in the app within this many
   * days. After that it waits, still approved, and is shown again once they sign in.
   */
  inactiveDays: 90,
} as const;

/** FR-21.2: one fixed size for each plan, in cells (width, height). */
export const WALL_SIZES: Readonly<Record<Plan, { w: number; h: number }>> = {
  free: { w: 2, h: 2 },
  pro: { w: 4, h: 2 },
  max: { w: 4, h: 4 },
  ultra: { w: 6, h: 4 },
};

/** The CSS px `cells` cells take, with the gaps between them. */
export const wallPx = (cells: number) => cells * WALL.cell + (cells - 1) * WALL.gap;

/** FR-21.4: what a pane is about; its owner picks one to three. The id is stored, the label shown. */
export const WALL_CATEGORIES = [
  'saas',
  'developer-tools',
  'ai',
  'design',
  'portfolios',
  'open-source',
  'newsletters',
  'games',
  'services',
  'shops',
  'education',
] as const;
export type WallCategory = (typeof WALL_CATEGORIES)[number];
export const WALL_CATEGORY_LABELS: Readonly<Record<WallCategory, string>> = {
  saas: 'SaaS',
  'developer-tools': 'Developer tools',
  ai: 'AI',
  design: 'Design',
  portfolios: 'Portfolios',
  'open-source': 'Open source',
  newsletters: 'Newsletters',
  games: 'Games',
  services: 'Services',
  shops: 'Shops',
  education: 'Education',
};

// --- the wall (FR-21.5, OQ-160) ------------------------------------------------------------------

/** A pane to place: its id and its size in cells. */
export interface WallItem {
  id: string;
  w: number;
  h: number;
}

/** A placed pane: cells from the left and the top, the cells it takes, and how much it is drawn at. */
export interface WallSpot extends WallItem {
  x: number;
  y: number;
  /** 1 at its own size; less for a pane wider than the wall, drawn at the wall's width. */
  scale: number;
}

/**
 * The cells a height in px needs: the fewest whose span holds it, the gap under them included, so
 * a scaled pane may reach into the gap below its last row but never into the next pane.
 */
const cellsFor = (px: number) => Math.max(1, Math.ceil(px / (WALL.cell + WALL.gap)));

/**
 * OQ-160: the day's order laid on a wall `cols` cells wide. Each pane, in order, takes the first
 * free place reading left to right, top to bottom, so a small one later in the order may fill a
 * gap an earlier large one left. A pane wider than the wall is drawn at the wall's width with its
 * shape kept, taking the rows its height then needs. With `maxRows`, a pane that does not fit is
 * left out and the next one is tried: the first rows of the order, as the site and the picture
 * show them.
 */
export function packWall(
  items: readonly WallItem[],
  cols: number,
  maxRows?: number,
): { placements: WallSpot[]; rows: number } {
  const taken: boolean[][] = [];
  const isFree = (x: number, y: number, w: number, h: number) => {
    for (let r = y; r < y + h; r += 1)
      for (let c = x; c < x + w; c += 1) if (taken[r]?.[c] === true) return false;
    return true;
  };
  const placements: WallSpot[] = [];
  let rows = 0;
  // No free cell is above this row: the search for the next place starts from it.
  let top = 0;
  for (const item of items) {
    const w = Math.min(item.w, cols);
    const scale = w === item.w ? 1 : wallPx(w) / wallPx(item.w);
    const h = scale === 1 ? item.h : cellsFor(wallPx(item.h) * scale);
    if (maxRows !== undefined && h > maxRows) continue;
    let at: { x: number; y: number } | undefined;
    for (let y = top; at === undefined; y += 1) {
      if (maxRows !== undefined && y + h > maxRows) break;
      for (let x = 0; x + w <= cols && at === undefined; x += 1)
        if (isFree(x, y, w, h)) at = { x, y };
    }
    if (at === undefined) continue;
    for (let r = at.y; r < at.y + h; r += 1) {
      const row = (taken[r] ??= []);
      for (let c = at.x; c < at.x + w; c += 1) row[c] = true;
    }
    while (taken[top] !== undefined && taken[top]?.filter(Boolean).length === cols) top += 1;
    placements.push({ id: item.id, x: at.x, y: at.y, w, h, scale });
    rows = Math.max(rows, at.y + h);
  }
  return { placements, rows };
}

/**
 * OQ-160: the free 2 × 2 places of a wall `cols` wide and `rows` tall, reading left to right, top
 * to bottom: where a pane could be, shown while few panes are public.
 */
export function wallInvites(
  placements: readonly WallSpot[],
  cols: number,
  rows: number,
): { x: number; y: number }[] {
  const taken = Array.from({ length: rows }, () => Array.from({ length: cols }, () => false));
  for (const p of placements)
    for (let r = p.y; r < p.y + p.h && r < rows; r += 1)
      for (let c = p.x; c < p.x + p.w && c < cols; c += 1) {
        const row = taken[r];
        if (row !== undefined) row[c] = true;
      }
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y + 2 <= rows; y += 1)
    for (let x = 0; x + 2 <= cols; x += 1) {
      const free = [0, 1].every((dy) => [0, 1].every((dx) => taken[y + dy]?.[x + dx] === false));
      if (!free) continue;
      for (const dy of [0, 1])
        for (const dx of [0, 1]) {
          const row = taken[y + dy];
          if (row !== undefined) row[x + dx] = true;
        }
      out.push({ x, y });
    }
  return out;
}

/**
 * OQ-161: a young wall's free places, filled. The first free 2 × 2 place (reading left to right,
 * top to bottom) invites a pane. Then `extras` (the Gallery's), in order: the first `grow` of them
 * take the first place they fit, below the wall if need be, so a wall with few panes still holds a
 * dozen; the rest only fill places left inside it. One wider than the wall is drawn at its width,
 * as `packWall` does. Every 2 × 2 place still free after that is another invitation.
 */
export function fillWall(
  placements: readonly WallSpot[],
  cols: number,
  minRows: number,
  extras: readonly WallItem[],
  grow: number,
): { rows: number; invites: { x: number; y: number }[]; extras: WallSpot[] } {
  const taken: boolean[][] = [];
  let rows = Math.max(minRows, ...placements.map((p) => p.y + p.h));
  const mark = (x: number, y: number, w: number, h: number) => {
    for (let r = y; r < y + h; r += 1) {
      const row = (taken[r] ??= []);
      for (let c = x; c < x + w && c < cols; c += 1) row[c] = true;
    }
  };
  const isFree = (x: number, y: number, w: number, h: number) => {
    for (let r = y; r < y + h; r += 1)
      for (let c = x; c < x + w; c += 1) if (taken[r]?.[c] === true) return false;
    return true;
  };
  /** The first place `w` by `h` is free, within `limit` rows (none: anywhere below too). */
  const first = (w: number, h: number, limit?: number) => {
    for (let y = 0; limit === undefined || y + h <= limit; y += 1)
      for (let x = 0; x + w <= cols; x += 1) if (isFree(x, y, w, h)) return { x, y };
    return null;
  };
  for (const p of placements) mark(p.x, p.y, p.w, p.h);
  const invites: { x: number; y: number }[] = [];
  const invite = first(2, 2, rows);
  if (invite !== null) {
    mark(invite.x, invite.y, 2, 2);
    invites.push(invite);
  }
  const out: WallSpot[] = [];
  for (const [i, item] of extras.entries()) {
    const w = Math.min(item.w, cols);
    const scale = w === item.w ? 1 : wallPx(w) / wallPx(item.w);
    const h = scale === 1 ? item.h : cellsFor(wallPx(item.h) * scale);
    const at = first(w, h, i < grow ? undefined : rows);
    if (at === null) continue;
    mark(at.x, at.y, w, h);
    rows = Math.max(rows, at.y + h);
    out.push({ id: item.id, x: at.x, y: at.y, w, h, scale });
  }
  for (let spot = first(2, 2, rows); spot !== null; spot = first(2, 2, rows)) {
    mark(spot.x, spot.y, 2, 2);
    invites.push(spot);
  }
  return { rows, invites, extras: out };
}

/** The UTC day a time falls on, as `YYYY-MM-DD`: a wall lasts one such day. */
export const wallDay = (at: Date) => at.toISOString().slice(0, 10);

/**
 * FR-21.15: owners seen at or after this moment have their panes shown on `day`. Counted from
 * the day's first moment, so who is shown never changes in the middle of a day's wall.
 */
export const wallActiveSince = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) - WALL.inactiveDays * 24 * 60 * 60 * 1000);
/** When the day after `day` starts: the next draw. */
export const nextWallDraw = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000);

// --- what the owner writes beside the code (FR-21.3, FR-21.4) -------------------------------------

/**
 * LR-53, as for sellers: a name that reads as Dotpane's own is refused, after reading 0 as o and
 * 1 as l.
 */
export function readsAsDotpane(text: string): boolean {
  const plain = text
    .toLowerCase()
    .replace(/0/gu, 'o')
    .replace(/1/gu, 'l')
    .replace(/[^a-z]/gu, '');
  return plain.includes('dotpane');
}

const WallLink = z
  .string()
  .trim()
  .max(WALL.maxLinkLength)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.username === '' && url.password === '';
    } catch {
      return false;
    }
  }, 'An https address, such as https://example.com');

export const WallCategorySchema = z.enum(WALL_CATEGORIES);

/** What a public pane says about itself. */
export const WallDetailsSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(PANE.maxNameLength)
    .refine((v) => !readsAsDotpane(v), 'This name reads as Dotpane’s own.'),
  /** Who it is by, as shown under the name. */
  by: z
    .string()
    .trim()
    .min(1)
    .max(WALL.maxByLength)
    .refine((v) => !readsAsDotpane(v), 'This name reads as Dotpane’s own.'),
  tagline: z.string().trim().max(WALL.maxTaglineLength),
  /** The one address a visitor can go to from the pane (https). */
  link: WallLink,
  categories: z
    .array(WallCategorySchema)
    .min(1)
    .max(WALL.maxCategories)
    .refine((c) => new Set(c).size === c.length, 'Each category once'),
});
export type WallDetails = z.infer<typeof WallDetailsSchema>;

export const PutWallPaneRequestSchema = WallDetailsSchema.extend({
  /** The owner's own pane whose saved version is sent for review. */
  paneId: z.uuid(),
});
export type PutWallPaneRequest = z.infer<typeof PutWallPaneRequestSchema>;

/**
 * FR-21.10: what the owner is told about their pane. `shown`: times it was loaded into someone's
 * page (the wall, the list or opened). `opened`: times it was opened. `clicks`: times its link
 * was followed. Counts only: nothing about who.
 */
export const WallCountsSchema = z.strictObject({
  shown: z.int().min(0),
  opened: z.int().min(0),
  clicks: z.int().min(0),
});
export type WallCounts = z.infer<typeof WallCountsSchema>;

export const WALL_HIT_KINDS = ['open', 'click'] as const;
export type WallHitKind = (typeof WALL_HIT_KINDS)[number];
/** POST /wall/panes/:id/hit: a visitor opened a pane, or followed its link. */
export const WallHitRequestSchema = z.strictObject({ kind: z.enum(WALL_HIT_KINDS) });

export const WALL_STATES = ['draft', 'pending', 'public', 'rejected', 'removed'] as const;
export type WallState = (typeof WALL_STATES)[number];

const Size = z.strictObject({ w: z.int().min(1).max(WALL.cols), h: z.int().min(1).max(WALL.rows) });

/** GET /wall/mine: the signed-in user's own public pane, or none yet. */
export const WallMineSchema = z.strictObject({
  plan: z.enum(PLANS),
  size: Size,
  /**
   * FR-21.14: how many panes are on today's wall, for the side menu's line. Here, and not read
   * from the public route, so the app's own menu never spends an address's public reads.
   */
  drawnToday: z.int().min(0),
  entry: z
    .strictObject({
      id: z.uuid(),
      /** null when the pane it was made from is gone. */
      paneId: z.uuid().nullable(),
      paneName: z.string().nullable(),
      details: WallDetailsSchema,
      /**
       * `pending`: sent, waiting for review. `public`: approved and nothing newer waiting.
       * `rejected`: the last one sent was sent back with `note`. `removed`: taken down with
       * `note`. `draft`: never sent, or taken back.
       */
      state: z.enum(WALL_STATES),
      /** True while an approved version is public, whatever `state` says about a newer one. */
      isPublic: z.boolean(),
      onWallToday: z.boolean(),
      note: z.string().nullable(),
      sentAt: z.iso.datetime().nullable(),
      publicSince: z.iso.datetime().nullable(),
      /** FR-21.10: how the pane did today and over the last seven days, today included. */
      stats: z.strictObject({ today: WallCountsSchema, week: WallCountsSchema }),
    })
    .nullable(),
});
export type WallMine = z.infer<typeof WallMineSchema>;

/** A public pane as anyone sees it: never its code (that is `WallCodeSchema`). */
export const WallCardSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  by: z.string(),
  tagline: z.string(),
  link: z.string(),
  categories: z.array(WallCategorySchema),
  w: z.int(),
  h: z.int(),
  onWall: z.boolean(),
});
export type WallCard = z.infer<typeof WallCardSchema>;

/** GET /wall: today's wall. */
export const WallTodaySchema = z.strictObject({
  day: z.iso.date(),
  nextDrawAt: z.iso.datetime(),
  /** The wall's height in cells today: as many rows as its panes need. */
  rows: z.int().min(0).max(WALL.rows),
  placements: z.array(
    z.strictObject({ id: z.uuid(), x: z.int(), y: z.int(), w: z.int(), h: z.int() }),
  ),
  /** The panes on the wall, by id in `placements`. */
  panes: z.array(WallCardSchema),
  /** How many public panes there are, in all and in each category. */
  total: z.int().min(0),
  counts: z.record(WallCategorySchema, z.int().min(0)),
});
export type WallToday = z.infer<typeof WallTodaySchema>;

export const WallListQuerySchema = z.strictObject({
  category: WallCategorySchema.optional(),
  q: z.string().trim().min(1).max(WALL.maxSearchLength).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
export const WallListSchema = z.strictObject({
  panes: z.array(WallCardSchema),
  total: z.int().min(0),
  page: z.int().min(1),
  pages: z.int().min(0),
});
export type WallList = z.infer<typeof WallListSchema>;

/** GET /wall/panes/:id/code: the approved code, for the pane's frame. */
export const WallCodeSchema = z.strictObject({ html: z.string(), css: z.string(), js: z.string() });
export type WallCode = z.infer<typeof WallCodeSchema>;

/**
 * OQ-161: a Gallery pane that fills a free place of a young wall: never its code (that is the
 * gallery code route's `WallCodeSchema`). `w` and `h` are its Gallery size, in cells.
 */
export const WallGalleryPaneSchema = z.strictObject({
  slug: z.string().min(1).max(64),
  name: z.string().min(1).max(PANE.maxNameLength),
  summary: z.string().max(200),
  w: z.int().min(1).max(MANIFEST.maxWidth),
  h: z.int().min(1).max(MANIFEST.maxHeight),
  props: z.record(z.string(), JsonValueSchema),
});
export type WallGalleryPane = z.infer<typeof WallGalleryPaneSchema>;
export const WallGallerySchema = z.strictObject({
  day: z.iso.date(),
  panes: z.array(WallGalleryPaneSchema).max(48),
});
export type WallGallery = z.infer<typeof WallGallerySchema>;

export const WallReportRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(WALL.maxReasonLength),
});
