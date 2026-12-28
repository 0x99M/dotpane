'use client';
// Saving a picture of today's first rows (FR-21.9, OQ-160): all of them, with your own pane sharp
// and the others blurred, or your pane alone. The last two need your pane to be in them today. The picture is drawn in this browser from the panes on the page and is never uploaded.
import type { FrameHost } from '@dotpane/frame-host';
import { useEffect, useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { cx } from '../../components/ui/cx.ts';
import {
  layoutWallPicture,
  paintWallPicture,
  readWallColors,
  WALL_PICTURE_SHAPES,
  type WallPictureKind,
  type WallPicturePlacement,
  type WallPictureShape,
} from './wall-picture.ts';

const KINDS: { kind: WallPictureKind; title: string; text: string }[] = [
  { kind: 'wall', title: 'The first rows', text: 'Today’s first rows, every pane sharp.' },
  { kind: 'focus', title: 'My pane in focus', text: 'Your pane sharp, the others blurred.' },
  { kind: 'alone', title: 'My pane alone', text: 'Just your pane, at twice its size.' },
];

export function WallPictureDialog({
  open,
  onClose,
  day,
  placements,
  hosts,
  mine,
  whyNotMine,
}: {
  open: boolean;
  onClose: () => void;
  /** `YYYY-MM-DD`, for the caption and the file's name. */
  day: string;
  placements: readonly WallPicturePlacement[];
  /** The running panes of the wall, by id: each draws its own picture. */
  hosts: ReadonlyMap<string, FrameHost>;
  /** The visitor's own pane, when it is in today's first rows. */
  mine: string | undefined;
  /** Why "my pane" can't be chosen, when it can't. */
  whyNotMine: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [kind, setKind] = useState<WallPictureKind>('wall');
  const [shape, setShape] = useState<WallPictureShape>('wall');
  // What was drawn last, and how it went: anything else asked for since is still being drawn.
  const [drawn, setDrawn] = useState<{ key: string; state: 'ready' | 'failed' }>();
  const chosen: WallPictureKind = mine === undefined ? 'wall' : kind;
  const key = `${chosen} ${shape}`;
  const state = open && drawn?.key === key ? drawn.state : 'drawing';

  useEffect(() => {
    if (!open) return undefined;
    const run = { stale: false };
    void (async () => {
      const layout = layoutWallPicture(placements, chosen, shape, mine);
      const images = new Map<string, CanvasImageSource>();
      // One at a time: a frame draws its picture on the page's own thread.
      for (const pane of layout.panes) {
        const host = hosts.get(pane.id);
        if (host === undefined) continue;
        try {
          images.set(
            pane.id,
            await createImageBitmap(await host.snapshot({ scale: 2, hidePrivate: false })),
          );
        } catch {
          // A pane that can't draw itself leaves an empty card.
        }
        if (run.stale) return;
      }
      const element = canvas.current;
      const ctx = element?.getContext('2d');
      if (element == null || ctx == null) {
        setDrawn({ key, state: 'failed' });
        return;
      }
      element.width = layout.width;
      element.height = layout.height;
      const style = getComputedStyle(document.documentElement);
      paintWallPicture(ctx, layout, images, {
        colors: readWallColors(style),
        font: getComputedStyle(document.body).fontFamily,
        left: `The public canvas · ${new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`,
        right: 'dotpane.com',
      });
      setDrawn({ key, state: 'ready' });
    })();
    return () => {
      run.stale = true;
    };
  }, [open, key, chosen, shape, mine, placements, hosts, day]);

  const blob = () =>
    new Promise<Blob | null>((resolve) => {
      if (canvas.current === null) resolve(null);
      else canvas.current.toBlob(resolve, 'image/png');
    });
  const download = async () => {
    const png = await blob();
    if (png === null) return;
    const url = URL.createObjectURL(png);
    const link = document.createElement('a');
    link.href = url;
    link.download = `dotpane-wall-${day}.png`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const [copied, setCopied] = useState<boolean | undefined>();
  const copy = async () => {
    const png = await blob();
    try {
      if (png === null) throw new Error('no picture');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Save a picture of today’s wall"
      size="wide"
      ruled
    >
      <div className="flex flex-col gap-6 md:flex-row">
        <div className="grid min-w-0 place-items-center rounded-control bg-surface-muted p-3 md:flex-1">
          <canvas
            ref={canvas}
            role="img"
            aria-label={
              state === 'ready' ? 'The picture as it will be saved' : 'Drawing the picture'
            }
            className={cx('max-h-[52vh] max-w-full rounded-row', state !== 'ready' && 'opacity-40')}
          />
        </div>
        <div className="flex flex-col gap-4 md:w-[310px] md:shrink-0">
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">
              What is in the picture
            </legend>
            {KINDS.map((k) => {
              const off = k.kind !== 'wall' && mine === undefined;
              return (
                <label
                  key={k.kind}
                  className={cx(
                    'flex cursor-pointer gap-3 rounded-row px-3 py-2.5',
                    chosen === k.kind && 'bg-surface-muted',
                    off && 'cursor-not-allowed opacity-55',
                  )}
                >
                  <input
                    type="radio"
                    name="wall-picture-kind"
                    className="mt-1 accent-text"
                    checked={chosen === k.kind}
                    disabled={off}
                    onChange={() => {
                      setKind(k.kind);
                    }}
                  />
                  <span>
                    <span className="block text-sm font-bold">{k.title}</span>
                    <span className="block text-[13px] text-muted">
                      {off ? whyNotMine : k.text}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <div role="group" aria-label="Shape" className="flex flex-wrap gap-1.5">
            {(Object.keys(WALL_PICTURE_SHAPES) as WallPictureShape[]).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={shape === s}
                onClick={() => {
                  setShape(s);
                }}
                className={cx(
                  'min-h-9 rounded-pill px-3.5 text-[13px] font-bold',
                  shape === s ? 'bg-text text-on-dark' : 'bg-surface-muted',
                )}
              >
                {WALL_PICTURE_SHAPES[s].label}
              </button>
            ))}
          </div>
          <span className="flex-1" />
          <div className="flex gap-2">
            <Button disabled={state !== 'ready'} onClick={() => void copy()}>
              <Icon name="copy" size={18} />
              Copy
            </Button>
            <Button
              variant="primary"
              className="flex-1"
              disabled={state !== 'ready'}
              onClick={() => void download()}
            >
              Download PNG
            </Button>
          </div>
          <p className="text-center text-xs text-muted" role="status">
            {state === 'failed'
              ? 'The picture couldn’t be drawn in this browser.'
              : copied === true
                ? 'Copied.'
                : copied === false
                  ? 'This browser couldn’t copy the picture. Download it instead.'
                  : 'Made in your browser. Nothing is uploaded.'}
          </p>
        </div>
      </div>
    </Dialog>
  );
}
