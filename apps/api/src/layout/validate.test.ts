import { describe, expect, it } from 'vitest';

import { type PlacedInstance, checkLayout, paneSizeOf, placeInstance } from './validate.ts';

const A = '0190a3c4-5b6d-7e8f-9a0b-00000000000a';
const B = '0190a3c4-5b6d-7e8f-9a0b-00000000000b';
const C = '0190a3c4-5b6d-7e8f-9a0b-00000000000c';
const bounds = { min: [2, 2] as const, max: [6, 6] as const };
const current: PlacedInstance[] = [
  { id: A, x: 0, y: 0, w: 2, h: 2, bounds },
  { id: B, x: 2, y: 0, w: 2, h: 2, bounds },
  { id: C, x: 4, y: 0, w: 2, h: 2, bounds },
];
const item = (instanceId: string, x: number, y: number, w = 2, h = 2) => ({
  instanceId,
  x,
  y,
  w,
  h,
});

describe('paneSizeOf', () => {
  it('applies the OQ-57 defaults for min and max', () => {
    expect(paneSizeOf({ size: { default: [4, 6] } })).toEqual({
      default: [4, 6],
      min: [1, 1],
      max: [24, 40],
    });
    expect(paneSizeOf({ size: { default: [4, 6], min: [3, 4], max: [8, 12] } })).toEqual({
      default: [4, 6],
      min: [3, 4],
      max: [8, 12],
    });
  });
});

describe('checkLayout (FR-03.3, OQ-28)', () => {
  it('accepts a valid move, including items that only touch', () => {
    expect(checkLayout(current, [item(A, 0, 2), item(B, 2, 2), item(C, 4, 2)], 12)).toEqual({
      ok: true,
    });
  });

  it('TC-LY-007 needs exactly the canvas instances: missing, unknown and duplicate ids conflict', () => {
    const conflict = { ok: false, code: 'LAYOUT_CONFLICT' };
    const unknown = '0190a3c4-5b6d-7e8f-9a0b-0000000000ff';
    expect(checkLayout(current, [item(A, 0, 0), item(B, 2, 0)], 12)).toMatchObject(conflict);
    expect(
      checkLayout(current, [item(A, 0, 0), item(B, 2, 0), item(C, 4, 0), item(unknown, 9, 9)], 12),
    ).toMatchObject(conflict);
    expect(
      checkLayout(current, [item(A, 0, 0), item(B, 2, 0), item(unknown, 4, 0)], 12),
    ).toMatchObject(conflict);
    expect(checkLayout(current, [item(A, 0, 0), item(A, 2, 0), item(B, 4, 0)], 12)).toMatchObject(
      conflict,
    );
  });

  it('reports overlap and bounds with the item index', () => {
    expect(checkLayout(current, [item(A, 0, 0), item(B, 1, 1), item(C, 11, 0)], 12)).toEqual({
      ok: false,
      code: 'LAYOUT_INVALID',
      errors: [
        { path: 'items.2', message: 'must fit within 12 columns' },
        { path: 'items.0', message: 'overlaps another pane' },
      ],
    });
  });

  it('enforces min/max only on items whose size changed', () => {
    const tight = { min: [3, 3] as const, max: [6, 6] as const };
    const existing: PlacedInstance[] = [
      { id: A, x: 0, y: 0, w: 2, h: 2, bounds: tight }, // already below the new min
      { id: B, x: 2, y: 0, w: 2, h: 2, bounds },
    ];
    expect(checkLayout(existing, [item(A, 0, 4), item(B, 2, 0)], 12)).toEqual({ ok: true });
    expect(checkLayout(existing, [item(A, 0, 4, 2, 3), item(B, 2, 0, 7, 2)], 12)).toEqual({
      ok: false,
      code: 'LAYOUT_INVALID',
      errors: [
        { path: 'items.0', message: 'minimum size is 3 × 3' },
        { path: 'items.1', message: 'maximum size is 6 × 6' },
      ],
    });
  });
});

describe('placeInstance (FR-05.1)', () => {
  const size = { default: [4, 6] as const, min: [3, 4] as const, max: [8, 12] as const };

  it('TC-IN-001 takes the first free spot in reading order at the default size', () => {
    const existing = [
      { x: 0, y: 0, w: 4, h: 6 },
      { x: 4, y: 0, w: 8, h: 2 },
    ];
    expect(placeInstance(existing, size, 12, {})).toEqual({
      ok: true,
      rect: { x: 4, y: 2, w: 4, h: 6 },
    });
    expect(placeInstance([{ x: 0, y: 0, w: 12, h: 3 }], size, 12, {})).toEqual({
      ok: true,
      rect: { x: 0, y: 3, w: 4, h: 6 },
    });
    expect(placeInstance([], size, 12, { w: 5, h: 5 })).toEqual({
      ok: true,
      rect: { x: 0, y: 0, w: 5, h: 5 },
    });
  });

  it('refuses a default size wider than the canvas', () => {
    expect(placeInstance([], { ...size, default: [8, 6] }, 6, {})).toEqual({
      ok: false,
      errors: [{ path: 'w', message: 'must fit within 6 columns' }],
    });
  });

  it('TC-IN-002 accepts a free explicit position and refuses overlap and overflow', () => {
    const existing = [{ x: 0, y: 0, w: 4, h: 6 }];
    expect(placeInstance(existing, size, 12, { x: 4, y: 0 })).toEqual({
      ok: true,
      rect: { x: 4, y: 0, w: 4, h: 6 },
    });
    expect(placeInstance(existing, size, 12, { x: 3, y: 5 })).toEqual({
      ok: false,
      errors: [{ path: 'x', message: 'overlaps another pane' }],
    });
    expect(placeInstance(existing, size, 12, { x: 9, y: 0 })).toEqual({
      ok: false,
      errors: [{ path: 'x', message: 'must fit within 12 columns' }],
    });
  });

  it('checks explicit sizes against the manifest', () => {
    expect(placeInstance([], size, 12, { w: 2, h: 13 })).toEqual({
      ok: false,
      errors: [
        { path: 'w', message: 'minimum size is 3 × 4' },
        { path: 'w', message: 'maximum size is 8 × 12' },
      ],
    });
    expect(placeInstance([], size, 12, { w: 3, h: 3 }).ok).toBe(false);
    expect(placeInstance([], size, 12, { w: 9, h: 6 }).ok).toBe(false);
  });
});
