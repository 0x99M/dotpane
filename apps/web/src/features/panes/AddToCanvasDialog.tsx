'use client';
// "Add to a canvas" from My panes and the editor (OQ-116, screens 10 and 11): choose one of the
// user's canvases and the pane's latest version is put on it, where the api finds room (the
// first free rows of a dashboard, the free spot nearest a board's start). A key the pane needs
// is chosen on the canvas, where the pane says so.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { KIND_TEXT, KindDrawing } from '../../components/shell/KindPicker.tsx';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useCanvases } from '../../lib/hooks.ts';

export function AddToCanvasDialog({
  pane,
  onOpenChange,
}: {
  /** The pane to add; the dialog is open while there is one. */
  pane: { id: string; name: string; gallerySlug?: string | null } | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const canvases = useCanvases();
  const { refetch } = canvases;
  const open = pane !== undefined;
  // The side menu keeps this list loaded; a canvas made since (in another tab, by an agent) must
  // be here to choose.
  useEffect(() => {
    if (open) void refetch();
  }, [open, refetch]);
  const [chosen, setChosen] = useState<string>();
  const ids = useId();
  const list = canvases.data ?? [];
  const canvas = list.find((c) => c.id === chosen) ?? (list.length === 1 ? list[0] : undefined);
  const add = useMutation({
    mutationFn: (canvasId: string) =>
      api.call(endpoints.createInstance, {
        params: { id: canvasId },
        body: { paneId: pane?.id ?? '' },
      }),
    onSuccess: async (_instance, canvasId) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['panes'] }),
        // My panes names the canvases each pane is on.
        client.invalidateQueries({ queryKey: ['pane-places'] }),
        client.invalidateQueries({ queryKey: ['canvases'] }),
      ]);
      const name = list.find((c) => c.id === canvasId)?.name ?? 'the canvas';
      toast({
        title: `Added to ${name}`,
        tone: 'success',
        action: {
          label: 'Open it',
          onClick: () => {
            router.push(`/c/${canvasId}`);
          },
        },
      });
      close();
    },
  });
  const close = () => {
    onOpenChange(false);
    setChosen(undefined);
    add.reset();
  };

  let body;
  if (canvases.isPending) body = <Skeleton className="h-24" />;
  else if (canvases.isError)
    body = (
      <ErrorState
        message={errorMessage(canvases.error)}
        onRetry={() => {
          void canvases.refetch();
        }}
      />
    );
  else if (list.length === 0)
    body = (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-muted">
          You have no canvas yet. Make one with “New canvas” in the side menu, then add this pane.
        </p>
        <Button onClick={close}>Close</Button>
      </div>
    );
  else
    body = (
      <>
        <fieldset>
          <legend className="sr-only">Canvas</legend>
          {/* Each canvas with its kind drawn and named (OQ-126). */}
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto p-0.5">
            {list.map((c) => (
              <label
                key={c.id}
                className={cx(
                  'flex h-[60px] shrink-0 cursor-pointer items-center gap-3 rounded-control border-2 pr-3.5 pl-3 text-sm',
                  canvas?.id === c.id ? 'border-text' : 'border-border',
                )}
              >
                <KindDrawing kind={c.kind} small />
                <span className="min-w-0 flex-1 truncate font-extrabold">{c.name}</span>
                <span id={`${ids}${c.id}`} className="text-[13px] text-muted">
                  {KIND_TEXT[c.kind].name}
                </span>
                {/* Named by its canvas alone; its kind is what describes it. */}
                <input
                  type="radio"
                  name="add-to-canvas"
                  value={c.id}
                  aria-label={c.name}
                  aria-describedby={`${ids}${c.id}`}
                  checked={canvas?.id === c.id}
                  className="h-[18px] w-[18px] accent-text"
                  onChange={() => {
                    setChosen(c.id);
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>
        {add.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(add.error)}
          </p>
        )}
        <DialogBar>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            className="ml-1"
            disabled={canvas === undefined}
            loading={add.isPending}
            onClick={() => {
              if (canvas !== undefined) add.mutate(canvas.id);
            }}
          >
            Add to canvas
          </Button>
        </DialogBar>
      </>
    );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Add ${pane?.name ?? 'pane'} to a canvas`}
      description="It is placed where there is room. You can move it there."
      lead={<PaneLead name={pane?.name ?? ''} slug={pane?.gallerySlug} />}
    >
      <div className="flex flex-col gap-4">{body}</div>
    </Dialog>
  );
}
