'use client';
// Share a canvas or one pane as a picture (FR-16.1–16.4, OQ-100). Each pane draws itself in its
// frame (FrameHost.snapshot); the picture is laid out here, in the browser, and never uploaded.
// It can be copied, downloaded or handed to the device's share menu.
//
// The dialog keeps one size on every tab (OQ-124; `docs/design/app/revamp/ShareSteadyPicture.dc.html`):
// the tabs are in its title row, the picture is beside its options, and each tab's actions are in
// a bar at the bottom.
import type { FrameHost } from '@dotpane/frame-host';
import type { Plan } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, FlushBar } from '../../components/ui/Dialog.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { api, endpoints } from '../../lib/api/index.ts';
import { invitesKey } from '../invite/InviteView.tsx';
import { Tab, TabList, TabPanel, TabsScope } from '../../components/ui/Tabs.tsx';
import { LinkSection } from '../share-link/LinkSection.tsx';
import { PeopleSection } from '../sharing/PeopleSection.tsx';
import {
  BACKGROUND_LABEL,
  type Background,
  BACKGROUNDS,
  paintPicture,
  readPalette,
  type PicturePane,
  type Shape,
  SHAPES,
  snapshotScale,
  layoutPicture,
} from './compose.ts';

export interface SharePane {
  id: string;
  name: string;
  rect: { x: number; y: number; w: number; h: number };
}

export interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canvasName: string;
  panes: readonly SharePane[];
  /** One pane's id to share only that pane; undefined for the whole canvas. */
  paneId: string | undefined;
  frames: ReadonlyMap<string, FrameHost>;
  cellAspect: number;
  cellHeight: number;
  plan: Plan;
  userName: string | null;
  /** The canvas, for its read-only link (FR-17.1); none when sharing one pane. */
  canvasId?: string | undefined;
}

const NAME_KEY = 'dp:share-name';

function readName(fallback: string | null): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? fallback ?? '';
  } catch {
    return fallback ?? '';
  }
}

