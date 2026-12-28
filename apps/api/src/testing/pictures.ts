// Pictures for tests (FR-15.10, SEC-33): real files, made here or with Pillow.
import { crc32, deflateSync } from 'node:zlib';

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A valid PNG of one grey level, `width` × `height` pixels. */
export function pngOf(width: number, height: number, grey = 200): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8 bits a sample, greyscale, deflate, no filter, not interlaced.
  header.set([8, 0, 0, 0, 0], 8);
  const row = Buffer.alloc(width + 1, grey);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A lossless WebP, 320 × 240, one colour (made with Pillow). */
export const WEBP_320_240 = Buffer.from(
  'UklGRigAAABXRUJQVlA4TBwAAAAvP8E7AAdQ+CIXqv8BAkmb9c+//RH9T+7//Rcw',
  'base64',
);

export const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
