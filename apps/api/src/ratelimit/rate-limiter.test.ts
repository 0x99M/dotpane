import { describe, expect, it } from 'vitest';

import { AppError } from '../http/problem.ts';
import type { Redis } from 'ioredis';

import { enforce, RateLimiter, RateLimitUnavailableError } from './rate-limiter.ts';

async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  return undefined;
}

describe('enforce (TDD §13)', () => {
  it('passes allowed results', async () => {
    await expect(enforce(() => Promise.resolve({ allowed: true }))).resolves.toBeUndefined();
  });

  it('turns a denied result into 429 RATE_LIMITED with Retry-After', async () => {
    const e = await caught(
      enforce(() => Promise.resolve({ allowed: false, retryAfterSeconds: 42 })),
    );
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      headers: { 'retry-after': '42' },
    });
  });

  it('fails closed when the limiter is unavailable (OQ-39)', async () => {
    const e = await caught(
      enforce(() => Promise.reject(new RateLimitUnavailableError(new Error('down')))),
    );
    expect(e).toMatchObject({ status: 429, code: 'RATE_LIMITED', headers: { 'retry-after': '5' } });
  });

  it('rethrows unrelated errors', async () => {
    await expect(enforce(() => Promise.reject(new TypeError('bug')))).rejects.toThrow(TypeError);
  });
});

describe('RateLimiter with an unusable Redis', () => {
  const clock = { now: () => new Date(0) };
  it('treats unexpected replies as unavailable', async () => {
    const odd = {
      multi: () => ({ incr: () => ({ pexpire: () => ({ exec: () => Promise.resolve(null) }) }) }),
      eval: () => Promise.resolve('nope'),
    } as unknown as Redis;
    const limiter = new RateLimiter(odd, clock);
    await expect(limiter.fixedWindow('k', 1, 1000)).rejects.toBeInstanceOf(
      RateLimitUnavailableError,
    );
    await expect(limiter.slidingWindow('k', 1, 1000)).rejects.toBeInstanceOf(
      RateLimitUnavailableError,
    );
  });

  it('wraps Redis errors', async () => {
    const broken = {
      multi: () => ({
        incr: () => ({ pexpire: () => ({ exec: () => Promise.reject(new Error('down')) }) }),
      }),
      eval: () => Promise.reject(new Error('down')),
    } as unknown as Redis;
    const limiter = new RateLimiter(broken, clock);
    await expect(limiter.fixedWindow('k', 1, 1000)).rejects.toBeInstanceOf(
      RateLimitUnavailableError,
    );
    await expect(limiter.slidingWindow('k', 1, 1000)).rejects.toBeInstanceOf(
      RateLimitUnavailableError,
    );
  });
});
