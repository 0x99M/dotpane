import type { Redis } from 'ioredis';

/** Deletes one key, or every key matching a `*` pattern (SCAN, never KEYS). */
export async function deleteMatching(redis: Redis, pattern: string): Promise<void> {
  if (!pattern.includes('*')) {
    await redis.del(pattern);
    return;
  }
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 500);
    if (keys.length > 0) await redis.del(...keys);
    cursor = next;
  } while (cursor !== '0');
}

/**
 * Deletes every key matching any of `patterns` (only `*` is special) in one pass over Redis
 * (LR-69): exact names directly, the wildcard ones by a single SCAN, not one SCAN each, which
 * for an account with many placed panes meant a hundred passes over every key.
 */
export async function deleteMatchingAll(redis: Redis, patterns: readonly string[]): Promise<void> {
  const exact = patterns.filter((p) => !p.includes('*'));
  for (let i = 0; i < exact.length; i += 500) await redis.del(...exact.slice(i, i + 500));
  const globs = patterns.filter((p) => p.includes('*')).map(globToRegExp);
  if (globs.length === 0) return;
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'COUNT', 1000);
    const doomed = keys.filter((k) => globs.some((g) => g.test(k)));
    if (doomed.length > 0) await redis.del(...doomed);
    cursor = next;
  } while (cursor !== '0');
}

/** A Redis glob in which only `*` is special, as a whole-string RegExp. */
export function globToRegExp(pattern: string): RegExp {
  const body = pattern
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}$`, 'su');
}

/** Cached proxy responses of a user (`cache:proxy:{userId}:{sha256}`, TDD §13, OQ-06). */
export const proxyCachePattern = (userId: string) => `cache:proxy:${userId}:*`;
