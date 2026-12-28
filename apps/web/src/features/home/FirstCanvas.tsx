'use client';
// The first canvas (OQ-119; `docs/design/app/revamp/FirstRun.dc.html`): what `/` shows an account
// with no canvas. The name, the kind and "Create canvas" are on the page, with no dialog; beside
// them a sample canvas made of Gallery panes' pictures shows what is about to be made. It follows
// the chosen kind and carries the name as it is typed.
import type { CanvasKind } from '@dotpane/shared';
import { CANVAS } from '@dotpane/shared/constants';
import Link from 'next/link';
import { type SubmitEvent, useState } from 'react';

import { KindPicker } from '../../components/shell/KindPicker.tsx';
import { useCreateCanvas } from '../../components/shell/useCreateCanvas.ts';
import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Icon, type IconName } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { PanePicture } from '../../components/ui/PaneThumb.tsx';
import { errorMessage } from '../../lib/api/index.ts';

// A Gallery picture is as wide as its pane's columns: 3, 4 or 6 of them, and one height.
const NARROW = 'col-span-3 aspect-[624/584]';
const MEDIUM = 'col-span-4 aspect-[840/584]';
const WIDE = 'col-span-6 aspect-[1272/584]';

/** The sample dashboard, in reading order. Every one is a Gallery pane with a picture. */
const DASHBOARD = [
  { slug: 'clock', shape: NARROW },
  { slug: 'todoist-today', shape: MEDIUM },
  { slug: 'focus-timer', shape: NARROW },
  { slug: 'kanban-board', shape: WIDE },
  { slug: 'markdown-notes', shape: MEDIUM },
  { slug: 'habit-tracker', shape: NARROW },
  { slug: 'month-calendar', shape: NARROW },
] as const;

/** The same panes on a board: anywhere, at 60%, the clock running off the edge. */
const BOARD = [
  { slug: 'todoist-today', place: 'top-[14%] left-[5%] w-[26%] aspect-[840/584]' },
  { slug: 'kanban-board', place: 'top-[14%] left-[33.5%] w-[38%] aspect-[1272/584]' },
  { slug: 'clock', place: 'top-[6%] left-[80%] w-[28%] aspect-[624/584]' },
  { slug: 'markdown-notes', place: 'top-[48%] left-[8%] w-[30%] aspect-[840/584]' },
  { slug: 'focus-timer', place: 'top-[46%] left-[44%] w-[21%] aspect-[624/584]' },
  { slug: 'habit-tracker', place: 'top-[50%] left-[70%] w-[24%] aspect-[624/584]' },
  { slug: 'month-calendar', place: 'top-[77%] left-[24%] w-[20%] aspect-[624/584]' },
] as const;

/** The Gallery panes the sample shows: each needs its picture (home.test.tsx checks the files). */
export const SAMPLE_SLUGS: readonly string[] = DASHBOARD.map((pane) => pane.slug);

const SAMPLE_TEXT: Record<CanvasKind, { label: string; line: string }> = {
  dashboard: {
    label:
      'A sample dashboard: a clock, today’s tasks, a focus timer, a kanban board, notes, habits and a calendar, lined up in columns, with room for one more pane',
    line: 'A sample dashboard. Yours starts empty: you add the panes.',
  },
  board: {
    label:
      'A sample board: panes placed freely on dots, two of them grouped in a section named This week, zoomed out to 60%',
    line: 'A sample board. Yours starts empty: you place the panes where you like.',
  },
};

// A white tile the size of its pane: the picture fills it, and a picture that can't be had
// leaves the tile, so the sample keeps its shape.
const TILE = 'overflow-hidden bg-surface shadow-card';
const PICTURE = 'block h-full w-full object-cover';

