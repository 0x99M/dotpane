'use client';
// Creating a canvas (FR-02.1): the "New canvas" dialog and the first-canvas page (OQ-119) share
// it, so both send the same request and open the new canvas the same way.
import type { CanvasKind } from '@dotpane/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';

import { api, endpoints } from '../../lib/api/index.ts';
import { queryKeys } from '../../lib/query.ts';

/** `onCreated` runs once the canvases list is fresh and before the new canvas opens. */
export function useCreateCanvas(onCreated?: () => void) {
  const router = useRouter();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ name, kind }: { name: string; kind: CanvasKind }) =>
      api.call(endpoints.createCanvas, {
        // A dashboard is the api's default kind, so only a board is named.
        body: { name, ...(kind === 'board' ? { kind } : {}) },
      }),
    onSuccess: async (canvas) => {
      await client.invalidateQueries({ queryKey: queryKeys.canvases });
      onCreated?.();
      router.push(`/c/${canvas.id}`);
    },
  });
}
