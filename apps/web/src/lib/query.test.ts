// TanStack Query policy: what is retried, and expired sessions go to /sign-in.
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from './api/client.ts';
import { createQueryClient, queryKeys, shouldRetry } from './query.ts';

describe('shouldRetry', () => {
  it('retries network and server errors twice; never client errors or bad replies', () => {
    expect(shouldRetry(0, new ApiError(0, 'NETWORK_ERROR', 'm'))).toBe(true);
    expect(shouldRetry(1, new ApiError(503, 'INTERNAL', 'm'))).toBe(true);
    expect(shouldRetry(2, new ApiError(503, 'INTERNAL', 'm'))).toBe(false);
    expect(shouldRetry(0, new ApiError(404, 'NOT_FOUND', 'm'))).toBe(false);
    expect(shouldRetry(0, new ApiError(429, 'RATE_LIMITED', 'm'))).toBe(false);
    expect(shouldRetry(0, new ApiError(200, 'INVALID_RESPONSE', 'm'))).toBe(false);
    expect(shouldRetry(0, new Error('x'))).toBe(true);
  });

  it('query keys', () => {
    expect(queryKeys.canvas('a')).toEqual(['canvases', 'a']);
  });
});

describe('createQueryClient', () => {
  it('calls onUnauthenticated for UNAUTHENTICATED query and mutation errors only', async () => {
    const onUnauthenticated = vi.fn();
    const client = createQueryClient(onUnauthenticated);
    await client
      .query({
        queryKey: ['x'],
        queryFn: () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED', 'm')),
        retry: false,
      })
      .catch(() => undefined);
    expect(onUnauthenticated).toHaveBeenCalledOnce();
    await client
      .query({
        queryKey: ['y'],
        queryFn: () => Promise.reject(new ApiError(404, 'NOT_FOUND', 'm')),
        retry: false,
      })
      .catch(() => undefined);
    expect(onUnauthenticated).toHaveBeenCalledOnce();
    const mutation = client.getMutationCache().build(client, {
      mutationFn: () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED', 'm')),
    });
    await mutation.execute(undefined).catch(() => undefined);
    expect(onUnauthenticated).toHaveBeenCalledTimes(2);
  });
});
