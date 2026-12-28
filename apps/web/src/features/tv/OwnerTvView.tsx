'use client';
// TV mode for the owner, signed in (FR-18.1): their canvas fitted to the screen with no sidebar,
// header or editing. Panes run as on the canvas page; one that stops is reloaded after a minute
// (FR-18.3). For a screen that stays on for weeks, a read-only link needs no sign-in (FR-17).
import { CanvasBus } from '@dotpane/frame-host';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';

import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useMe } from '../../lib/hooks.ts';
import { queryKeys } from '../../lib/query.ts';
import { PaneCard } from '../canvas/PaneCard.tsx';
import { TvBoard } from './TvBoard.tsx';
import { TvShell, useRetryWhile } from './TvShell.tsx';

export const OWNER_TV_AUTO_RELOAD_MS = 60_000;

export function OwnerTvView({ canvasId }: { canvasId: string }) {
  const router = useRouter();
  const canvas = useQuery({
    queryKey: queryKeys.canvas(canvasId),
    queryFn: () => api.call(endpoints.getCanvas, { params: { id: canvasId } }),
  });
  const me = useMe();
  const bus = useMemo(() => new CanvasBus(), []);
  const failed = canvas.isError || me.isError;
  const retry = useCallback(() => {
    void canvas.refetch();
    void me.refetch();
  }, [canvas, me]);
  // LR-79: the error is drawn inside the TV shell, and tried again by itself.
  useRetryWhile(failed, retry);

  if (failed)
    return (
      <TvShell name="" exitHref={`/c/${canvasId}`}>
        <div className="p-6">
          <ErrorState message={errorMessage(canvas.error ?? me.error)} onRetry={retry} />
        </div>
      </TvShell>
    );
  if (canvas.isPending || me.isPending) return <p className="p-6 text-sm text-muted">Loading…</p>;

  const data = canvas.data;
  return (
    <TvShell name={data.name} exitHref={`/c/${canvasId}`}>
      <TvBoard
        kind={data.kind}
        columns={data.columns}
        cellHeight={data.cellHeight}
        instances={data.instances}
        renderCard={(instance, size) => (
          <PaneCard
            instance={instance}
            size={size}
            bus={bus}
            minRefreshSeconds={me.data.limits.minRefreshSeconds}
            editing={false}
            // A pane that needs a key is set up on the canvas, not on the TV.
            onSelect={() => {
              router.push(`/c/${canvasId}`);
            }}
            autoReloadAfterMs={OWNER_TV_AUTO_RELOAD_MS}
          />
        )}
      />
    </TvShell>
  );
}
