// SEC-33: what an uploaded picture is comes from its bytes. Samples are real files, four by three
// pixels, made with Pillow.
import { describe, expect, it } from 'vitest';

import { readImage } from './image.ts';

const SAMPLES = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAFElEQVR4nGM88SGAAQaYGJAACgcATDwCDpl4lOEAAAAASUVORK5CYII=',
  apng: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAEAAAAAwAAAAAAAAAAAAEACgAAzHMM+wAAABRJREFUeJxjPPEhgAEGmBiQAAoHAEw8Ag6ZeJThAAAAGmZjVEwAAAABAAAABAAAAAMAAAAAAAAAAAABAAoAAFcA5i8AAAAQZmRBVAAAAAJ4nGNgIAoAAAAnAAGqcT6yAAAAAElFTkSuQmCC',
  webpLossy: 'UklGRjYAAABXRUJQVlA4ICoAAABwAQCdASoEAAMAAUAmJaACdAFAAAD++N1f/27P//bs//9uz/r2Q0aeZAA=',
  webpLossless: 'UklGRh4AAABXRUJQVlA4TBEAAAAvA4AAAAdQ+CIXqv+BiOh/AAA=',
  webpExtended:
    'UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAwAAAgAAQUxQSAoAAAABB1DAiAhERP8DVlA4ICoAAABwAQCdASoEAAMAAUAmJaACdAFAAAD++N1f/27P//bs//9uz/r2Q0aeZAA=',
  webpAnimated:
    'UklGRqYAAABXRUJQVlA4WAoAAAACAAAAAwAAAgAAQU5JTQYAAAAAAAAAAABBTk1GQgAAAAAAAAAAAAMAAAIAAGQAAAJWUDggKgAAADABAJ0BKgQAAwABQCYloAADcAD++N1f//27P//bs//9uz/r2/c3g4jAAEFOTUYwAAAAAAAAAAAAAwAAAgAAZAAAAFZQOCAYAAAANAEAnQEqBAADAAAAJiWkAANwAP79NmgA',
} as const;

const bytes = (name: keyof typeof SAMPLES) => new Uint8Array(Buffer.from(SAMPLES[name], 'base64'));
const text = (s: string) => new TextEncoder().encode(s);

describe('readImage (SEC-33)', () => {
  it('TC-MK-034 reads a still PNG and the three kinds of still WebP, with their size', () => {
    expect(readImage(bytes('png'))).toEqual({ mime: 'image/png', width: 4, height: 3 });
    for (const name of ['webpLossy', 'webpLossless', 'webpExtended'] as const)
      expect(readImage(bytes(name)), name).toEqual({ mime: 'image/webp', width: 4, height: 3 });
  });

  it('TC-MK-034 refuses animation, in either format', () => {
    expect(readImage(bytes('apng'))).toBeUndefined();
    expect(readImage(bytes('webpAnimated'))).toBeUndefined();
  });

  it('TC-MK-034 refuses anything that is not exactly one picture file', () => {
    const png = bytes('png');
    const webp = bytes('webpLossy');
    // Other kinds of file, and files that only start like a picture.
    for (const other of [
      new Uint8Array(),
      text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      text('<!doctype html><script>alert(1)</script>'),
      text('GIF89a'),
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]),
      png.subarray(0, 8),
      png.subarray(0, png.length - 1),
      webp.subarray(0, 12),
      webp.subarray(0, webp.length - 1),
    ])
      expect(readImage(other)).toBeUndefined();
    // Bytes after the end: a second file hidden behind the picture.
    for (const sample of [png, webp]) {
      const more = new Uint8Array(sample.length + 20);
      more.set(sample);
      more.set(text('<script>alert(1)</script>').subarray(0, 20), sample.length);
      expect(readImage(more)).toBeUndefined();
    }
    // A changed byte inside a PNG chunk no longer matches the chunk's checksum.
    const changed = png.slice();
    changed[20] = (changed[20] ?? 0) ^ 0xff;
    expect(readImage(changed)).toBeUndefined();
    // A WebP whose stated length is not the file's.
    const lied = webp.slice();
    lied[4] = (lied[4] ?? 0) + 2;
    expect(readImage(lied)).toBeUndefined();
  });
});
