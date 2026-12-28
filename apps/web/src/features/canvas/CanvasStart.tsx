'use client';
// An empty dashboard (OQ-149, design A): where the one card "This canvas is empty." was, three
// ways to put a first pane on it, and four Gallery panes that need no key and no setting, each
// added to this canvas in one click. The four are named here, with their pictures, so an empty
// canvas still asks the api for nothing until the user acts (LR-59); TC-CV-031 holds their names
// to the Gallery's and holds each to a pane that needs no key and no host.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Icon, type IconName } from '../../components/ui/Icon.tsx';
import { PanePicture } from '../../components/ui/PaneThumb.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { queryKeys } from '../../lib/query.ts';

/** Gallery panes that run as they are: no key, no host, every setting with a default. */
export const STARTERS: readonly { slug: string; name: string }[] = [
  { slug: 'clock', name: 'Clock' },
  { slug: 'month-calendar', name: 'Month calendar' },
  { slug: 'markdown-notes', name: 'Markdown note' },
  { slug: 'focus-timer', name: 'Focus timer' },
];

// A card that lifts a little under the pointer, and not at all for someone who asked for less motion.
const LIFT =
  'transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-overlay motion-reduce:transition-none motion-reduce:hover:translate-y-0';

function Way({
  icon,
  first = false,
  title,
  children,
  action,
}: {
  icon: IconName;
  /** The way most people start: its icon is on the accent. */
  first?: boolean;
  title: string;
  children: string;
  action: React.ReactNode;
}) {
  return (
    <li className={cx('flex flex-col gap-2.5 rounded-pane bg-surface p-5 shadow-card', LIFT)}>
      <span
        aria-hidden="true"
        className={cx(
          'grid h-10 w-10 place-items-center rounded-pill',
          first ? 'bg-accent text-on-accent' : 'bg-surface-muted',
        )}
      >
        <Icon name={icon} size={20} strokeWidth={1.8} />
      </span>
      <h3 className="mt-0.5 text-[17px] font-extrabold tracking-[-0.02em]">{title}</h3>
      <p className="flex-1 text-sm text-muted">{children}</p>
      <div className="mt-1.5">{action}</div>
    </li>
  );
}

export interface CanvasStartProps {
  canvasId: string;
  canvasName: string;
  /** Opens "Add pane" at the Gallery, or at the user's own panes. */
  onBrowse: (from: 'all' | 'mine') => void;
  /** Saves the canvas's layout before a pane is placed. */
  before: () => Promise<void>;
  /** A starter pane was added to this canvas. */
  onAdded: () => Promise<unknown>;
}

export function CanvasStart({ canvasId, canvasName, onBrowse, before, onAdded }: CanvasStartProps) {
  const client = useQueryClient();
  const toast = useToast();
  const add = useMutation({
    mutationFn: async (starter: { slug: string; name: string }) => {
      await before();
      return api.call(endpoints.useGalleryPane, {
        params: { slug: starter.slug },
        // No settings and no keys: each of the four runs on its defaults.
        body: { name: starter.name, canvasId, props: {}, slots: {} },
      });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['panes'], exact: true }),
        client.invalidateQueries({ queryKey: queryKeys.canvases }),
        onAdded(),
      ]);
    },
    onError: (error, starter) => {
      toast({
        title: `Couldn’t add ${starter.name}`,
        description: errorMessage(error),
        tone: 'danger',
      });
    },
  });

  return (
    <div className="mx-auto flex max-w-[940px] flex-col gap-5 pt-2 md:pt-4">
      <div className="text-center">
        <h2 className="text-[26px] font-extrabold tracking-[-0.035em] md:text-[32px]">
          Start your canvas
        </h2>
        <p className="mt-1.5 text-[15px] text-muted">
          {canvasName} is empty. Add a pane and it takes a place on this grid.
        </p>
      </div>

      <ul aria-label="Ways to add a pane" className="grid gap-4 md:grid-cols-3">
        <Way
          icon="gallery"
          first
          title="Add from the Gallery"
          action={
            <Button
              variant="primary"
              onClick={() => {
                onBrowse('all');
              }}
            >
              Browse the Gallery
            </Button>
          }
        >
          More than 400 ready-made panes: clocks, calendars, status pages, pull requests, sales.
        </Way>
        <Way
          icon="pencil"
          title="Write your own"
          action={
            <Link href="/panes" className={buttonClasses('secondary')}>
              Write a pane
            </Link>
          }
        >
          HTML, CSS and JS in the editor, with a live preview beside the code. New pane is in My
          panes.
        </Way>
        <Way
          icon="panes"
          title="Use one of My panes"
          action={
            <Button
              onClick={() => {
                onBrowse('mine');
              }}
            >
              Choose from My panes
            </Button>
          }
        >
          Panes you already wrote or added. One pane can be on many canvases.
        </Way>
      </ul>

      <section
        aria-labelledby="canvas-starters"
        className="rounded-pane bg-surface p-5 shadow-card md:p-6"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h3 id="canvas-starters" className="text-base font-extrabold tracking-[-0.02em]">
            Good ones to start with
          </h3>
          <p className="text-[13px] text-muted">No key needed</p>
        </div>
        <ul className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {STARTERS.map((starter) => {
            const adding = add.isPending && add.variables.slug === starter.slug;
            return (
              <li key={starter.slug} className="group flex flex-col gap-2.5">
                <div className="grid h-[136px] place-items-center overflow-hidden rounded-control bg-stage">
                  <PanePicture
                    slug={starter.slug}
                    loading="eager"
                    className="max-h-[112px] max-w-[84%] rounded-[9px] shadow-card transition-transform duration-200 group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                    fallback={<span className="text-sm font-bold text-muted">{starter.name}</span>}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-bold">{starter.name}</span>
                  <Button
                    size="sm"
                    aria-label={`Add ${starter.name}`}
                    disabled={add.isPending}
                    loading={adding}
                    onClick={() => {
                      add.mutate(starter);
                    }}
                  >
                    {adding ? 'Adding…' : '+ Add'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
