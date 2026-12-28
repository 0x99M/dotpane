// The browser tab's icon (OQ-131): Next.js serves app/icon.svg and app/favicon.ico and names them
// in every page's head. The drawing is the public site's, so a tab reads the same on both.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const file = (path: string) => readFileSync(new URL(path, import.meta.url));

describe('TC-SET-003 the tab icon', () => {
  it('is the same drawing as the public site’s', () => {
    const icon = file('./icon.svg').toString('utf8');
    expect(icon).toBe(file('../../../site/public/favicon.svg').toString('utf8'));
    // A static picture: nothing in it runs or loads anything.
    expect(icon).not.toMatch(/<script|href=|on\w+=/i);
  });

  it('has an .ico with 16, 32 and 48 pixel pictures, for browsers that ask for /favicon.ico', () => {
    const ico = file('./favicon.ico');
    // ICONDIR: reserved 0, type 1 (icon), then the count; one 16-byte entry per picture.
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 3]);
    const entries = [0, 1, 2].map((i) => {
      const at = 6 + 16 * i;
      return {
        size: ico.readUInt8(at),
        bytes: ico.readUInt32LE(at + 8),
        from: ico.readUInt32LE(at + 12),
      };
    });
    expect(entries.map((e) => e.size)).toEqual([16, 32, 48]);
    for (const { bytes, from } of entries) {
      expect(from + bytes).toBeLessThanOrEqual(ico.length);
      expect(ico.subarray(from, from + 8).toString('latin1')).toBe('\x89PNG\r\n\x1a\n');
    }
  });
});
