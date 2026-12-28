// Unit parts of the jobs (TDD §18): configuration, the months the rollup covers, the run-once
// wrapper with its timeout, and reading the Redis counters.
import { Writable } from 'node:stream';

import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig, MAX_TIMEOUT_MS } from './config.ts';
import { createLogger } from './logger.ts';
import { collectUsage, rollupMonths } from './rollup.ts';
import { EXIT, runOnce } from './run.ts';

const DB = 'postgres://u:hunter2@db.internal:5432/dotpane';

function problems(env: Record<string, string>, job: 'cleanup' | 'rollup'): readonly string[] {
  try {
    loadConfig(env, job);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

function capture() {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      done();
    },
  });
  return { logger: createLogger('debug', stream), lines };
}

describe('config', () => {
  it('defaults: 10-minute timeout, batches of 1,000', () => {
    expect(loadConfig({ NODE_ENV: 'production', DATABASE_URL: DB }, 'cleanup')).toEqual({
      databaseUrl: DB,
      redisUrl: undefined,
      logLevel: 'info',
      timeoutMs: MAX_TIMEOUT_MS,
      batchSize: 1000,
    });
  });

  it('rollup needs Redis; values are checked and never echoed', () => {
    expect(problems({ NODE_ENV: 'test', DATABASE_URL: DB }, 'rollup')).toEqual([
      'REDIS_URL is required',
    ]);
    expect(problems({}, 'cleanup')).toEqual(['DATABASE_URL is required', 'NODE_ENV is required']);
    expect(
      problems(
        {
          NODE_ENV: 'test',
          DATABASE_URL: 'mysql://x',
          JOB_TIMEOUT_MS: '700000',
          CLEANUP_BATCH_SIZE: '0',
        },
        'cleanup',
      ),
    ).toEqual([
      'CLEANUP_BATCH_SIZE is invalid',
      'DATABASE_URL is invalid',
      'JOB_TIMEOUT_MS is invalid',
    ]);
    const env = {
      NODE_ENV: 'test',
      DATABASE_URL: DB,
      REDIS_URL: 'redis://:pw@r:6379/1',
      JOB_TIMEOUT_MS: '1000',
      CLEANUP_BATCH_SIZE: '100',
      LOG_LEVEL: '',
    };
    expect(loadConfig(env, 'rollup')).toMatchObject({
      timeoutMs: 1000,
      batchSize: 100,
      logLevel: 'info',
    });
    expect(() =>
      loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'not a url hunter2' }, 'cleanup'),
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('hunter2') as unknown,
      }) as Error,
    );
  });

  it('the logger redacts connection strings', () => {
    const { logger, lines } = capture();
    logger.info({ databaseUrl: DB, nested: { redisUrl: 'redis://:pw@r' } }, 'x');
    expect(JSON.stringify(lines)).not.toContain('hunter2');
    expect(JSON.stringify(lines)).not.toContain(':pw@');
  });
});

describe('rollup months (UTC, OQ-41)', () => {
  it('this month and the previous one, across a year change', () => {
    expect(rollupMonths(new Date('2026-11-15T12:00:00Z'))).toEqual([
      { compact: '202611', firstDay: '2026-11-01' },
      { compact: '202610', firstDay: '2026-10-01' },
    ]);
    expect(rollupMonths(new Date('2027-01-01T00:00:01Z'))).toEqual([
      { compact: '202701', firstDay: '2027-01-01' },
      { compact: '202612', firstDay: '2026-12-01' },
    ]);
    expect(rollupMonths(new Date('2026-12-31T23:59:59Z'))[0].compact).toBe('202612');
  });
});

describe('collectUsage', () => {
  const A = '01930000-0000-7000-8000-00000000000a';
  const B = '01930000-0000-7000-8000-00000000000b';
  function fakeRedis(store: Record<string, string>): Redis {
    const keys = Object.keys(store);
    return {
      // Two pages, to exercise the cursor.
      scan: (cursor: string, _m: string, pattern: string) => {
        const re = new RegExp(
          `^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`,
        );
        const all = keys.filter((k) => re.test(k));
        const half = Math.ceil(all.length / 2);
        return Promise.resolve(cursor === '0' ? ['7', all.slice(0, half)] : ['0', all.slice(half)]);
      },
      mget: (list: string[]) => Promise.resolve(list.map((k) => store[k] ?? null)),
    } as unknown as Redis;
  }

  it('reads calls and hits for each user with counters that month; ignores other keys', async () => {
    const redis = fakeRedis({
      [`usage:${A}:202611`]: '42',
      [`usage-hits:${A}:202611`]: '7',
      [`usage:${B}:202611`]: '3',
      [`usage:${A}:202610`]: '100',
      'usage:not-a-uuid:202611': '9',
      [`rl:proxy:${A}`]: '1',
    });
    expect(await collectUsage(redis, { compact: '202611', firstDay: '2026-11-01' })).toEqual([
      { userId: A, month: '2026-11-01', proxyCalls: 42, cacheHits: 7 },
      { userId: B, month: '2026-11-01', proxyCalls: 3, cacheHits: 0 },
    ]);
    expect(await collectUsage(redis, { compact: '202609', firstDay: '2026-09-01' })).toEqual([]);
  });
});

describe('runOnce (TC-JOB-004, in process)', () => {
  it('done → 0 with the result logged; failure → 1; timeout → 2', async () => {
    const { logger, lines } = capture();
    expect(await runOnce('t', 1000, logger, () => Promise.resolve({ deleted: 3 }))).toBe(EXIT.done);
    expect(lines.at(-1)).toMatchObject({ msg: 'job done', job: 't', deleted: 3 });
    expect(await runOnce('t', 1000, logger, () => Promise.reject(new Error('db down')))).toBe(
      EXIT.failed,
    );
    expect(lines.at(-1)).toMatchObject({ msg: 'job failed' });
    const hang = () => new Promise<object>(() => undefined);
    expect(await runOnce('t', 20, logger, hang)).toBe(EXIT.timedOut);
    expect(lines.at(-1)).toMatchObject({ msg: 'job timed out', timeoutMs: 20 });
  });
});
