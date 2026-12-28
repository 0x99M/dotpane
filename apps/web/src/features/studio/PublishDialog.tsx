'use client';
// Publishing a version of a listing (FR-15.3, FR-15.10; OQ-116, screen 22; OQ-117). The dialog
// says what happens in three steps, runs the pane's newest saved version at three sizes, says
// what it reaches and whether that changed, and asks what's new. On Publish it takes the three
// pictures from the panes as they show, publishes the version, then sends the pictures for it.
import type { FrameHost } from '@dotpane/frame-host';
import {
  effectiveProps,
  type JsonValue,
  type ListingPictureKind,
  type SellerListing,
} from '@dotpane/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useMe } from '../../lib/hooks.ts';
import { missingSlots } from '../canvas/pane-state.ts';
import { marketKeys } from '../market/parts.tsx';
import { PaneFrame } from '../panes/PaneFrame.tsx';
import { studioKeys } from './keys.ts';
import {
  base64Of,
  PICTURE_LABEL,
  PictureError,
  type PictureShot,
  pictureShots,
  reachChange,
  takePicture,
  type TakenPicture,
} from './pictures.ts';

/** How wide a pane is shown in the dialog, at most: the picture is taken at its real size. */
const STAGE = { width: 232, height: 150 } as const;

type Progress =
  | { at: 'idle' }
  | { at: 'working'; what: string }
  /** The pictures couldn't be taken; nothing is published yet. */
  | { at: 'no-pictures'; why: string }
  /** The version is published; some pictures aren't saved. */
  | { at: 'unsaved'; version: number; why: string; left: TakenPicture[] }
  | { at: 'failed'; why: string };

function Stage({ shot, children }: { shot: PictureShot; children: React.ReactNode }) {
  const scale = Math.min(1, STAGE.width / shot.width, STAGE.height / shot.height);
  return (
    <figure className="flex min-w-0 flex-col items-center gap-1.5">
      <div
        className="flex items-center justify-center rounded-row bg-surface-muted p-2"
        style={{ width: STAGE.width + 16, height: STAGE.height + 16, maxWidth: '100%' }}
      >
        <div
          className="relative shrink-0"
          style={{ width: shot.width * scale, height: shot.height * scale }}
        >
          <div
            className="absolute top-0 left-0 origin-top-left overflow-hidden rounded-pane bg-surface shadow-card"
            style={{
              width: shot.width,
              height: shot.height,
              transform: `scale(${String(scale)})`,
            }}
          >
            {children}
          </div>
        </div>
      </div>
      <figcaption className="text-xs font-bold text-muted">{PICTURE_LABEL[shot.kind]}</figcaption>
    </figure>
  );
}

const STEP_N =
  'grid size-6 shrink-0 place-items-center rounded-pill bg-text text-xs font-extrabold text-on-dark';

function Step({
  n,
  title,
  text,
  children,
}: {
  n: number;
  title: string;
  text: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span aria-hidden="true" className={STEP_N}>
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm">
          <span className="font-extrabold">{title}</span> <span className="text-muted">{text}</span>
        </p>
        {children}
      </div>
    </li>
  );
}

const hostList = (hosts: readonly string[]) => hosts.join(', ');

