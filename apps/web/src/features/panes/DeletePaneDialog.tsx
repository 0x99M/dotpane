'use client';
// "Delete <pane>?" (FR-04.8), shared by the editor and a locked Gallery copy's page (FR-13.5).
// A pane still on a canvas is refused by the api; the dialog then lists those canvases.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';

export function DeletePaneDialog({
  pane,
  open,
  onOpenChange,
  onDeleted,
}: {
  pane: { id: string; name: string; gallerySlug?: string | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Runs once the pane is gone, before leaving for My panes. */
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.call(endpoints.deletePane, { params: { id: pane.id } }),
    onSuccess: async () => {
      onDeleted?.();
      client.removeQueries({ queryKey: ['panes', pane.id] });
      await client.invalidateQueries({ queryKey: ['panes'], exact: true });
      router.push('/panes');
    },
  });
  const inUse =
    remove.isError && isApiError(remove.error, 'PANE_IN_USE')
      ? (remove.error.problem?.canvases ?? [])
      : undefined;

  // Closing forgets the last attempt, so the dialog opens fresh next time.
  const close = () => {
    remove.reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      title={`Delete ${pane.name}?`}
      lead={<PaneLead name={pane.name} slug={pane.gallerySlug} />}
      description={
        inUse === undefined
          ? 'The pane and all its versions are deleted. This can’t be undone.'
          : undefined
      }
      footer={
        <>
          <Button onClick={close}>{inUse === undefined ? 'Cancel' : 'Close'}</Button>
          {inUse === undefined && (
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => {
                remove.mutate();
              }}
            >
              Delete pane
            </Button>
          )}
        </>
      }
    >
      {inUse !== undefined && (
        <div role="alert" className="flex flex-col gap-2 text-sm">
          <p>
            This pane is on {inUse.length === 1 ? 'a canvas' : `${String(inUse.length)} canvases`}.
            Remove it from them first:
          </p>
          <ul className="list-disc pl-5">
            {inUse.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/c/${c.id}`}
                  className="font-semibold text-text underline decoration-border-strong underline-offset-2 hover:decoration-text"
                >
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {remove.isError && inUse === undefined && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(remove.error)}
        </p>
      )}
    </Dialog>
  );
}
