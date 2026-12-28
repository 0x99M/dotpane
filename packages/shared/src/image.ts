// What a picture file is, read from its own bytes (SEC-33): a still PNG or WebP with its size,
// or nothing. Used where a person uploads a picture that Dotpane will serve to others (a
// Marketplace listing's pictures, FR-15.10): the type a browser is told is the type the bytes
// are, never the one the uploader named. This checks the container, not every pixel: the chunks
// must fit the file exactly, with nothing after the end, and animation is refused. A browser
// decodes the pixels, and does so defensively.

export type ImageMime = 'image/png' | 'image/webp';

export interface ImageInfo {
  mime: ImageMime;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));
const u32be = (b: Uint8Array, at: number) =>
  ((b[at] ?? 0) * 0x1000000 +
    ((b[at + 1] ?? 0) << 16) +
    ((b[at + 2] ?? 0) << 8) +
    (b[at + 3] ?? 0)) >>>
  0;
const u32le = (b: Uint8Array, at: number) =>
  ((b[at + 3] ?? 0) * 0x1000000 +
    ((b[at + 2] ?? 0) << 16) +
    ((b[at + 1] ?? 0) << 8) +
    (b[at] ?? 0)) >>>
  0;
const u24le = (b: Uint8Array, at: number) =>
  ((b[at + 2] ?? 0) << 16) + ((b[at + 1] ?? 0) << 8) + (b[at] ?? 0);
const u16le = (b: Uint8Array, at: number) => ((b[at + 1] ?? 0) << 8) + (b[at] ?? 0);

let crcTable: Uint32Array | undefined;
function crc32(bytes: Uint8Array, from: number, to: number): number {
  if (crcTable === undefined) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = from; i < to; i += 1)
    crc = (crcTable[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function readPng(bytes: Uint8Array): ImageInfo | undefined {
  if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return undefined;
  let at = PNG_SIGNATURE.length;
  let size: { width: number; height: number } | undefined;
  let data = false;
  while (at + 12 <= bytes.length) {
    const length = u32be(bytes, at);
    const type = ascii(bytes, at + 4, 4);
    const end = at + 12 + length;
    if (!/^[A-Za-z]{4}$/u.test(type) || end > bytes.length) return undefined;
    if (crc32(bytes, at + 4, at + 8 + length) !== u32be(bytes, at + 8 + length)) return undefined;
    if (size === undefined) {
      // The header comes first, and is 13 bytes.
      if (type !== 'IHDR' || length !== 13) return undefined;
      size = { width: u32be(bytes, at + 8), height: u32be(bytes, at + 12) };
    } else if (type === 'IHDR') return undefined;
    // An animated PNG (APNG) announces itself before the picture's data.
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') return undefined;
    if (type === 'IDAT') data = true;
    if (type === 'IEND')
      return length === 0 && end === bytes.length && data
        ? { mime: 'image/png', ...size }
        : undefined;
    at = end;
  }
  return undefined;
}

function readWebp(bytes: Uint8Array): ImageInfo | undefined {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP')
    return undefined;
  if (u32le(bytes, 4) + 8 !== bytes.length) return undefined;
  let at = 12;
  let size: { width: number; height: number } | undefined;
  let extended = false;
  let picture = false;
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes, at, 4);
    const length = u32le(bytes, at + 4);
    const body = at + 8;
    // Chunks are padded to an even length.
    const end = body + length + (length % 2);
    if (end > bytes.length) return undefined;
    if (at === 12) {
      if (type === 'VP8X') {
        if (length < 10) return undefined;
        // Bit 1 of the flags: animation.
        if (((bytes[body] ?? 0) & 0x02) !== 0) return undefined;
        extended = true;
        size = { width: u24le(bytes, body + 4) + 1, height: u24le(bytes, body + 7) + 1 };
      } else if (type !== 'VP8 ' && type !== 'VP8L') return undefined;
    }
    if (type === 'ANIM' || type === 'ANMF') return undefined;
    if (type === 'VP8 ') {
      // A key frame: three bytes of frame tag, the start code, then 14 bits each of width and height.
      if (
        length < 10 ||
        bytes[body + 3] !== 0x9d ||
        bytes[body + 4] !== 0x01 ||
        bytes[body + 5] !== 0x2a
      )
        return undefined;
      if (((bytes[body] ?? 1) & 0x01) !== 0) return undefined;
      size ??= { width: u16le(bytes, body + 6) & 0x3fff, height: u16le(bytes, body + 8) & 0x3fff };
      picture = true;
    }
    if (type === 'VP8L') {
      if (length < 5 || bytes[body] !== 0x2f) return undefined;
      const bits = u32le(bytes, body + 1);
      size ??= { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      picture = true;
    }
    if (at === 12 && !extended && end !== bytes.length) return undefined;
    at = end;
  }
  return at === bytes.length && picture && size !== undefined
    ? { mime: 'image/webp', ...size }
    : undefined;
}

/** The picture `bytes` hold: a still PNG or WebP and its size in pixels; undefined for anything else. */
export function readImage(bytes: Uint8Array): ImageInfo | undefined {
  const info = readPng(bytes) ?? readWebp(bytes);
  return info !== undefined && info.width > 0 && info.height > 0 ? info : undefined;
}