export function PublishDialog({
  listing,
  reaches,
  onOpenChange,
}: {
  listing: SellerListing | undefined;
  /** What the listing's newest version reaches; null before its first, undefined if unknown. */
  reaches: readonly string[] | null | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const [notes, setNotes] = useState('');
  const [progress, setProgress] = useState<Progress>({ at: 'idle' });
  const hosts = useRef(new Map<ListingPictureKind, FrameHost>());
  const paneId = listing?.paneId ?? undefined;

  const pane = useQuery({
    queryKey: ['panes', paneId, 'for-publishing'],
    queryFn: () => api.call(endpoints.getPane, { params: { id: paneId ?? '' } }),
    enabled: paneId !== undefined,
    staleTime: 0,
  });
  const number = pane.data?.versions.reduce((max, v) => Math.max(max, v.number), 0) ?? 0;
  const version = useQuery({
    queryKey: ['panes', paneId, 'version', number],
    queryFn: () =>
      api.call(endpoints.getVersion, { params: { id: paneId ?? '', number: String(number) } }),
    enabled: paneId !== undefined && number > 0,
  });

  const next = (listing?.latestVersion ?? 0) + 1;
  const first = listing?.latestVersion === null || listing?.latestVersion === undefined;
  const manifest = version.data?.manifest;
  // Made once for a version: a frame is mounted again when its code is a new object, and a
  // frame that is mounted again while its picture is taken has nothing to draw.
  const run = useMemo(() => {
    if (version.data === undefined) return undefined;
    const { html, css, js, manifest: m } = version.data;
    return {
      code: { html, css, js },
      props: effectiveProps(m, {}) as Record<string, JsonValue>,
      shots: pictureShots(m.size),
      network: m.network,
    };
  }, [version.data]);
  const change = manifest === undefined ? undefined : reachChange(manifest.network, reaches);
  const needsKeys =
    manifest === undefined || pane.data === undefined
      ? []
      : missingSlots(manifest, pane.data.previewBindings);
  const working = progress.at === 'working';

  const close = () => {
    setNotes('');
    setProgress({ at: 'idle' });
    onOpenChange(false);
  };
  const done = (name: string, published: number) => {
    void client.invalidateQueries({ queryKey: studioKeys.all });
    void client.invalidateQueries({ queryKey: marketKeys.all });
    // LR-51: Dotpane reviews each version before buyers see it.
    toast({
      title: `${name} version ${String(published)} is waiting for review`,
      description: 'Buyers see it once Dotpane has looked at it.',
    });
    close();
  };

  /** Sends what is left; stops at the first that isn't kept and says why. */
  const send = async (id: string, name: string, published: number, taken: TakenPicture[]) => {
    for (const [i, picture] of taken.entries()) {
      setProgress({ at: 'working', what: 'Saving its pictures…' });
      try {
        await api.call(endpoints.putListingPicture, {
          params: { id, kind: picture.kind },
          body: { data: await base64Of(picture.blob) },
        });
      } catch (error) {
        void client.invalidateQueries({ queryKey: studioKeys.all });
        setProgress({
          at: 'unsaved',
          version: published,
          why: errorMessage(error),
          left: taken.slice(i),
        });
        return;
      }
    }
    done(name, published);
  };

  const publish = async (withPictures: boolean) => {
    if (listing === undefined) return;
    const taken: TakenPicture[] = [];
    if (withPictures) {
      setProgress({ at: 'working', what: 'Taking its pictures…' });
      try {
        // One at a time: three panes drawing themselves at once is slow on a small computer.
        for (const shot of run?.shots ?? [])
          taken.push(await takePicture(shot.kind, hosts.current.get(shot.kind)));
      } catch (error) {
        setProgress({
          at: 'no-pictures',
          why: error instanceof PictureError ? error.message : 'The pane couldn’t draw itself.',
        });
        return;
      }
    }
    setProgress({ at: 'working', what: 'Publishing…' });
    let published: number;
    try {
      const result = await api.call(endpoints.publishListing, {
        params: { id: listing.id },
        body: { notes: notes.trim() },
      });
      published = result.version;
    } catch (error) {
      setProgress({ at: 'failed', why: errorMessage(error) });
      return;
    }
    await send(listing.id, listing.name, published, taken);
  };

  let stages;
  if (paneId === undefined) stages = null;
  else if (pane.isError || version.isError)
    stages = (
      <p role="alert" className="text-sm text-danger">
        {errorMessage(pane.error ?? version.error)}
      </p>
    );
  else if (pane.data === undefined || run === undefined || me.data === undefined)
    stages = <Skeleton className="h-44" />;
  else {
    const pictures = pane.data.pictures;
    const minRefreshSeconds = me.data.limits.minRefreshSeconds;
    stages = (
      <>
        <div
          role="group"
          aria-label="The pane at three sizes"
          className="flex flex-wrap justify-center gap-3 sm:justify-start"
        >
          {run.shots.map((shot) => (
            <Stage key={shot.kind} shot={shot}>
              <PaneFrame
                title={`${listing?.name ?? 'The pane'}, ${PICTURE_LABEL[shot.kind].toLowerCase()}`}
                context={{ type: 'preview', paneId }}
                code={run.code}
                props={run.props}
                size={shot.frame}
                minRefreshSeconds={minRefreshSeconds}
                network={run.network}
                pictures={pictures}
                console="canvas"
                interactive={false}
                onHost={(host) => {
                  if (host === null) hosts.current.delete(shot.kind);
                  else hosts.current.set(shot.kind, host);
                }}
              />
            </Stage>
          ))}
        </div>
        <p className="text-xs text-muted">
          The pictures are taken as the pane shows here when you press Publish, so wait until it
          looks right. Parts it marks private are covered.
        </p>
        {needsKeys.length > 0 && (
          <p className="rounded-row bg-warning-soft p-3 text-[13px]">
            This pane needs a key to show its data ({needsKeys.join(', ')}).{' '}
            <Link href={`/panes/${paneId}`} className="font-bold underline">
              Choose one in the editor’s test values
            </Link>
            , then come back to publish.
          </p>
        )}
      </>
    );
  }

  const ready = stages !== null && run !== undefined && !pane.isError && !version.isError;
  let footer;
  if (progress.at === 'unsaved')
    footer = (
      <>
        <Button onClick={close}>Close</Button>
        <Button
          variant="primary"
          onClick={() => {
            if (listing !== undefined)
              void send(listing.id, listing.name, progress.version, progress.left);
          }}
        >
          Try again
        </Button>
      </>
    );
  else
    footer = (
      <>
        <Button onClick={close} disabled={working}>
          Cancel
        </Button>
        {progress.at === 'no-pictures' && (
          <Button
            onClick={() => {
              void publish(false);
            }}
          >
            Publish without pictures
          </Button>
        )}
        <Button
          variant="primary"
          disabled={!ready}
          loading={working}
          onClick={() => {
            void publish(true);
          }}
        >
          {progress.at === 'no-pictures' ? 'Try again' : 'Publish'}
        </Button>
      </>
    );

  return (
    <Dialog
      open={listing !== undefined}
      onOpenChange={(open) => {
        if (!open && !working) close();
      }}
      size="wide"
      title={
        first
          ? `Publish ${listing?.name ?? ''}?`
          : `Publish version ${String(next)} of ${listing.name}?`
      }
      // Which listing, which version and how it is sold, in the title row (OQ-129).
      lead={<PaneLead name={listing?.name ?? ''} />}
      {...(listing === undefined
        ? {}
        : {
            titleNote: `Version ${String(first ? 1 : next)} · ${listing.access === 'free' ? 'free' : 'paid, with a key'}`,
          })}
      footer={footer}
    >
      <div className="flex flex-col gap-4">
        <ol className="flex flex-col gap-4">
          <Step
            n={1}
            title="We take its pictures now"
            text="From the pane running in your browser, at three sizes."
          >
            {stages}
          </Step>
          <Step
            n={2}
            title="Dotpane reviews it"
            text={
              listing?.liveVersion === null || listing?.liveVersion === undefined
                ? 'Buyers see it once it’s approved.'
                : `Buyers keep seeing version ${String(listing.liveVersion)} until it’s approved.`
            }
          />
          {first ? (
            <Step
              n={3}
              title="It goes on the Marketplace"
              text="With its pictures and what it reaches, under your name."
            />
          ) : (
            <Step
              n={3}
              title="Buyers are offered the update"
              text={
                listing.buyers + listing.copies === 0
                  ? 'Nobody has it yet.'
                  : `${listing.copies === 1 ? '1 copy is' : `${String(listing.copies)} copies are`} in use. Nothing changes for them until they accept.`
              }
            />
          )}
        </ol>
        {manifest !== undefined && (
          <p className="rounded-row bg-surface-muted p-3 text-[13px]">
            <span className="font-bold">
              {manifest.network.length === 0
                ? 'It reaches nothing outside Dotpane'
                : `It reaches ${hostList(manifest.network)}`}
            </span>
            {change !== undefined && (
              <span className={cx(change.added.length > 0 ? 'text-text' : 'text-muted')}>
                {change.added.length === 0 && change.gone.length === 0
                  ? ` · same as version ${String(listing?.latestVersion ?? 0)}`
                  : `${change.added.length > 0 ? ` · new in this version: ${hostList(change.added)}` : ''}${change.gone.length > 0 ? ` · no longer: ${hostList(change.gone)}` : ''}`}
              </span>
            )}
          </p>
        )}
        <Textarea
          label="What’s new (optional)"
          rows={3}
          maxLength={500}
          value={notes}
          disabled={working || progress.at === 'unsaved'}
          onChange={(e) => {
            setNotes(e.target.value);
          }}
        />
        <div aria-live="polite" className="empty:hidden">
          {progress.at === 'working' && <p className="text-sm text-muted">{progress.what}</p>}
        </div>
        {progress.at === 'no-pictures' && (
          <p role="alert" className="text-sm text-danger">
            The pictures couldn’t be taken. {progress.why} Nothing is published yet. Without
            pictures the Marketplace shows the pane’s first letter.
          </p>
        )}
        {progress.at === 'unsaved' && (
          <p role="alert" className="text-sm text-danger">
            Version {progress.version} is waiting for review, but{' '}
            {progress.left.length === 1 ? 'one picture wasn’t' : 'its pictures weren’t'} saved:{' '}
            {progress.why}
          </p>
        )}
        {progress.at === 'failed' && (
          <p role="alert" className="text-sm text-danger">
            {progress.why}
          </p>
        )}
      </div>
    </Dialog>
  );
}
