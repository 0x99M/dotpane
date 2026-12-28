'use client';
// The side menu's canvas list (UI-BASIC §2): the name (and "Board"), the active canvas highlighted,
// reordered by drag or by Alt+↑ / Alt+↓ on the focused item (PATCH position, OQ-32).
import type { CanvasSummarySchema } from '@dotpane/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import type * as z from 'zod';

import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useCanvases } from '../../lib/hooks.ts';
import { queryKeys } from '../../lib/query.ts';
import { noop } from '../noop.ts';
import { cx } from '../ui/cx.ts';
import { Skeleton } from '../ui/Skeleton.tsx';
import { useToast } from '../ui/Toast.tsx';
import { keyboardMove, moveItem } from './reorder.ts';

type CanvasSummary = z.infer<typeof CanvasSummarySchema>;

export interface CanvasListProps {
  activeId: string | undefined;
  onNavigate?: () => void;
}

export function CanvasList({ activeId, onNavigate = noop }: CanvasListProps) {
  const canvases = useCanvases();
  const client = useQueryClient();
  const toast = useToast();
  const links = useRef(new Map<string, HTMLAnchorElement>());
  const [dragged, setDragged] = useState<string | undefined>();
  const [announcement, setAnnouncement] = useState('');
  const hintId = useId();

  const reorder = useMutation({
    mutationFn: ({ id, position }: { id: string; position: number }) =>
      api.call(endpoints.updateCanvas, { params: { id }, body: { position } }),
    onMutate: async ({ id, position }) => {
      await client.cancelQueries({ queryKey: queryKeys.canvases });
      const previous = client.getQueryData<CanvasSummary[]>(queryKeys.canvases);
      if (previous !== undefined) {
        const from = previous.findIndex((c) => c.id === id);
        client.setQueryData(
          queryKeys.canvases,
          moveItem(previous, from, position).map((c, i) => ({ ...c, position: i })),
        );
      }
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous !== undefined)
        client.setQueryData(queryKeys.canvases, context.previous);
      toast({
        title: "Couldn't reorder canvases",
        description: errorMessage(error),
        tone: 'danger',
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.canvases }),
  });

  if (canvases.isPending)
    return (
      <div
        className="flex flex-col gap-2 px-2"
        role="progressbar"
        aria-busy="true"
        aria-label="Loading canvases"
      >
        <Skeleton className="h-8" />
        <Skeleton className="h-8" />
      </div>
    );
  if (canvases.isError)
    return (
      <p className="px-2 text-xs text-danger" role="alert">
        Couldn&apos;t load canvases.{' '}
        <button
          type="button"
          className="underline"
          onClick={() => {
            void canvases.refetch();
          }}
        >
          Retry
        </button>
      </p>
    );

  const list = canvases.data;
  if (list.length === 0) return <p className="px-2.5 text-xs text-muted">No canvases yet.</p>;

  const move = (canvas: CanvasSummary, to: number) => {
    reorder.mutate({ id: canvas.id, position: to });
    setAnnouncement(`${canvas.name} moved to position ${String(to + 1)} of ${String(list.length)}`);
    requestAnimationFrame(() => {
      links.current.get(canvas.id)?.focus();
    });
  };

  return (
    <>
      <ol className="flex flex-col gap-0.5" aria-label="Canvases" aria-describedby={hintId}>
        {list.map((canvas, index) => (
          <li
            key={canvas.id}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              setDragged(canvas.id);
            }}
            onDragOver={(e) => {
              if (dragged !== undefined) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const source = list.find((c) => c.id === dragged);
              if (source !== undefined && source.id !== canvas.id) move(source, index);
              setDragged(undefined);
            }}
            onDragEnd={() => {
              setDragged(undefined);
            }}
            className={cx(dragged === canvas.id && 'opacity-50')}
          >
            <Link
              href={`/c/${canvas.id}`}
              ref={(el) => {
                if (el === null) links.current.delete(canvas.id);
                else links.current.set(canvas.id, el);
              }}
              aria-current={canvas.id === activeId ? 'page' : undefined}
              onClick={onNavigate}
              onKeyDown={(e) => {
                const to = keyboardMove(e, index, list.length);
                if (to === undefined) return;
                e.preventDefault();
                move(canvas, to);
              }}
              className={cx(
                'flex h-10 items-center gap-2 rounded-row px-2.5 text-sm',
                canvas.id === activeId
                  ? 'bg-surface-muted font-bold text-text'
                  : 'text-text hover:bg-surface-muted',
              )}
            >
              <span className="truncate">{canvas.name}</span>
              {canvas.kind === 'board' && (
                <span className="ml-auto shrink-0 text-xs font-normal text-muted">
                  Board<span className="sr-only">,</span>
                </span>
              )}
              <span className="sr-only">
                {canvas.instanceCount} {canvas.instanceCount === 1 ? 'pane' : 'panes'}
              </span>
            </Link>
          </li>
        ))}
      </ol>
      <p id={hintId} className="sr-only">
        Drag a canvas, or press Alt+Up or Alt+Down, to reorder.
      </p>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </>
  );
}