function SampleCanvas({ name, kind }: { name: string; kind: CanvasKind }) {
  const typed = name.trim();
  return (
    <div className="mr-2 mb-2 ml-2 flex min-w-0 flex-col justify-center gap-4 overflow-hidden rounded-control bg-stage bg-[radial-gradient(var(--color-grid-dot)_1.2px,transparent_1.2px)] bg-[length:24px_24px] p-4 @4xl:mt-3 @4xl:mr-3 @4xl:mb-3 @4xl:ml-0 @4xl:p-7">
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4">
        {/* The form's own values, drawn as the canvas's header: said once, by the form. */}
        <div aria-hidden="true" className="flex items-center justify-between gap-3">
          <span
            className={cx(
              'min-w-0 truncate text-xl font-extrabold tracking-[-0.03em]',
              typed === '' && 'text-muted',
            )}
          >
            {typed === '' ? 'Your canvas' : typed}
          </span>
          <span className="shrink-0 rounded-pill bg-surface px-3 py-1.5 text-xs font-bold">
            {kind === 'board' ? 'Board' : 'Dashboard'}
          </span>
        </div>

        {kind === 'dashboard' ? (
          <div
            role="img"
            aria-label={SAMPLE_TEXT.dashboard.label}
            className="grid grid-cols-10 items-start gap-1.5 @4xl:gap-2.5"
          >
            {DASHBOARD.map((pane) => (
              <span key={pane.slug} className={cx(TILE, 'rounded-[10px]', pane.shape)}>
                <PanePicture slug={pane.slug} className={PICTURE} loading="eager" />
              </span>
            ))}
            <span className="col-span-4 grid place-items-center self-stretch rounded-[10px] border-2 border-dashed border-border-strong text-muted">
              <Icon name="plus" size={22} />
            </span>
          </div>
        ) : (
          <div role="img" aria-label={SAMPLE_TEXT.board.label} className="relative aspect-[6/5]">
            <span className="absolute top-[3%] left-[2%] h-[38%] w-[72%] rounded-[14px] border-[1.5px] border-section-lime bg-section-lime-soft" />
            <span className="absolute top-[5%] left-[4%] rounded-pill bg-section-lime px-2 py-0.5 text-[11px] font-bold text-on-accent">
              This week
            </span>
            {BOARD.map((pane) => (
              <span key={pane.slug} className={cx(TILE, 'absolute rounded-[8px]', pane.place)}>
                <PanePicture slug={pane.slug} className={PICTURE} loading="eager" />
              </span>
            ))}
            <span className="absolute right-0 bottom-0 flex h-9 items-center gap-2.5 rounded-pill bg-surface px-3.5 text-xs font-bold shadow-card">
              <span className="text-muted">
                <Icon name="minus" size={14} />
              </span>
              60%
              <span className="text-muted">
                <Icon name="plus" size={14} />
              </span>
            </span>
          </div>
        )}

        {/* On a white chip: the grid's dots would run through the words. */}
        <p className="self-start rounded-control bg-surface px-3 py-1.5 text-[13px] text-muted">
          {SAMPLE_TEXT[kind].line}
        </p>
      </div>
    </div>
  );
}

function StartLink({
  href,
  icon,
  title,
  line,
}: {
  href: string;
  icon: IconName;
  title: string;
  line: string;
}) {
  return (
    <Link
      href={href}
      className="-mx-2.5 flex min-h-14 items-center gap-3 rounded-row px-2.5 py-1 hover:bg-surface-muted"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-row bg-surface-muted">
        <Icon name={icon} size={20} strokeWidth={1.8} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-bold">{title}</span>
        <span className="text-[13px] text-muted">{line}</span>
      </span>
      <span className="-rotate-90 text-muted">
        <Icon name="chevronDown" size={18} />
      </span>
    </Link>
  );
}

export function FirstCanvas() {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CanvasKind>('dashboard');
  const create = useCreateCanvas();

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() === '') return;
    create.mutate({ name: name.trim(), kind });
  };

  return (
    <div className="@container flex flex-1 p-3 md:p-4">
      <div className="grid min-w-0 flex-1 grid-cols-1 rounded-card bg-surface shadow-card @4xl:grid-cols-[minmax(0,448px)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col justify-center px-5 pt-7 pb-6 @4xl:px-11 @4xl:py-10">
          <h1 className="text-[28px] leading-[1.15] font-extrabold tracking-[-0.035em] @4xl:text-[34px]">
            Create your first canvas
          </h1>
          <p className="mt-2.5 text-[15px] text-muted">
            A canvas is a grid where you place panes. Give it a name and pick a kind; you add the
            panes next.
          </p>

          <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
            <Input
              label="Name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
              maxLength={CANVAS.maxNameLength}
              placeholder="For example, Home"
              required
              {...(create.isError ? { error: errorMessage(create.error) } : {})}
            />
            <KindPicker value={kind} onChange={setKind} />
            <Button type="submit" variant="primary" loading={create.isPending} className="w-full">
              Create canvas
            </Button>
          </form>

          <div className="mt-6 border-t border-border pt-4">
            <h2 className="mb-1.5 text-xs font-bold tracking-[0.04em] text-muted uppercase">
              Or start from a pane
            </h2>
            <StartLink
              href="/gallery"
              icon="gallery"
              title="Browse the Gallery"
              line="More than 400 ready-made panes"
            />
            {/* OQ-136: every plan writes panes, Free included. */}
            <StartLink
              href="/panes"
              icon="pencil"
              title="Write your own pane"
              line="HTML, CSS and JavaScript, with a live preview"
            />
          </div>
        </div>

        <SampleCanvas name={name} kind={kind} />
      </div>
    </div>
  );
}
