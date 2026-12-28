// Redis rate limits (TDD §13, SEC-19). Both algorithms fail closed: if Redis can't answer, the
// caller gets RATE_LIMITED with Retry-After: 5 rather than an unlimited pass (TDD §13, OQ-39).
import type { Redis } from 'ioredis';

import type { Clock } from '../clock.ts';
import { AppError } from '../http/problem.ts';

export type LimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export const UNAVAILABLE_RETRY_SECONDS = 5;

// ZSET sliding window: drop entries older than the window, count, add when under the limit.
// Returns {allowed, oldestScore}.
const SLIDING_WINDOW = `
local key, now, window, limit, member = KEYS[1], tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window)
  return {1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
return {0, tonumber(oldest[2])}
`;

export class RateLimitUnavailableError extends Error {
  constructor(cause: unknown) {
    super('rate limiter unavailable', { cause });
    this.name = 'RateLimitUnavailableError';
  }
}

export class RateLimiter {
  readonly #redis: Redis;
  readonly #clock: Clock;
  #seq = 0;

  constructor(redis: Redis, clock: Clock) {
    this.#redis = redis;
    this.#clock = clock;
  }

  /** Fixed window: at most `limit` hits per aligned window. The key gets a window suffix. */
  async fixedWindow(key: string, limit: number, windowMs: number): Promise<LimitResult> {
    const now = this.#clock.now().getTime();
    const window = Math.floor(now / windowMs);
    const windowKey = `${key}:${String(window)}`;
    let count: number;
    try {
      const results = await this.#redis.multi().incr(windowKey).pexpire(windowKey, windowMs).exec();
      const incr = results?.[0];
      if (incr?.[0] !== null || typeof incr[1] !== 'number')
        throw new Error('unexpected MULTI result');
      count = incr[1];
    } catch (e) {
      throw new RateLimitUnavailableError(e);
    }
    if (count <= limit) return { allowed: true };
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000)),
    };
  }

  /** Sliding window over a sorted set: at most `limit` hits in any `windowMs`. */
  async slidingWindow(key: string, limit: number, windowMs: number): Promise<LimitResult> {
    const now = this.#clock.now().getTime();
    this.#seq = (this.#seq + 1) % 1_000_000;
    const member = `${String(now)}:${String(process.pid)}:${String(this.#seq)}`;
    let reply: unknown;
    try {
      reply = await this.#redis.eval(SLIDING_WINDOW, 1, key, now, windowMs, limit, member);
    } catch (e) {
      throw new RateLimitUnavailableError(e);
    }
    if (!Array.isArray(reply) || typeof reply[0] !== 'number')
      throw new RateLimitUnavailableError(new Error('unexpected script result'));
    if (reply[0] === 1) return { allowed: true };
    const oldest = typeof reply[1] === 'number' ? reply[1] : now;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }
}

/** Turns a limit result or an unavailable limiter into the RATE_LIMITED problem. */
export async function enforce(check: () => Promise<LimitResult>): Promise<void> {
  let result: LimitResult;
  try {
    result = await check();
  } catch (e) {
    if (!(e instanceof RateLimitUnavailableError)) throw e;
    throw rateLimited(UNAVAILABLE_RETRY_SECONDS);
  }
  if (!result.allowed) throw rateLimited(result.retryAfterSeconds);
}

export function rateLimited(retryAfterSeconds: number): AppError {
  return new AppError(429, 'RATE_LIMITED', 'Too many requests. Try again later.', {
    headers: { 'retry-after': String(retryAfterSeconds) },
  });
}
