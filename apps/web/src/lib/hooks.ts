'use client';
import { useMutation, useQuery } from '@tanstack/react-query';

import { api, endpoints } from './api/index.ts';
import { queryKeys } from './query.ts';
import { leaveForSignIn } from './session.ts';

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: () => api.call(endpoints.me) });
}

/**
 * OQ-136: Free's calls made with a key, which are counted once and not by the month. Undefined
 * on a paid plan, and on Free until the count is known.
 */
export function useCallsOnce(): { used: number; limit: number } | undefined {
  const free = useMe().data?.plan === 'free';
  const once = useQuery({
    queryKey: ['usage', 'once'],
    queryFn: () => api.call(endpoints.usageOnce),
    enabled: free,
    retry: false,
  });
  return free ? (once.data?.callsWithKeys ?? undefined) : undefined;
}

export function useCanvases() {
  return useQuery({
    queryKey: queryKeys.canvases,
    queryFn: () => api.call(endpoints.listCanvases),
  });
}

/** Ends the session and leaves for /sign-in (a full load: nothing of the session stays). */
export function useSignOut() {
  return useMutation({
    mutationFn: () => api.call(endpoints.logout),
    onSuccess: leaveForSignIn,
  });
}
