import { describe, expect, it } from 'vitest';

import type { Plan } from './limits.ts';
import {
  nextWallDraw,
  packWall,
  PutWallPaneRequestSchema,
  readsAsDotpane,
  WALL,
  WALL_CATEGORIES,
  WALL_CATEGORY_LABELS,
  WALL_SIZES,
  wallActiveSince,
  wallDay,
  WallDetailsSchema,
  fillWall,
  WallGallerySchema,
  wallInvites,
  type WallItem,
  wallPx,
  type WallSpot,
} from './wall.ts';

/** A mixed order of panes at their plans' sizes, the same every time. */
const ORDER: Plan[] = [
  'free',
  'pro',
  'free',
  'ultra',
  'free',
  'max',
  'free',
  'pro',
  'free',
  'free',
];
const many = (n: number): WallItem[] =>
  Array.from({ length: n }, (_, i) => {
    const plan = ORDER[i % ORDER.length] ?? 'free';
    return { id: `p-${String(i)}`, ...WALL_SIZES[plan] };
  });

/** Every cell a wall's panes cover, and whether any is covered twice or lies outside. */
function cover(placements: readonly WallSpot[], cols: number, rows = Infinity) {
  const cells = new Set<string>();
  let clash = false;
  let outside = false;
  for (const p of placements)
    for (let y = p.y; y < p.y + p.h; y += 1)
      for (let x = p.x; x < p.x + p.w; x += 1) {
        if (x < 0 || y < 0 || x >= cols || y >= rows) outside = true;
        if (cells.has(`${String(x)},${String(y)}`)) clash = true;
        cells.add(`${String(x)},${String(y)}`);
      }
  return { cells: cells.size, clash, outside };
}

describe('TC-WL-001 sizes and categories (FR-21.2, FR-21.4)', () => {
  it('TC-WL-001 a pane is bigger with each plan, and every size fits the wall in whole small panes', () => {
    expect(WALL_SIZES).toEqual({
      free: { w: 2, h: 2 },
      pro: { w: 4, h: 2 },
      max: { w: 4, h: 4 },
      ultra: { w: 6, h: 4 },
    });
    const areas = (['free', 'pro', 'max', 'ultra'] as const).map(
      (p) => WALL_SIZES[p].w * WALL_SIZES[p].h,
    );
    expect(areas).toEqual([...areas].sort((a, b) => a - b));
    expect(new Set(areas).size).toBe(4);
    for (const { w, h } of Object.values(WALL_SIZES)) {
      expect([w % 2, h % 2]).toEqual([0, 0]);
      expect(w <= WALL.cols && h <= WALL.rows).toBe(true);
    }
    expect([wallPx(2), wallPx(4), wallPx(6), wallPx(12)]).toEqual([220, 452, 684, 1380]);
  });

  it('TC-WL-001 eleven categories, each with a label', () => {
    expect(WALL_CATEGORIES).toHaveLength(11);
    expect(Object.keys(WALL_CATEGORY_LABELS).sort()).toEqual([...WALL_CATEGORIES].sort());
  });
});

