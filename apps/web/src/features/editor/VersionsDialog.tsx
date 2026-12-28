'use client';
// "Versions" in the editor (UI-BASIC §3.4, LR-71): the pane's saved versions, newest first, and
// a way to open one in the editor. Opening replaces the draft's text (an edit, so Undo brings it
// back); the saved versions never change.
import type { PaneDetail } from '@dotpane/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatDateTime, formatNumber } from '../../lib/format.ts';
import type { PaneFile } from '@dotpane/shared';

type Summary = PaneDetail['versions'][number];

/** 2150 → "2.1 KB"; under a kilobyte in bytes. */
export function sizeText(bytes: number): string {
  return bytes < 1024 ? `${formatNumber(bytes)} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

export function VersionsDialog({
  paneId,
  versions,
  open,
  onOpenChange,
  onOpen,
}: {
  paneId: string;
  versions: readonly Summary[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the chosen version's files once the user confirmed. */
  onOpen: (number: number, files: Record<PaneFile, string>) => void;
}) {
  const [chosen, setChosen] = useState<number | null>(null);
  const load = useMutation({
    mutationFn: (number: number) =>
      api.call(endpoints.getVersion, { params: { id: paneId, number: String(number) } }),
    onSuccess: (version) => {
      onOpen(version.number, {
        'index.html': version.html,
        'style.css': version.css,
        'component.js': version.js,
        'manifest.json': JSON.stringify(version.manifest, null, 2),
      });
      close();
    },
  });
  const close = () => {
    setChosen(null);
    load.reset();
    onOpenChange(false);
  };
  const newestFirst = [...versions].sort((a, b) => b.number - a.number);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      title={chosen === null ? 'Versions' : `Open v${String(chosen)} in the editor?`}
      description={
        chosen === null
          ? 'Every version you saved. Opening one puts its code in the editor; the versions themselves don’t change.'
          : 'Its code replaces what is in the editor now. To keep the current text as a version, save it first. Undo in each file brings it back.'
      }
      ruled
      footer={
        chosen === null ? (
          <Button onClick={close}>Close</Button>
        ) : (
          <>
            <Button
              onClick={() => {
                setChosen(null);
                load.reset();
              }}
            >
              Back
            </Button>
            <Button
              variant="primary"
              loading={load.isPending}
              onClick={() => {
                load.mutate(chosen);
              }}
            >
              Open v{chosen}
            </Button>
          </>
        )
      }
    >
      {chosen === null && (
        <ul className="flex flex-col gap-1" aria-label="Saved versions">
          {newestFirst.map((v, n) => (
            // The newest stands out and is marked (OQ-126).
            <li
              key={v.number}
              className={cx(
                'flex min-h-14 items-center justify-between gap-3 rounded-control py-2 pr-2 pl-3.5',
                n === 0 && 'bg-surface-muted',
              )}
            >
              <span className="flex flex-wrap items-center gap-x-2 text-sm">
                <span className="font-extrabold">v{v.number}</span>
                {n === 0 && (
                  <span className="rounded-pill bg-surface px-2 py-0.5 text-[11px] font-bold">
                    Latest
                  </span>
                )}
                <span className="text-muted">
                  {formatDateTime(v.createdAt)} · {sizeText(v.sizeBytes)}
                </span>
              </span>
              <Button
                size="sm"
                className={n === 0 ? 'bg-surface' : undefined}
                aria-label={`Open v${String(v.number)} in the editor`}
                onClick={() => {
                  setChosen(v.number);
                }}
              >
                Open in editor
              </Button>
            </li>
          ))}
        </ul>
      )}
      {load.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(load.error)}
        </p>
      )}
    </Dialog>
  );
}
