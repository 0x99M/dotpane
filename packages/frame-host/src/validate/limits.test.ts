import { describe, expect, it } from 'vitest';

import { FixedWindow, SlidingWindow } from './limits.ts';

describe('limits', () => {
  it('FixedWindow allows max per window and reports only the first refusal', () => {
    const w = new FixedWindow(2, 1000);
    expect([w.take(0), w.take(10), w.take(20), w.take(30)]).toEqual([
      'ok',
      'ok',
      'drop-first',
      'drop',
    ]);
    expect([w.take(1000), w.take(1001), w.take(1002)]).toEqual(['ok', 'ok', 'drop-first']);
  });

  it('SlidingWindow counts accepted events in the last window', () => {
    const w = new SlidingWindow(2, 60_000);
    expect([w.take(0), w.take(30_000), w.take(59_999)]).toEqual([true, true, false]);
    expect(w.take(60_000)).toBe(true); // the event at 0 has left the window
    expect(w.take(60_001)).toBe(false);
    expect(w.take(150_000)).toBe(true);
  });
});