describe('TC-WL-002 the wall, as wide as the screen (FR-21.5, OQ-160)', () => {
  it('TC-WL-002 every pane once, in the order, none over another, none outside, on every width', () => {
    const items = many(60);
    const widths = Array.from(
      { length: WALL.maxCols - WALL.minCols + 1 },
      (_, i) => WALL.minCols + i,
    );
    for (const cols of widths) {
      const { placements, rows } = packWall(items, cols);
      expect(
        placements.map((p) => p.id),
        `${String(cols)} columns`,
      ).toEqual(items.map((i) => i.id));
      const { clash, outside } = cover(placements, cols, rows);
      expect([clash, outside], `${String(cols)} columns`).toEqual([false, false]);
      expect(rows).toBe(Math.max(...placements.map((p) => p.y + p.h)));
    }
  });

  it('TC-WL-002 a pane keeps its own size where it fits, and is drawn at the wall’s width where it does not', () => {
    const wide = { id: 'ultra', ...WALL_SIZES.ultra };
    expect(packWall([wide], 12).placements).toEqual([
      { id: 'ultra', x: 0, y: 0, w: 6, h: 4, scale: 1 },
    ]);
    // Three columns, as on a phone: 684 px drawn in 336, so 452 px tall becomes 222, two rows.
    const [narrow] = packWall([wide], 3).placements;
    expect(narrow).toMatchObject({ x: 0, y: 0, w: 3, h: 2 });
    expect(narrow?.scale).toBeCloseTo(wallPx(3) / wallPx(6));
    expect(wallPx(narrow?.h ?? 0) + WALL.gap).toBeGreaterThanOrEqual(
      wallPx(4) * (narrow?.scale ?? 0),
    );
  });

  it('TC-WL-002 a small pane later in the order fills a gap an earlier large one left', () => {
    const { placements } = packWall(
      [
        { id: 'a', w: 4, h: 4 },
        { id: 'b', w: 6, h: 4 },
        { id: 'c', w: 2, h: 2 },
      ],
      8,
    );
    // b does not fit beside a, so it goes under it; c fills the place beside a.
    expect(placements.map(({ id, x, y }) => ({ id, x, y }))).toEqual([
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 0, y: 4 },
      { id: 'c', x: 4, y: 0 },
    ]);
  });

  it('TC-WL-002 the first rows: what fits 12 by 6, a pane that does not is left out and the next tried', () => {
    const { placements, rows } = packWall(many(40), WALL.cols, WALL.rows);
    const { clash, outside } = cover(placements, WALL.cols, WALL.rows);
    expect([clash, outside]).toEqual([false, false]);
    expect(rows).toBeLessThanOrEqual(WALL.rows);
    expect(placements.length).toBeLessThan(40);
    // In the order, with gaps where a pane was left out.
    const at = placements.map((p) => Number(p.id.slice(2)));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(packWall([], WALL.cols, WALL.rows)).toEqual({ placements: [], rows: 0 });
  });

  it('TC-WL-002 the free 2 × 2 places of a wall with few panes', () => {
    const { placements } = packWall([{ id: 'u', ...WALL_SIZES.ultra }], 10);
    const invites = wallInvites(placements, 10, WALL.inviteRows);
    // Beside the 6 × 4 pane, two places down; under nothing else: 4 columns by 4 rows free.
    expect(invites).toEqual([
      { x: 6, y: 0 },
      { x: 8, y: 0 },
      { x: 6, y: 2 },
      { x: 8, y: 2 },
    ]);
    expect(wallInvites([], 3, 4)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 2 },
    ]);
  });

  it('TC-WL-002 a day’s order lasts one UTC day', () => {
    expect(wallDay(new Date('2026-11-29T23:59:59.999Z'))).toBe('2026-11-29');
    expect(wallDay(new Date('2026-11-30T00:00:00.000Z'))).toBe('2026-11-30');
    expect(nextWallDraw('2026-11-29').toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });
});

describe('TC-WL-043 Gallery panes fill a young wall (FR-21.5, OQ-161)', () => {
  const ultra: WallItem = { id: 'u', ...WALL_SIZES.ultra };
  const gallery: WallItem[] = [
    { id: 'clock', w: 3, h: 4 },
    { id: 'sky', w: 4, h: 4 },
    { id: 'quote', w: 4, h: 3 },
    { id: 'year', w: 3, h: 3 },
  ];

  it('TC-WL-043 one place invites a pane first; the Gallery’s follow, below the wall if need be, until there are a dozen', () => {
    const { placements } = packWall([ultra], 14);
    const filled = fillWall(placements, 14, WALL.inviteRows, gallery, WALL.youngWallPanes - 1);
    expect(filled.invites[0]).toEqual({ x: 6, y: 0 });
    expect(filled.extras.map((e) => [e.id, e.x, e.y, e.w, e.h])).toEqual([
      ['clock', 8, 0, 3, 4],
      ['sky', 0, 4, 4, 4],
      ['quote', 4, 4, 4, 3],
      ['year', 11, 0, 3, 3],
    ]);
    expect(filled.rows).toBe(8);
    // Every 2 × 2 place still free inside the wall invites a pane too: no bare holes.
    expect(filled.invites).toEqual([
      { x: 6, y: 0 },
      { x: 6, y: 2 },
      { x: 11, y: 3 },
      { x: 8, y: 4 },
      { x: 10, y: 5 },
      { x: 12, y: 5 },
      { x: 8, y: 6 },
    ]);
    const all = [
      ...placements,
      ...filled.invites.map((i) => ({ id: 'i', ...i, w: 2, h: 2, scale: 1 })),
      ...filled.extras,
    ];
    expect(cover(all, 14, filled.rows)).toMatchObject({ clash: false, outside: false });
  });

  it('TC-WL-043 once the wall holds a dozen, the Gallery’s only fill places inside it', () => {
    const { placements } = packWall([ultra], 14);
    const filled = fillWall(placements, 14, WALL.inviteRows, gallery, 0);
    expect(filled.rows).toBe(WALL.inviteRows);
    expect(filled.extras.map((e) => e.id)).toEqual(['clock', 'year']);
    expect(filled.invites).toEqual([
      { x: 6, y: 0 },
      { x: 6, y: 2 },
    ]);
  });

  it('TC-WL-043 on every width nothing overlaps or leaves the wall', () => {
    const widths = Array.from(
      { length: WALL.maxCols - WALL.minCols + 1 },
      (_, i) => WALL.minCols + i,
    );
    for (const cols of widths) {
      const { placements } = packWall([ultra, { id: 'f', ...WALL_SIZES.free }], cols);
      const filled = fillWall(placements, cols, WALL.inviteRows, gallery, 10);
      const all = [
        ...placements,
        ...filled.invites.map((i) => ({ id: 'i', ...i, w: 2, h: 2, scale: 1 })),
        ...filled.extras,
      ];
      expect(filled.extras, `${String(cols)} columns`).toHaveLength(gallery.length);
      expect(cover(all, cols, filled.rows), `${String(cols)} columns`).toMatchObject({
        clash: false,
        outside: false,
      });
    }
  });

  it('TC-WL-043 a Gallery pane wider than the wall is drawn at its width; a full wall invites none', () => {
    const { extras } = fillWall([], 2, 4, [{ id: 'sky', w: 4, h: 4 }], 1);
    expect(extras).toEqual([{ id: 'sky', x: 0, y: 2, w: 2, h: 2, scale: wallPx(2) / wallPx(4) }]);
    const full = packWall([{ id: 'a', w: 4, h: 4 }], 4).placements;
    expect(fillWall(full, 4, 4, gallery, 0)).toEqual({ rows: 4, invites: [], extras: [] });
  });

  it('TC-WL-043 the list the wall reads is checked: a day, sizes in cells, settings as JSON', () => {
    const pane = {
      slug: 'clock',
      name: 'Clock',
      summary: 'A clock.',
      w: 3,
      h: 4,
      props: { h24: true },
    };
    expect(WallGallerySchema.safeParse({ day: '2026-12-06', panes: [pane] }).success).toBe(true);
    expect(
      WallGallerySchema.safeParse({ day: '2026-12-06', panes: [{ ...pane, w: 0 }] }).success,
    ).toBe(false);
    expect(
      WallGallerySchema.safeParse({ day: '2026-12-06', panes: [{ ...pane, html: '<p>' }] }).success,
    ).toBe(false);
  });
});

