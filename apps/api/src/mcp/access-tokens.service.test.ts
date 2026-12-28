// The MCP token check's failure path (SEC-19, SEC-21): a failed check counts against the client
// address and answers 401, or 429 past the limit; a fault in the limiter that isn't the limiter
// being unavailable is not turned into either, so it reaches the error handler and the logs.
import { describe, expect, it, vi } from 'vitest';

import type { BillingService } from '../billing/billing.service.ts';
import type { Config } from '../config/env.ts';
import { AppError } from '../http/problem.ts';
import { RateLimitUnavailableError, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { AccessTokensService } from './access-tokens.service.ts';

function service(fixedWindow: RateLimiter['fixedWindow']) {
  return new AccessTokensService(
    {} as never,
    {} as never,
    { appOrigin: 'https://dotpane.test' } as Config,
    { now: () => new Date('2026-11-22T12:00:00Z') },
    { fixedWindow } as RateLimiter,
    {} as BillingService,
  );
}

describe('AccessTokensService.authenticate without a usable token', () => {
  it('counts the failure against the client address, or "unknown" when there is none', async () => {
    const fixedWindow = vi.fn<RateLimiter['fixedWindow']>(() => Promise.resolve({ allowed: true }));
    const tokens = service(fixedWindow);
    for (const ip of ['203.0.113.5', null]) {
      const err = await tokens.authenticate(undefined, ip).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).status).toBe(401);
    }
    expect(fixedWindow.mock.calls.map((c) => c[0])).toEqual([
      'mcp:auth-fail:203.0.113.5',
      'mcp:auth-fail:unknown',
    ]);
  });

  it('answers 429 when the limiter is unavailable (fail closed)', async () => {
    const tokens = service(() => Promise.reject(new RateLimitUnavailableError(new Error('down'))));
    const err = await tokens.authenticate('Bearer nope', '203.0.113.6').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(429);
  });

  it('lets any other limiter fault through rather than answering 401', async () => {
    const fault = new TypeError('limiter bug');
    const tokens = service(() => Promise.reject(fault));
    await expect(tokens.authenticate(undefined, '203.0.113.7')).rejects.toBe(fault);
  });
});
