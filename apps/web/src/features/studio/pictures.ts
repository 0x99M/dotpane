// A listing's pictures, taken in the seller's own browser when a version is published
// (FR-15.10, OQ-117): the pane at its usual size, wide, and as narrow as a phone. Each is the
// pane's own drawing of itself (FrameHost.snapshot), made to fit what the api keeps (a still PNG
// or WebP of at most MARKET.pictureMaxBytes and MARKET.pictureMinSide to pictureMaxSide pixels a
// side). Dotpane's servers never run the pane to draw it.
import type { FrameHost } from '@dotpane/frame-host';
import {
  type FrameSize,
  type ListingPictureKind,
  type Manifest,
  MARKET,
  readImage,
} from '@dotpane/shared';

import { CARD_INSET, frameSize, gridDims } from '../canvas/grid.ts';

/** A cell as the editor's preview draws it. */
const CELL = { width: 80, height: 64 } as const;
/** The inside of a phone's screen: a canvas is one column there. */
const PHONE_WIDTH = 360;
/** Device pixels per CSS pixel in a picture: sharp on the Marketplace's cards. */
const SCALE = 2;
/** Round the card, as on a canvas. */
const CARD_GAP = 2 * CARD_INSET;

export const PICTURE_LABEL: Record<ListingPictureKind, string> = {
  usual: 'Usual size',
  wide: 'Wide',
  phone: 'On a phone',
};

export interface PictureShot {
  kind: ListingPictureKind;
  /** The card's box, in CSS pixels. */
  width: number;
  height: number;
  /** What the pane is told its size is (`dash.onResize`). */
  frame: FrameSize;
}

/**
 * The three sizes a pane is drawn at: its own default, twice as wide (as far as its manifest
 * and a 12-column canvas let it stretch), and one column on a phone.
 */
export function pictureShots(size: Pick<Manifest['size'], 'default' | 'max'>): PictureShot[] {
  const [w, h] = size.default;
  const wideW = Math.max(w, Math.min(w * 2, size.max?.[0] ?? 12, 12));
  const box = (kind: ListingPictureKind, cols: number, gridWidth: number): PictureShot => ({
    kind,
    width: gridWidth - CARD_GAP,
    height: h * CELL.height - CARD_GAP,
    frame: frameSize({ w: cols, h }, gridDims(gridWidth, cols, CELL.height)),
  });
  return [
    box('usual', w, w * CELL.width),
    box('wide', wideW, wideW * CELL.width),
    box('phone', w, PHONE_WIDTH),
  ];
}

export interface TakenPicture {
  kind: ListingPictureKind;
  blob: Blob;
}

/** Why a picture couldn't be taken, in words for the seller. */
export class PictureError extends Error {
  readonly kind: ListingPictureKind;
  constructor(kind: ListingPictureKind, why: string) {
    super(`${PICTURE_LABEL[kind]}: ${why}`);
    this.name = 'PictureError';
    this.kind = kind;
  }
}

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function fits(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.length > MARKET.pictureMaxBytes) return false;
  const info = readImage(bytes);
  return (
    info !== undefined &&
    [info.width, info.height].every(
      (side) => side >= MARKET.pictureMinSide && side <= MARKET.pictureMaxSide,
    )
  );
}

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });

/**
 * The picture as the api keeps it. One that already fits goes as it is; a larger one is drawn
 * smaller, as WebP where the browser can write it and PNG where it can't, until it fits.
 */
export async function fitPicture(blob: Blob): Promise<Blob | undefined> {
  if (fits(new Uint8Array(await blob.arrayBuffer()))) return blob;
  const image = await createImageBitmap(blob);
  try {
    const longest = Math.max(image.width, image.height);
    let factor = Math.min(1, MARKET.pictureMaxSide / longest);
    while (Math.min(image.width, image.height) * factor >= MARKET.pictureMinSide) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * factor);
      canvas.height = Math.round(image.height * factor);
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const [type, quality] of [
        ['image/webp', 0.9],
        ['image/png', undefined],
      ] as const) {
        const out = await encode(canvas, type, quality);
        // A browser that can't write WebP answers with a PNG: the bytes say which it is.
        if (out !== null && fits(new Uint8Array(await out.arrayBuffer()))) return out;
      }
      factor *= 0.8;
    }
    return undefined;
  } finally {
    image.close();
  }
}

/**
 * One picture from a running pane. A pane that has only just loaded isn't ready to draw itself
 * at once, so it is asked again for a few seconds. Parts the pane marks private are covered: the
 * picture is shown to everyone.
 */
export async function takePicture(
  kind: ListingPictureKind,
  host: Pick<FrameHost, 'snapshot'> | undefined,
  patience = { tries: 12, everyMs: 500 },
): Promise<TakenPicture> {
  if (host === undefined) throw new PictureError(kind, 'the pane isn’t running.');
  let last: unknown;
  for (let i = 0; i < patience.tries; i += 1) {
    try {
      const blob = await host.snapshot({ scale: SCALE, hidePrivate: true });
      const fitted = await fitPicture(blob);
      if (fitted === undefined) throw new PictureError(kind, 'the picture is too large to keep.');
      return { kind, blob: fitted };
    } catch (error) {
      if (error instanceof PictureError) throw error;
      last = error;
      const reason = (error as { reason?: unknown }).reason;
      if (reason !== 'not_ready' && reason !== 'busy') break;
      await wait(patience.everyMs);
    }
  }
  const reason = (last as { reason?: unknown } | undefined)?.reason;
  throw new PictureError(
    kind,
    reason === 'not_ready'
      ? 'the pane didn’t finish loading.'
      : reason === 'stopped'
        ? 'the pane stopped.'
        : 'the pane couldn’t draw itself.',
  );
}

/** A file's bytes as base64, the way a picture is sent (as JSON, SEC-13). */
export async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** What a new version would change in what the pane reaches, against the one before it. */
export function reachChange(
  now: readonly string[],
  before: readonly string[] | null | undefined,
): { added: string[]; gone: string[] } | undefined {
  if (before === null || before === undefined) return undefined;
  return {
    added: now.filter((h) => !before.includes(h)),
    gone: before.filter((h) => !now.includes(h)),
  };
}
