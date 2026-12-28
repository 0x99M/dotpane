// A pane's picture (FR-16.2, OQ-100) is checked before anything decodes it: a PNG signature and
// an IHDR chunk whose width and height are within FRAME.snapshotMaxSide, so a hostile frame
// can't hand the app a picture that takes gigabytes to decode.
import { FRAME } from '@dotpane/shared';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = [0x49, 0x48, 0x44, 0x52];

/** Width and height from a PNG's first 24 bytes, or undefined if they aren't a PNG header. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24) return undefined;
  for (let i = 0; i < SIGNATURE.length; i++) if (bytes[i] !== SIGNATURE[i]) return undefined;
  for (let i = 0; i < IHDR.length; i++) if (bytes[12 + i] !== IHDR[i]) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, 24);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width === 0 || height === 0) return undefined;
  return { width, height };
}

/** Why a snapshot Blob is refused, or undefined when it may be decoded. */
export async function checkSnapshot(image: Blob): Promise<string | undefined> {
  if (image.type !== 'image/png') return 'not a PNG';
  if (image.size > FRAME.snapshotMaxBytes) return 'too large';
  const size = pngSize(new Uint8Array(await image.slice(0, 24).arrayBuffer()));
  if (size === undefined) return 'not a PNG';
  if (size.width > FRAME.snapshotMaxSide || size.height > FRAME.snapshotMaxSide)
    return 'too many pixels';
  return undefined;
}
