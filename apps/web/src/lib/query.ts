// TanStack Query setup: one QueryClient per browser tab; 4xx errors are not retried; any
// UNAUTHENTICATED answer sends the user to /sign-in (the session expired or was revoked).
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { ApiError } from './api/client.ts';

export const queryKeys = {
  me: ['me'] as const,
  authProviders: ['auth-providers'] as const,
  billing: ['billing'] as const,
  canvases: ['canvases'] as const,
  canvas: (id: string) => ['canvases', id] as const,
};

/** Retry network and 5xx failures twice; never client errors or bad replies. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.code === 'INVALID_RESPONSE') return false;
    if (error.status >= 400 && error.status < 500) return false;
  }
  return failureCount < 2;
}

export function createQueryClient(onUnauthenticated: () => void): QueryClient {
  const onError = (error: unknown) => {
    if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') onUnauthenticated();
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: { retry: shouldRetry, staleTime: 30_000 },
      mutations: { retry: false },
    },
  });
}