function fileName(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug === '' ? 'dotpane' : slug}.png`;
}

/** The pane's picture, or undefined (drawn as a card with its name, FR-16.2). */
async function picture(
  host: FrameHost | undefined,
  scale: number,
  hidePrivate: boolean,
): Promise<ImageBitmap | undefined> {
  if (host === undefined) return undefined;
  try {
    const blob = await host.snapshot({ scale, hidePrivate });
    return await createImageBitmap(blob);
  } catch {
    return undefined;
  }
}

function Choice({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        'flex min-h-11 flex-col items-center justify-center rounded-control border px-2 py-1.5 text-[13px] font-bold',
        pressed
          ? 'border-text bg-surface-muted'
          : 'border-border bg-surface hover:border-border-strong',
      )}
    >
      {children}
    </button>
  );
}

function Switch({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cx(
        'flex items-start gap-3 py-1.5',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer',
      )}
    >
      <span className="flex flex-1 flex-col">
        <span className="text-sm font-bold">{label}</span>
        <span className="text-xs text-muted">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="mt-1 h-5 w-5 accent-text"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
    </label>
  );
}

export function ShareDialog(props: ShareDialogProps) {
  const { open, onOpenChange, canvasName, panes, paneId, frames, plan } = props;
  const free = plan === 'free';
  const single = paneId === undefined ? undefined : panes.find((p) => p.id === paneId);
  const [shape, setShape] = useState<Shape>('wide');
  const [background, setBackground] = useState<Background>('glow');
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [hidePrivate, setHidePrivate] = useState(true);
  const [heading, setHeading] = useState(true);
  const [markWanted, setMarkWanted] = useState(true);
  const [byline, setByline] = useState(false);
  // The dialog is mounted when it opens, so these start fresh every time.
  const [name, setName] = useState(() => readName(props.userName));
  const [status, setStatus] = useState('');
  const mark = free || markWanted;

  const subject = useMemo(() => (single === undefined ? panes : [single]), [single, panes]);
  const title = single?.name ?? canvasName;

  // Pictures of the panes: asked again only when the private setting or the scale changes.
  const scale = useMemo(() => {
    if (subject.length === 0) return 1;
    const layout = layoutPicture(
      subject.map((p) => ({ ...p, hidden: false, image: undefined })),
      {
        shape,
        background,
        heading: heading ? title : undefined,
        byline: undefined,
        mark,
        cellAspect: props.cellAspect,
        cellHeight: props.cellHeight,
        font: 'sans-serif',
        palette: readPalette(getComputedStyle(document.documentElement)),
      },
    );
    return snapshotScale(layout);
  }, [subject, shape, background, heading, title, mark, props.cellAspect, props.cellHeight]);
  const imagesKey = `${String(scale)}:${String(hidePrivate)}`;
  const [images, setImages] = useState<{
    key: string;
    map: ReadonlyMap<string, ImageBitmap | undefined>;
  }>({ key: '', map: new Map() });
  useEffect(() => {
    const run = { live: true };
    void Promise.all(
      subject.map(
        async (p) => [p.id, await picture(frames.get(p.id), scale, hidePrivate)] as const,
      ),
    ).then((entries) => {
      if (run.live) setImages({ key: imagesKey, map: new Map(entries) });
    });
    return () => {
      run.live = false;
    };
  }, [subject, frames, scale, hidePrivate, imagesKey]);

  // The picture itself, redrawn on every option change (after the panes' pictures arrive).
  const pictureKey = JSON.stringify([
    images.key,
    [...off],
    shape,
    background,
    heading,
    byline ? name : '',
    mark,
  ]);
  const [result, setResult] = useState<{ key: string; preview: string; png: Blob } | undefined>();
  useEffect(() => {
    if (subject.length === 0 || images.key !== imagesKey) return undefined;
    const run = { live: true };
    void (async () => {
      // Typed as always there; some engines (and test DOMs) have no FontFaceSet.
      const fonts = (document as { fonts?: FontFaceSet }).fonts;
      if (fonts !== undefined) await fonts.ready;
      const { width, height } = SHAPES[shape];
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) return;
      const items: PicturePane[] = subject.map((p) => ({
        ...p,
        hidden: single === undefined && off.has(p.id),
        image: images.map.get(p.id),
      }));
      paintPicture(ctx, items, {
        shape,
        background,
        heading: heading ? title : undefined,
        byline: byline && name.trim() !== '' ? name.trim() : undefined,
        mark,
        cellAspect: props.cellAspect,
        cellHeight: props.cellHeight,
        font: getComputedStyle(document.body).fontFamily,
        palette: readPalette(getComputedStyle(document.documentElement)),
      });
      const png = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/png');
      });
      if (!run.live || png === null) return;
      setResult({ key: pictureKey, preview: canvas.toDataURL('image/png'), png });
    })();
    return () => {
      run.live = false;
    };
  }, [
    pictureKey,
    imagesKey,
    subject,
    single,
    off,
    images,
    shape,
    background,
    heading,
    title,
    byline,
    name,
    mark,
    props.cellAspect,
    props.cellHeight,
  ]);

  const busy = result?.key !== pictureKey;
  const preview = result?.preview;
  const blob = result?.png;
  const file = () =>
    blob === undefined ? undefined : new File([blob], fileName(title), { type: 'image/png' });
  const canShare = (() => {
    const f = file();
    try {
      return (
        f !== undefined &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [f] })
      );
    } catch {
      return false;
    }
  })();

  // FR-16.6: a post carries the user's invite link (FR-16.7). Without it, no post section.
  const invites = useQuery({ queryKey: invitesKey, queryFn: () => api.call(endpoints.invites) });
  const invite = invites.data;
  const [editedText, setEditedText] = useState<string | undefined>();
  const postText =
    editedText ??
    (invite === undefined ? '' : `${title}, made with Dotpane. Make yours: ${invite.link}`);
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(postText);
      setStatus('Text copied.');
    } catch {
      setStatus('This browser didn’t allow copying. Select the text and copy it.');
    }
  };

  const copy = async () => {
    const png = blob;
    if (png === undefined) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setStatus('Copied. Paste it into a post, a chat or a doc.');
    } catch {
      setStatus('This browser didn’t allow copying a picture. Use Download instead.');
    }
  };
  const download = () => {
    const png = blob;
    if (png === undefined) return;
    const url = URL.createObjectURL(png);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(title);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
    setStatus('Downloaded.');
  };
  const share = async () => {
    const f = file();
    if (f === undefined) return;
    try {
      await navigator.share(
        invite === undefined ? { files: [f], title } : { files: [f], title, text: postText },
      );
    } catch {
      // Dismissed by the user, or refused: nothing to say.
    }
  };

  // The post with the invite link is asked for from the bar, and opens under the options.
  const [posting, setPosting] = useState(false);
  const post = useRef<HTMLElement>(null);
  useEffect(() => {
    if (posting) post.current?.scrollIntoView({ block: 'nearest' });
  }, [posting]);

  const saveName = (value: string) => {
    setName(value);
    try {
      localStorage.setItem(NAME_KEY, value);
    } catch {
      // Private mode: the name is kept for this dialog only.
    }
  };

  const pictureTab = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <div className="flex shrink-0 flex-col items-center gap-3 bg-surface-muted p-4 lg:min-h-0 lg:min-w-0 lg:flex-1 lg:shrink lg:p-8">
          {/* From 1024px up the picture is as large as the space beside the options allows. */}
          <div className="grid w-full place-items-center lg:min-h-0 lg:flex-1 lg:grid-rows-[minmax(0,1fr)]">
            {preview === undefined ? (
              <div
                className="aspect-video w-full animate-pulse rounded-control bg-border"
                role="progressbar"
                aria-busy="true"
                aria-label="Making the picture"
              />
            ) : (
              // A picture drawn here as a data URL: nothing for Next to optimise.
              <Image
                unoptimized
                src={preview}
                width={SHAPES[shape].width}
                height={SHAPES[shape].height}
                alt={`Preview of the picture of ${title}${hidePrivate ? ', private values blurred' : ''}`}
                className={cx(
                  // Between 768 and 1024px it is kept short, so the options under it are in view.
                  'h-auto rounded-control shadow-card md:max-lg:max-h-[300px] md:max-lg:w-auto lg:max-h-full lg:w-auto lg:max-w-full',
                  shape === 'wide'
                    ? 'w-full'
                    : shape === 'square'
                      ? 'w-[min(100%,420px)]'
                      : 'w-[min(100%,360px)]',
                  busy && 'opacity-70',
                )}
              />
            )}
          </div>
          <p className="flex flex-wrap justify-center gap-x-2 text-xs text-muted">
            <span>
              {SHAPES[shape].width} × {SHAPES[shape].height} PNG
            </span>
            <span>Made in your browser. It stays on your device.</span>
          </p>
        </div>

        <div className="flex flex-col gap-5 p-4 lg:w-[340px] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-border lg:p-6">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-[13px] font-bold">Shape</legend>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(SHAPES) as Shape[]).map((s) => (
                <Choice
                  key={s}
                  pressed={shape === s}
                  onClick={() => {
                    setShape(s);
                  }}
                >
                  {SHAPES[s].label}
                  <span className="text-[11px] font-semibold text-muted">
                    {SHAPES[s].width} × {SHAPES[s].height}
                  </span>
                </Choice>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-[13px] font-bold">Background</legend>
            <div className="grid grid-cols-4 gap-2">
              {BACKGROUNDS.map((b) => (
                <Choice
                  key={b}
                  pressed={background === b}
                  onClick={() => {
                    setBackground(b);
                  }}
                >
                  {BACKGROUND_LABEL[b]}
                </Choice>
              ))}
            </div>
          </fieldset>
          {single === undefined && panes.length > 1 && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-2 text-[13px] font-bold">Panes in the picture</legend>
              <div className="grid grid-cols-2 gap-x-3">
                {panes.map((p) => (
                  <label
                    key={p.id}
                    className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-text"
                      checked={!off.has(p.id)}
                      onChange={() => {
                        setOff((prev) => {
                          const next = new Set(prev);
                          if (next.has(p.id)) next.delete(p.id);
                          else next.add(p.id);
                          return next;
                        });
                      }}
                    />
                    <span className="truncate">{p.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted">A pane you leave out stays an empty space.</p>
            </fieldset>
          )}
          <div className="flex flex-col">
            <Switch
              label="Blur private values"
              hint="Money, names and titles the panes mark as private. A pane you wrote is blurred only where it marks itself."
              checked={hidePrivate}
              onChange={setHidePrivate}
            />
            <Switch
              label={single === undefined ? 'Show the canvas name' : 'Show the pane name'}
              hint="A heading at the top of the picture."
              checked={heading}
              onChange={setHeading}
            />
            <Switch
              label="Show my name"
              hint="“by …” after the heading."
              checked={byline}
              onChange={setByline}
            />
            {byline && (
              <Input
                label="Your name"
                hideLabel
                value={name}
                maxLength={60}
                placeholder="Your name"
                onChange={(e) => {
                  saveName(e.target.value);
                }}
              />
            )}
            <Switch
              label="Made with Dotpane"
              hint={
                free
                  ? 'Stays on with Free. Pro and up can turn it off.'
                  : 'A small mark and dotpane.com at the bottom.'
              }
              checked={mark}
              disabled={free}
              onChange={setMarkWanted}
            />
          </div>
          {invite !== undefined && posting && (
            <section
              ref={post}
              aria-labelledby="share-post"
              className="flex flex-col gap-2 border-t border-border pt-4"
            >
              <h3 id="share-post" className="text-[13px] font-bold">
                Post it with your invite link
              </h3>
              <p className="text-xs text-muted">
                For every three people who join through it and stay on a paid plan for a month, you
                get a month free.
              </p>
              <Textarea
                label="Text for your post"
                hideLabel
                rows={3}
                value={postText}
                onChange={(e) => {
                  setEditedText(e.target.value);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void copyText()}>
                  Copy text
                </Button>
                {postTargets(postText, invite.link).map((t) => (
                  <a
                    key={t.label}
                    href={t.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center rounded-pill border border-border px-3 text-[13px] font-bold hover:border-border-strong"
                  >
                    {t.label}
                  </a>
                ))}
              </div>
              <p className="text-xs text-muted">
                Copy the picture, open the post, then paste it in.
              </p>
            </section>
          )}
        </div>
      </div>
      <FlushBar>
        {invite !== undefined && !posting && (
          <p className="text-[13px] text-muted">
            Posting it?{' '}
            <button
              type="button"
              className="font-bold text-text underline decoration-border-strong underline-offset-2 hover:decoration-text"
              onClick={() => {
                setPosting(true);
              }}
            >
              Add your invite link
            </button>
          </p>
        )}
        <p aria-live="polite" className="min-w-0 text-[13px] font-semibold">
          {status}
        </p>
        <span className="flex-1" />
        {canShare && (
          <Button disabled={busy} onClick={() => void share()}>
            Share…
          </Button>
        )}
        <Button disabled={busy} onClick={download}>
          Download PNG
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void copy()}>
          Copy picture
        </Button>
      </FlushBar>
    </div>
  );

  // FR-16 (a picture), FR-20 (people) and FR-17 (a link), for a canvas; one pane is a picture.
  const ways = single === undefined && props.canvasId !== undefined ? props.canvasId : undefined;
  const dialog = (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setStatus('');
        onOpenChange(next);
      }}
      title={`Share “${title}”`}
      layout="browser"
      size="wide"
      titleBeside={
        ways === undefined ? undefined : (
          <div className="flex md:justify-center">
            <TabList label="Ways to share" boxed>
              <Tab value="picture">Picture</Tab>
              <Tab value="people">People</Tab>
              <Tab value="link">Link</Tab>
            </TabList>
          </div>
        )
      }
    >
      {ways === undefined ? (
        pictureTab
      ) : (
        <>
          <TabPanel value="picture" fill>
            {pictureTab}
          </TabPanel>
          <TabPanel value="people" fill>
            <PeopleSection canvasId={ways} />
          </TabPanel>
          <TabPanel value="link" fill>
            <LinkSection canvasId={ways} />
          </TabPanel>
        </>
      )}
    </Dialog>
  );
  // The tabs' list is in the dialog's title row and their panels in its body, so their scope is
  // around the whole dialog.
  return ways === undefined ? dialog : <TabsScope defaultValue="picture">{dialog}</TabsScope>;
}

/** Where a post goes (FR-16.6): X with the text, LinkedIn with the link, and an email. */
export function postTargets(text: string, link: string): { label: string; href: string }[] {
  const x = new URL('https://x.com/intent/post');
  x.searchParams.set('text', text);
  const linkedIn = new URL('https://www.linkedin.com/sharing/share-offsite/');
  linkedIn.searchParams.set('url', link);
  return [
    { label: 'Post on X', href: x.toString() },
    { label: 'Post on LinkedIn', href: linkedIn.toString() },
    {
      label: 'Email',
      href: `mailto:?subject=${encodeURIComponent('Dotpane')}&body=${encodeURIComponent(text)}`,
    },
  ];
}
