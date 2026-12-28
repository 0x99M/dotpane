import { describe, expect, it } from 'vitest';

import { POINTS, advance, frame, startWalk } from './stream.ts';
import { BAR_HEIGHTS, CODE, LABELS, TABS, barWidth, clockText, liveLine } from './studio.ts';

describe('home page studio', () => {
  it('has code and a label for every tab', () => {
    for (const { id } of TABS) {
      expect(CODE[id].length).toBeGreaterThan(5);
      expect(LABELS[id]).not.toBe('');
    }
  });

  it('writes the live props line with the tab’s own prop', () => {
    const text = (tab: 'counter' | 'clock' | 'chart', v: number | boolean): string =>
      liveLine(tab, 'Mine', v)
        .map((s) => s.t)
        .join('');
    expect(text('counter', 3)).toBe('// label: "Mine" · step: 3');
    expect(text('clock', false)).toBe('// label: "Mine" · seconds: false');
    expect(text('chart', 8)).toBe('// label: "Mine" · bars: 8');
  });

  it('formats the clock with and without seconds', () => {
    const d = new Date(2026, 10, 11, 9, 5, 7);
    expect(clockText(d, true)).toBe('09:05:07');
    expect(clockText(d, false)).toBe('09:05');
  });

  it('sizes bars to fill the row', () => {
    expect(barWidth(8)).toBe('calc(12.500% - 4px)');
    expect(BAR_HEIGHTS).toHaveLength(12);
  });
});

describe('live requests pane', () => {
  it('starts from the same line every time', () => {
    expect(frame(startWalk().pts)).toEqual(frame(startWalk().pts));
  });

  it('keeps the walk inside the chart and advances by one point', () => {
    const walk = startWalk();
    for (let i = 0; i < 200; i++) advance(walk);
    expect(walk.pts).toHaveLength(POINTS);
    for (const v of walk.pts) {
      expect(v).toBeGreaterThanOrEqual(12);
      expect(v).toBeLessThanOrEqual(96);
    }
  });

  it('draws a closed area under the line', () => {
    const f = frame(startWalk().pts);
    expect(f.line.startsWith('M0.0 60.0 L')).toBe(true);
    expect(f.area.endsWith('L400 110 L0 110 Z')).toBe(true);
    expect(f.peak).toBeGreaterThanOrEqual(f.current);
  });
});
