import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  type LayoutItem,
  LayoutItemSchema,
  type Rect,
  SectionSchema,
  firstFreeSpot,
  nearestFreeSpot,
  readingOrder,
  rectsOverlap,
  validateLayout,
} from './index.ts';

const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const item = (n: number, x: number, y: number, w: number, h: number): LayoutItem => ({
  instanceId: id(n),
  x,
  y,
  w,
  h,
});

/** Brute force: the set of cells a rect covers. */
const cells = (r: Rect) => {
  const out: string[] = [];
  for (let dx = 0; dx < r.w; dx += 1)
    for (let dy = 0; dy < r.h; dy += 1) out.push(`${r.x + dx},${r.y + dy}`);
  return out;
};
const bruteOverlap = (a: Rect, b: Rect) => {
  const set = new Set(cells(a));
  return cells(b).some((c) => set.has(c));
};

const layoutArb = fc
  .record({
    columns: fc.integer({ min: 6, max: 24 }),
    rects: fc.array(
      fc.record({
        x: fc.integer({ min: 0, max: 26 }),
        y: fc.integer({ min: 0, max: 20 }),
        w: fc.integer({ min: 1, max: 8 }),
        h: fc.integer({ min: 1, max: 8 }),
      }),
      { maxLength: 10 },
    ),
  })
  .map(({ columns, rects }) => ({
    columns,
    items: rects.map((r, i) => item(i, r.x, r.y, r.w, r.h)),
  }));

// The two brute-force properties take about 3 s alone and can pass Vitest's 5 s default when
// every unit suite runs in parallel under coverage. Same runs, same assertions; more time.
const PROPERTY_TIMEOUT_MS = 30_000;