describe('TC-WL-003 what a public pane says about itself (FR-21.3, FR-21.4)', () => {
  const good = {
    name: 'Pipekin',
    by: 'Pipekin',
    tagline: 'A CRM for teams of one to five.',
    link: 'https://pipekin.example/pricing?from=wall',
    categories: ['saas', 'ai'],
  };
  const fails = (over: Record<string, unknown>) =>
    !WallDetailsSchema.safeParse({ ...good, ...over }).success;

  it('TC-WL-003 a name, who it is by, one https address and one to three categories', () => {
    expect(WallDetailsSchema.parse({ ...good, name: '  Pipekin ' }).name).toBe('Pipekin');
    expect(fails({})).toBe(false);
    expect(fails({ tagline: '' })).toBe(false);
    for (const over of [
      { name: '' },
      { by: '' },
      { by: 'x'.repeat(41) },
      { tagline: 'x'.repeat(141) },
      { categories: [] },
      { categories: ['saas', 'ai', 'design', 'games'] },
      { categories: ['saas', 'saas'] },
      { categories: ['crypto'] },
      { extra: 1 },
    ])
      expect(fails(over), JSON.stringify(over)).toBe(true);
  });

  it.each([
    'http://pipekin.example',
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:pw@pipekin.example',
    'pipekin.example',
    '//pipekin.example',
    '',
    `https://pipekin.example/${'x'.repeat(2048)}`,
  ])('TC-WL-003 the address %j is refused', (link) => {
    expect(fails({ link })).toBe(true);
  });

  it('TC-WL-003 a name that reads as Dotpane’s own is refused', () => {
    for (const text of ['Dotpane', 'd0tpane team', 'Dot-Pane', 'DOTPANE official', 'dotpane.com'])
      expect(readsAsDotpane(text), text).toBe(true);
    for (const text of ['Pipekin', 'Dot and pane', 'Sara Kaya'])
      expect(readsAsDotpane(text), text).toBe(false);
    expect(fails({ name: 'Dotpane Pro' })).toBe(true);
    expect(fails({ by: 'd0tpane' })).toBe(true);
  });

  it('TC-WL-003 the pane it is made from is named by its id', () => {
    const id = '0190a3c4-5b6d-7e8f-9a0b-000000000001';
    expect(PutWallPaneRequestSchema.parse({ ...good, paneId: id }).paneId).toBe(id);
    expect(PutWallPaneRequestSchema.safeParse({ ...good, paneId: 'mine' }).success).toBe(false);
    expect(PutWallPaneRequestSchema.safeParse(good).success).toBe(false);
  });
  it('TC-WL-004 an owner counts as seen for 90 days, from the first moment of the day asked about (FR-21.15)', () => {
    expect(WALL.inactiveDays).toBe(90);
    expect(wallActiveSince('2027-08-30').toISOString()).toBe('2027-06-01T00:00:00.000Z');
    expect(wallActiveSince('2027-08-31').toISOString()).toBe('2027-06-02T00:00:00.000Z');
    // The same for every moment of a day: it is asked with the day, not the time.
    expect(wallActiveSince(wallDay(new Date('2027-08-30T00:00:00.000Z')))).toEqual(
      wallActiveSince(wallDay(new Date('2027-08-30T23:59:59.999Z'))),
    );
  });
});
