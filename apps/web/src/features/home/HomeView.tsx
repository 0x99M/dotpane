'use client';
// `/`: open the last canvas the user had open, else their first; with none, the first-canvas page
// (OQ-119), where one is made.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { errorMessage } from '../../lib/api/index.ts';
import { useCanvases, useMe } from '../../lib/hooks.ts';
import { takeReturn } from '../auth/return-to.ts';
import { takeAuthorizeReturn } from '../oauth/oauth-return.ts';
import { FirstCanvas } from './FirstCanvas.tsx';

/** Which canvas `/` opens: the last one used if it still exists, else the first. */
export function startCanvas(
  lastCanvasId: string | null,
  canvases: readonly { id: string }[],
): string | undefined {
  if (lastCanvasId !== null && canvases.some((c) => c.id === lastCanvasId)) return lastCanvasId;
  return canvases[0]?.id;
}

export function HomeView({ safe = false }: { safe?: boolean } = {}) {
  const router = useRouter();
  const me = useMe();
  const canvases = useCanvases();
  const target =
    me.data !== undefined && canvases.data !== undefined
      ? startCanvas(me.data.lastCanvasId, canvases.data)
      : undefined;

  // After sign-in from the OAuth consent page, go back to it (FR-14.6), or to the page that asked
  // for sign-in (OQ-100), instead of a canvas. Both are taken, so neither is followed later.
  const returning = useRef<boolean | null>(null);
  useEffect(() => {
    if (returning.current !== null) return;
    const consent = takeAuthorizeReturn();
    const page = takeReturn();
    const back = consent ?? page;
    returning.current = back !== undefined;
    if (back !== undefined) router.replace(back);
  }, [router]);
  useEffect(() => {
    if (target !== undefined && returning.current === false)
      router.replace(`/c/${target}${safe ? '?safe=1' : ''}`);
  }, [router, target, safe]);

  if (me.isError || canvases.isError)
    return (
      <>
        <PageHeader title="Dotpane" />
        <div className="p-4 md:p-6">
          <ErrorState
            message={errorMessage(me.error ?? canvases.error)}
            onRetry={() => {
              void me.refetch();
              void canvases.refetch();
            }}
          />
        </div>
      </>
    );
  if (me.isPending || canvases.isPending || target !== undefined)
    return (
      <>
        <PageHeader title="Dotpane" />
        <div className="p-4 md:p-6">
          <Skeleton className="h-40" />
        </div>
      </>
    );
  // No canvas: the page that makes the first one has its own heading.
  return <FirstCanvas />;
}
