'use client';
// Export and import (FR-04.10, Max): several panes go into one JSON file and come back from it.
// The file holds each pane's four files and name, never secrets, settings or canvases. An import
// shows what each pane can reach before anything is added, and adds all of them or none.
import { PANE, type PaneSummarySchema, type PanesFile, PanesFileSchema } from '@dotpane/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useState } from 'react';
import type * as z from 'zod';

import { Badge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Checkbox } from '../../components/ui/Checkbox.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { PaneThumb } from '../../components/ui/PaneThumb.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';

type Summary = z.infer<typeof PaneSummarySchema>;

const plural = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** The download's name: the pane's own for one pane, the date for several. */
export function exportFileName(file: PanesFile): string {
  const [only] = file.panes;
  const base =
    file.panes.length === 1 && only !== undefined
      ? only.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, '-')
          .replace(/^-|-$/gu, '')
      : '';
  return `${base === '' ? `dotpane-panes-${file.exportedAt.slice(0, 10)}` : base}.dotpane.json`;
}

function download(file: PanesFile) {
  const blob = new Blob([`${JSON.stringify(file, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(file);
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ExportPanesDialog({
  open,
  onOpenChange,
  panes,
  initial,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  panes: readonly Summary[];
  /** Panes ticked when the dialog opens: the one whose menu asked for it (OQ-116, screen 10). */
  initial?: readonly string[];
}) {
  const toast = useToast();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [from, setFrom] = useState(initial);
  if (open && from !== initial) {
    setFrom(initial);
    setChosen(new Set(initial ?? []));
  }
  // LR-54: a Marketplace copy stays here; the api leaves out any it is still sent.
  const exportable = panes.filter((p) => p.listing === null);
  const copies = panes.length - exportable.length;
  const ids = exportable.map((p) => p.id).filter((id) => chosen.has(id));
  const exporting = useMutation({
    mutationFn: () => api.call(endpoints.exportPanes, { body: { paneIds: ids } }),
    onSuccess: (file) => {
      download(file);
      const left = ids.length - file.panes.length;
      const title = `Exported ${plural(file.panes.length, 'pane')}`;
      toast(
        left > 0
          ? {
              title,
              description: `${String(left)} Marketplace ${left === 1 ? 'copy' : 'copies'} left out.`,
              tone: 'success',
            }
          : { title, tone: 'success' },
      );
      close();
    },
  });
  const close = () => {
    onOpenChange(false);
    setChosen(new Set());
    exporting.reset();
  };
  const all = exportable.length > 0 && ids.length === exportable.length;
  const toggle = (id: string, on: boolean) => {
    setChosen((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      title="Export panes"
      description="One file with each pane's name and four files. Keys, settings and canvases stay here."
      ruled
    >
      <div className="flex flex-col gap-4">
        <Checkbox
          label="All panes"
          checked={all}
          onChange={(e) => {
            setChosen(new Set(e.target.checked ? exportable.map((p) => p.id) : []));
          }}
        />
        <fieldset className="flex max-h-72 flex-col gap-0.5 overflow-y-auto border-t border-border pt-3">
          <legend className="sr-only">Panes to export</legend>
          {/* Each pane with its tile, as My panes shows it (OQ-126). */}
          {exportable.map((pane) => (
            <label
              key={pane.id}
              className={cx(
                'flex min-h-12 cursor-pointer items-center gap-3 rounded-row px-3 text-sm',
                chosen.has(pane.id) ? 'bg-surface-muted font-bold' : 'hover:bg-surface-muted',
              )}
            >
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-text"
                checked={chosen.has(pane.id)}
                onChange={(e) => {
                  toggle(pane.id, e.target.checked);
                }}
              />
              <PaneThumb name={pane.name} slug={pane.gallerySlug} />
              <span className="min-w-0 flex-1 truncate">{pane.name}</span>
            </label>
          ))}
        </fieldset>
        {copies > 0 && (
          <p className="text-sm text-muted">
            {copies === 1
              ? 'Your Marketplace copy isn’t'
              : `Your ${String(copies)} Marketplace copies aren’t`}{' '}
            listed: panes from the Marketplace can’t be exported. Their seller’s license covers
            using them here.
          </p>
        )}
        {exporting.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(exporting.error)}
          </p>
        )}
        <DialogBar>
          <span className="text-[13px] text-muted">
            {ids.length} of {plural(exportable.length, 'pane')}
          </span>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            className="ml-1"
            disabled={ids.length === 0}
            loading={exporting.isPending}
            onClick={() => {
              exporting.mutate();
            }}
          >
            {ids.length === 0 ? 'Export' : `Export ${plural(ids.length, 'pane')}`}
          </Button>
        </DialogBar>
      </div>
    </Dialog>
  );
}

/** What a pane in the file can reach, read from its manifest without trusting it. */
function reaches(manifest: string): string {
  try {
    const parsed: unknown = JSON.parse(manifest);
    const network =
      typeof parsed === 'object' && parsed !== null && 'network' in parsed ? parsed.network : [];
    if (!Array.isArray(network) || network.length === 0) return 'Nothing outside Dotpane';
    return `Reaches ${network.filter((h): h is string => typeof h === 'string').join(', ')}`;
  } catch {
    return 'Its manifest needs fixing: it comes in as a draft';
  }
}

type Read = { ok: true; file: PanesFile } | { ok: false; message: string } | null;

export async function readPanesFile(file: File): Promise<Read> {
  if (file.size > PANE.maxFileBytes)
    return { ok: false, message: 'This file is too big to import (2 MB at most).' };
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    return { ok: false, message: "This isn't a Dotpane panes file." };
  }
  const parsed = PanesFileSchema.safeParse(json);
  return parsed.success
    ? { ok: true, file: parsed.data }
    : { ok: false, message: "This isn't a Dotpane panes file, or it was changed." };
}

export function ImportPanesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [read, setRead] = useState<Read>(null);
  const [fileName, setFileName] = useState<string>();
  const importing = useMutation({
    mutationFn: (file: PanesFile) => api.call(endpoints.importPanes, { body: file }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: ['panes'], exact: true });
      const drafts = result.panes.filter((p) => !p.versioned).length;
      toast({
        title: `Imported ${plural(result.panes.length, 'pane')}`,
        ...(drafts > 0 && {
          description: `${plural(drafts, 'pane')} came in as a draft: fix the manifest and save a version.`,
        }),
        tone: 'success',
      });
      close();
    },
  });
  const close = () => {
    onOpenChange(false);
    setRead(null);
    setFileName(undefined);
    importing.reset();
  };
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    importing.reset();
    const picked = e.target.files?.[0];
    setFileName(picked?.name);
    setRead(picked === undefined ? null : await readPanesFile(picked));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      title="Import panes"
      description="Adds every pane in a file exported from Dotpane. Import only files you trust: check what each pane reaches."
      ruled
    >
      <div className="flex flex-col gap-4">
        {/* The whole box chooses the file (OQ-126). The field itself is kept, out of sight, so the
            keyboard and a screen reader still have the browser's own file control. */}
        <label className="flex cursor-pointer flex-col items-center gap-1.5 rounded-control border-2 border-dashed border-border-strong px-4 py-6 text-center focus-within:border-text focus-within:ring-2 focus-within:ring-text hover:border-text">
          <span className="grid h-11 w-11 place-items-center rounded-pill bg-surface-muted">
            <Icon name="share" />
          </span>
          <span className="text-sm font-extrabold [overflow-wrap:anywhere]">
            {fileName ?? 'Choose a file'}
          </span>
          <span className="text-[13px] text-muted">
            {fileName === undefined ? 'A file exported from Dotpane' : 'Choose another file'}
          </span>
          <input
            type="file"
            aria-label="Panes file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => {
              void choose(e);
            }}
          />
        </label>
        {read?.ok === false && (
          <p role="alert" className="text-sm text-danger">
            {read.message}
          </p>
        )}
        {read?.ok === true && (
          <ul
            aria-label="Panes in the file"
            className="flex max-h-72 flex-col overflow-y-auto border-t border-border"
          >
            {read.file.panes.map((pane, i) => (
              <li key={i} className="flex flex-col gap-0.5 border-b border-border py-2 text-sm">
                <span className="font-bold">
                  {pane.name}
                  {pane.gallerySlug !== null && (
                    <span className="ml-2 align-middle">
                      <Badge tone="accent">Gallery</Badge>
                    </span>
                  )}
                </span>
                <span className="text-muted">{reaches(pane.manifest)}</span>
              </li>
            ))}
          </ul>
        )}
        {importing.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(importing.error)}
          </p>
        )}
        <DialogBar>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            className="ml-1"
            disabled={read?.ok !== true}
            loading={importing.isPending}
            onClick={() => {
              if (read?.ok === true) importing.mutate(read.file);
            }}
          >
            {read?.ok === true ? `Import ${plural(read.file.panes.length, 'pane')}` : 'Import'}
          </Button>
        </DialogBar>
      </div>
    </Dialog>
  );
}
