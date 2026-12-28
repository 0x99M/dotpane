// TC-RL-011 (SEC-19): the global guard's general limits with fakes, for the paths the
// container suites (TC-RL-010, the session suites) don't reach: a limiter failure other than
// "unavailable" is not swallowed, and a request with no route or client address is still counted.
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import type { Config } from '../../config/env.ts';
import { createLogger } from '../../logging/logger.ts';
import type { AccessTokensService } from '../../mcp/access-tokens.service.ts';
import { type RateLimiter, RateLimitUnavailableError } from '../../ratelimit/rate-limiter.ts';
import { AuthGuard } from './auth.guard.ts';
import type { SessionService } from './session.service.ts';

const LIMITS = { apiPerMinute: 3, apiPerMinutePerIp: 8 };

function setup(limit: (key: string) => Promise<{ allowed: true }>, publicRoute = true) {
  const keys: string[] = [];
  const limiter = {
    slidingWindow: vi.fn((key: string) => {
      keys.push(key);
      return limit(key);
    }),
  };
  const reflector = { getAllAndOverride: vi.fn(() => publicRoute) };
  const guard = new AuthGuard(
    reflector as unknown as Reflector,
    {} as SessionService,
    {} as AccessTokensService,
    limiter as unknown as RateLimiter,
    { limits: LIMITS } as unknown as Config,
    createLogger('silent'),
  );
  const context = (request: Partial<FastifyRequest>) =>
    ({
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({}) }),
    }) as unknown as ExecutionContext;
  return { guard, keys, context };
}

describe('AuthGuard general limits (SEC-19)', () => {
  it('TC-RL-011 counts a request with no route or client address under "unknown"', async () => {
    const { guard, keys, context } = setup(() => Promise.resolve({ allowed: true }));
    await expect(
      guard.canActivate(context({ routeOptions: {} } as Partial<FastifyRequest>)),
    ).resolves.toBe(true);
    expect(keys).toEqual(['rl:api-ip:unknown']);
  });

  it('TC-RL-011 lets the request through when the limiter is unavailable', async () => {
    const { guard, context } = setup(() =>
      Promise.reject(new RateLimitUnavailableError(new Error('down'))),
    );
    const request = { routeOptions: { url: '/v1/auth/providers' }, clientIp: '203.0.113.7' };
    await expect(guard.canActivate(context(request as Partial<FastifyRequest>))).resolves.toBe(
      true,
    );
  });

  it('TC-RL-011 does not swallow any other limiter failure', async () => {
    const { guard, context } = setup(() => Promise.reject(new TypeError('a bug, not an outage')));
    const request = { routeOptions: { url: '/v1/auth/providers' }, clientIp: '203.0.113.7' };
    await expect(guard.canActivate(context(request as Partial<FastifyRequest>))).rejects.toThrow(
      'a bug, not an outage',
    );
  });

  it('TC-RL-011 a signed-in request counts in the general, own-limits or no window by route', async () => {
    const keys: string[] = [];
    const limiter = {
      slidingWindow: vi.fn((key: string) => {
        keys.push(key);
        return Promise.resolve({ allowed: true });
      }),
    };
    const sessions = {
      authenticate: vi.fn(() =>
        Promise.resolve({ user: { id: 'u1' }, sessionId: 's1', token: 't', refreshed: false }),
      ),
    };
    const guard = new AuthGuard(
      { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector,
      sessions as unknown as SessionService,
      {} as AccessTokensService,
      limiter as unknown as RateLimiter,
      { limits: LIMITS } as unknown as Config,
      createLogger('silent'),
    );
    const at = (url: string) =>
      ({
        getHandler: () => undefined,
        getClass: () => undefined,
        switchToHttp: () => ({
          getRequest: () => ({ routeOptions: { url }, clientIp: '203.0.113.7', headers: {} }),
          getResponse: () => ({}),
        }),
      }) as unknown as ExecutionContext;
    for (const url of ['/v1/canvases', '/v1/proxy', '/healthz'])
      await expect(guard.canActivate(at(url))).resolves.toBe(true);
    expect(keys).toEqual([
      'rl:api-ip:203.0.113.7',
      'rl:api:u1',
      'rl:api-ip:203.0.113.7',
      'rl:api-own:u1',
    ]);
  });
});
