// TDD §13 rate limiter against a real Redis (SEC-19).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTestApi,
  TestClock,
  disconnectRedis,
  reconnectRedis,
  type TestApi,
} from '../testing/harness.ts';
import { RateLimiter, RateLimitUnavailableError } from './rate-limiter.ts';

let t: TestApi;
let clock: TestClock;
let limiter: RateLimiter;
beforeAll(async () => {
  t = await createTestApi();
  clock = new TestClock(Date.UTC(2026, 10, 7, 12, 0, 0));
  limiter = new RateLimiter(t.redis, clock);
});
afterAll(async () => {
  await t.close();
});

describe('fixed window', () => {
  it('allows `limit` hits per aligned window, then reports the time to the next one', async () => {
    for (let i = 0; i < 3; i++)
      expect(await limiter.fixedWindow('rl:test:fixed', 3, 60_000)).toEqual({ allowed: true });
    clock.advance(15_000);
    expect(await limiter.fixedWindow('rl:test:fixed', 3, 60_000)).toEqual({
      allowed: false,
      retryAfterSeconds: 45,
    });
    clock.advance(45_000);
    expect(await limiter.fixedWindow('rl:test:fixed', 3, 60_000)).toEqual({ allowed: true });
    const ttl = await t.redis.pttl(
      `rl:test:fixed:${String(Math.floor(clock.now().getTime() / 60_000))}`,
    );
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });
});

describe('sliding window', () => {
  it('counts hits in any trailing window', async () => {
    const key = 'rl:test:sliding';
    for (let i = 0; i < 3; i++) {
      expect(await limiter.slidingWindow(key, 3, 60_000)).toEqual({ allowed: true });
      clock.advance(10_000);
    }
    // t+30s: the first hit (t+0) leaves the window at t+60s.
    expect(await limiter.slidingWindow(key, 3, 60_000)).toEqual({
      allowed: false,
      retryAfterSeconds: 30,
    });
    clock.advance(30_001);
    expect(await limiter.slidingWindow(key, 3, 60_000)).toEqual({ allowed: true });
    expect(await limiter.slidingWindow(key, 3, 60_000)).toMatchObject({ allowed: false });
    expect(await t.redis.zcard(key)).toBe(3);
    expect(await t.redis.pttl(key)).toBeGreaterThan(0);
  });

  it('keys are independent', async () => {
    expect(await limiter.slidingWindow('rl:test:a', 1, 1000)).toEqual({ allowed: true });
    expect(await limiter.slidingWindow('rl:test:b', 1, 1000)).toEqual({ allowed: true });
    expect(await limiter.slidingWindow('rl:test:a', 1, 1000)).toMatchObject({ allowed: false });
  });
});

describe('fail closed (TDD §13, OQ-39)', () => {
  it('throws RateLimitUnavailableError when Redis is unreachable', async () => {
    await disconnectRedis(t.redis);
    try {
      await expect(limiter.fixedWindow('rl:test:down', 5, 1000)).rejects.toBeInstanceOf(
        RateLimitUnavailableError,
      );
      await expect(limiter.slidingWindow('rl:test:down', 5, 1000)).rejects.toBeInstanceOf(
        RateLimitUnavailableError,
      );
    } finally {
      await reconnectRedis(t.redis);
    }
  });
});
