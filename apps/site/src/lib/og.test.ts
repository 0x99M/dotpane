// The link preview card (OQ-133): every page names the picture in public/ with a width, a height and a
// line of alt text. A card whose real size differs from what the page says is cropped or dropped
// by the sites that show it.
import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { OG_IMAGE } from './site.ts';

const png = readFileSync(new URL(`../../public/${OG_IMAGE}`, import.meta.url));
const layout = readFileSync(new URL('../layouts/Base.astro', import.meta.url), 'utf8');
const meta = (property: string) =>
  new RegExp(`<meta\\s+property="${property}"\\s+content="([^"]*)"`).exec(layout)?.[1];

describe('TC-SITE-002 the link preview card', () => {
  it('is a PNG of the size the page says', () => {
    expect(png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(png.subarray(12, 16).toString('latin1')).toBe('IHDR');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect([meta('og:image:width'), meta('og:image:height')]).toEqual(['1200', '630']);
  });

  it('is small enough for the apps that refuse a heavy picture', () => {
    // WhatsApp shows no picture for a card over about 600 KB.
    expect(png.byteLength).toBeLessThan(600 * 1024);
  });

  it('is named by the page under an address the old card never had (OQ-140)', () => {
    // Sites that show link previews keep a picture by its address: a redrawn card needs a new one.
    expect(OG_IMAGE).toMatch(/^og-\d+\.png$/);
    expect(layout).toContain('const image = `${SITE_URL}/${OG_IMAGE}`;');
    expect(existsSync(new URL('../../public/og.png', import.meta.url))).toBe(false);
  });

  it('has alt text that says what the picture says', () => {
    expect(meta('og:image:alt')).toBe(
      'Dotpane. Watch everything. Visit nothing. Your numbers, feeds and alerts on one canvas, beside a wall of panes.',
    );
  });
});
