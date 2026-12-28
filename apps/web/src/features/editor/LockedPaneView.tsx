'use client';
// A locked pane: a copy of a Gallery pane below Max (FR-13.5), or any pane on Free (FR-12.7). Its
// code stays closed, so instead of the editor this page says where it runs and where it came
// from. It can still be renamed and deleted.
import type { PaneDetail } from '@dotpane/shared';
import { PANE } from '@dotpane/shared/constants';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { EditableTitle } from '../../components/shell/EditableTitle.tsx';
import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Badge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { DeletePaneDialog } from '../panes/DeletePaneDialog.tsx';

const linkClass =
  'font-semibold text-text underline decoration-border-strong underline-offset-2 hover:decoration-text';

export function LockedPaneView({ pane }: { pane: PaneDetail }) {
  const client = useQueryClient();
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);
  const rename = useMutation({
    mutationFn: (name: string) =>
      api.call(endpoints.renamePane, { params: { id: pane.id }, body: { name } }),
    onSuccess: (detail) => {
      client.setQueryData<PaneDetail>(['panes', pane.id], (old) =>
        old === undefined ? old : { ...old, name: detail.name },
      );
      void client.invalidateQueries({ queryKey: ['panes'], exact: true });
    },
    onError: (error) => {
      toast({
        title: "Couldn't rename the pane",
        description: errorMessage(error),
        tone: 'danger',
      });
    },
  });

  return (
    <>
      <PageHeader
        title={
          <EditableTitle
            name={pane.name}
            label="Pane name"
            maxLength={PANE.maxNameLength}
            onRename={(name) => {
              rename.mutate(name);
            }}
          />
        }
        actions={
          <Button
            variant="ghost"
            className="text-danger"
            onClick={() => {
              setDeleting(true);
            }}
          >
            Delete
          </Button>
        }
      />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <section
          aria-labelledby="locked"
          className="flex max-w-2xl flex-col items-start gap-3 rounded-card bg-surface p-6 shadow-card"
        >
          {pane.gallerySlug !== null && <Badge tone="accent">From the Gallery</Badge>}
          <h2 id="locked" className="text-lg font-bold">
            This pane&apos;s code stays closed
          </h2>
          <p className="text-sm text-muted">
            It’s a copy of a Gallery pane. It runs on your canvases, and you change its settings and
            keys there: select it in Edit mode. On the Max plan this page is the code editor.
          </p>
          <Link href="/account/plan" className={`text-sm ${linkClass}`}>
            See the plans
          </Link>
          {pane.gallerySlug !== null && (
            <Link href={`/gallery/${pane.gallerySlug}`} className={`text-sm ${linkClass}`}>
              See it in the Gallery
            </Link>
          )}
          <div className="text-sm">
            {pane.usages.length === 0 ? (
              <p className="text-muted">It isn&apos;t on a canvas yet.</p>
            ) : (
              <>
                <p className="text-muted">On {pane.usages.length === 1 ? 'canvas' : 'canvases'}:</p>
                <ul className="mt-1 flex flex-wrap gap-x-3">
                  {pane.usages.map((u) => (
                    <li key={u.canvasId}>
                      <Link href={`/c/${u.canvasId}`} className={linkClass}>
                        {u.canvasName}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>
      </div>
      <DeletePaneDialog pane={pane} open={deleting} onOpenChange={setDeleting} />
    </>
  );
}