describe('TC-LY-011 layout validator agrees with brute-force cell occupancy', () => {
  it(
    'TC-LY-011 overlap and bounds issues match brute force (10,000 runs)',
    () => {
      fc.assert(
        fc.property(layoutArb, ({ columns, items }) => {
          const issues = validateLayout(items, { columns });
          const overlaps = new Set(
            issues
              .filter((i) => i.code === 'overlap')
              .map((i) => `${i.instanceId}|${i.other ?? ''}`),
          );
          const expected = new Set<string>();
          items.forEach((a, i) => {
            for (const b of items.slice(i + 1)) {
              expect(rectsOverlap(a, b)).toBe(bruteOverlap(a, b));
              if (bruteOverlap(a, b)) expected.add(`${a.instanceId}|${b.instanceId}`);
            }
          });
          expect(overlaps).toEqual(expected);
          const oob = issues.filter((i) => i.code === 'out_of_bounds').map((i) => i.instanceId);
          expect(oob).toEqual(items.filter((r) => r.x + r.w > columns).map((r) => r.instanceId));
        }),
        { numRuns: 10_000 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it('TC-LY-011 touching edges are not overlaps', () => {
    expect(
      validateLayout([item(1, 0, 0, 2, 2), item(2, 2, 0, 2, 2), item(3, 0, 2, 2, 2)], {
        columns: 12,
      }),
    ).toEqual([]);
  });

  it('TC-LY-011 reports duplicates, and size bounds only for changed items (OQ-28)', () => {
    const items = [item(1, 0, 0, 1, 1), item(1, 4, 0, 1, 1), item(2, 6, 0, 9, 2)];
    const sizeBounds = () => ({ min: [2, 2] as const, max: [6, 6] as const });
    const all = validateLayout(items, { columns: 24, sizeBounds });
    expect(all.map((i) => i.code).sort()).toEqual([
      'duplicate',
      'too_large',
      'too_small',
      'too_small',
    ]);
    const onlyChanged = validateLayout(items, {
      columns: 24,
      sizeBounds,
      sizeChanged: (i) => i.instanceId === id(2),
    });
    expect(onlyChanged.map((i) => i.code).sort()).toEqual(['duplicate', 'too_large']);
  });
});

describe('first free spot (FR-05.1; also TC-LY-012 / TC-IN-001 placement math)', () => {
  it(
    'TC-LY-012 returns the first non-overlapping spot in reading order (brute force, 5,000 runs)',
    () => {
      fc.assert(
        fc.property(
          layoutArb,
          fc.integer({ min: 1, max: 8 }),
          fc.integer({ min: 1, max: 8 }),
          ({ columns, items }, w, h) => {
            const spot = firstFreeSpot(items, { w, h }, columns);
            expect(spot === null).toBe(w > columns);
            if (spot === null) return;
            const s = spot;
            const fits = (x: number, y: number) =>
              !items.some((r) => bruteOverlap(r, { x, y, w, h }));
            expect(s.x + w).toBeLessThanOrEqual(columns);
            expect(fits(s.x, s.y)).toBe(true);
            for (let y = 0; y <= s.y; y += 1) {
              for (let x = 0; x + w <= columns; x += 1) {
                if (y === s.y && x >= s.x) break;
                expect(fits(x, y)).toBe(false);
              }
            }
          },
        ),
        { numRuns: 5_000 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it('TC-LY-012 matches the TC-IN-001 example', () => {
    const items = [item(1, 0, 0, 4, 6), item(2, 4, 0, 8, 2)];
    expect(firstFreeSpot(items, { w: 4, h: 6 }, 12)).toEqual({ x: 4, y: 2 });
    expect(firstFreeSpot([item(1, 0, 0, 12, 3)], { w: 4, h: 6 }, 12)).toEqual({ x: 0, y: 3 });
    expect(firstFreeSpot([], { w: 0, h: 1 }, 12)).toBeNull();
  });

  it('orders panes for the stacked mobile view by y, then x (FR-03.5)', () => {
    const order = readingOrder([item(1, 5, 2, 1, 1), item(2, 0, 2, 1, 1), item(3, 9, 0, 1, 1)]).map(
      (r) => r.instanceId,
    );
    expect(order).toEqual([id(3), id(2), id(1)]);
  });
});

describe('LayoutItemSchema bounds', () => {
  const base = { instanceId: '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b', x: 0, y: 0, w: 1, h: 1 };
  it('lets negative positions through to validateLayout and caps every coordinate', () => {
    expect(LayoutItemSchema.safeParse({ ...base, x: -1, y: -1 }).success).toBe(true);
    expect(validateLayout([{ ...base, x: -1 }], { columns: 12 }).map((i) => i.code)).toEqual([
      'out_of_bounds',
    ]);
    expect(LayoutItemSchema.safeParse({ ...base, y: 10_000, h: 10_000 }).success).toBe(true);
    for (const bad of [{ y: 10_001 }, { x: -10_001 }, { w: 0 }, { h: 10_001 }, { x: 1.5 }])
      expect(LayoutItemSchema.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(
        false,
      );
  });
});

describe('TC-LY-017 boards (FR-03.7, FR-03.10)', () => {
  it('a board has no edges: negative and far positions pass; overlap and size limits still apply', () => {
    const items = [item(1, -40, -3, 4, 3), item(2, 90, 0, 4, 3)];
    expect(validateLayout(items, { columns: null })).toEqual([]);
    expect(validateLayout(items, { columns: 12 }).map((i) => i.code)).toEqual([
      'out_of_bounds',
      'out_of_bounds',
    ]);
    const overlapping = [item(1, -5, -5, 4, 4), item(2, -2, -2, 4, 4)];
    expect(validateLayout(overlapping, { columns: null }).map((i) => i.code)).toEqual(['overlap']);
    const bounds = { min: [2, 2], max: [6, 6] } as const;
    expect(
      validateLayout([item(1, -9, 0, 1, 1)], { columns: null, sizeBounds: () => bounds }).map(
        (i) => i.code,
      ),
    ).toEqual(['too_small']);
  });

  it('nearestFreeSpot centres the pane on the cell when it is free', () => {
    expect(nearestFreeSpot([], { w: 4, h: 2 }, { x: 10, y: -6 })).toEqual({ x: 8, y: -7 });
  });

  it('nearestFreeSpot takes the closest free spot around what is taken, never overlapping', () => {
    const taken = [
      { x: 0, y: 0, w: 4, h: 4 },
      { x: 4, y: 0, w: 4, h: 4 },
    ];
    const spot = nearestFreeSpot(taken, { w: 2, h: 2 }, { x: 4, y: 2 });
    expect(taken.some((r) => rectsOverlap(r, { ...spot, w: 2, h: 2 }))).toBe(false);
    // The centre wants (3, 1); the nearest free cells are just outside the block.
    expect(Math.abs(spot.x - 3) + Math.abs(spot.y - 1)).toBeLessThanOrEqual(4);
  });

  it('nearestFreeSpot always finds a free spot (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            x: fc.integer({ min: -20, max: 20 }),
            y: fc.integer({ min: -20, max: 20 }),
            w: fc.integer({ min: 1, max: 6 }),
            h: fc.integer({ min: 1, max: 6 }),
          }),
          { maxLength: 30 },
        ),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: -20, max: 20 }),
        fc.integer({ min: -20, max: 20 }),
        (rects, w, h, x, y) => {
          const spot = nearestFreeSpot(rects, { w, h }, { x, y });
          return !rects.some((r) => rectsOverlap(r, { ...spot, w, h }));
        },
      ),
      { numRuns: 500 },
    );
  });

  it('nearestFreeSpot stays inside GRID.maxCoordinate', () => {
    expect(nearestFreeSpot([], { w: 4, h: 4 }, { x: 20_000, y: -20_000 })).toEqual({
      x: 9_996,
      y: -10_000,
    });
  });

  it('SectionSchema: a trimmed name, a known colour, bounded cells', () => {
    const base = {
      id: '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b',
      name: ' Money ',
      color: 'lime',
      x: -4,
      y: -2,
      w: 8,
      h: 6,
    };
    expect(SectionSchema.parse(base).name).toBe('Money');
    for (const bad of [
      { name: '' },
      { name: 'x'.repeat(41) },
      { color: 'red' },
      { w: 0 },
      { x: -10_001 },
      { extra: 1 },
    ])
      expect(SectionSchema.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});
