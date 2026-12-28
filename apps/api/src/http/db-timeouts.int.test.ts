// LR-67: Postgres time limits on the api's pool, and what a request then answers.
import { API_DB_TIMEOUTS, createDb } from '@dotpane/db';
import { createTestDatabase, type TestDatabase } from '@dotpane/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { toProblem } from './problem.ts';

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(async () => {
  await database.destroy();
});

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a failure');
}

describe('Postgres time limits (LR-67)', () => {
  it('TC-DB-008 a slow statement, a held lock and a full pool each end in time, as a 503', async () => {
    expect(API_DB_TIMEOUTS.statementTimeoutMs).toBeLessThanOrEqual(30_000);
    const handle = createDb(database.url, {
      max: 2,
      connectionTimeoutMs: 300,
      statementTimeoutMs: 300,
      lockTimeoutMs: 300,
      idleInTransactionTimeoutMs: 1000,
    });
    try {
      // A statement that runs too long.
      const slow = await failure(handle.pool.query('select pg_sleep(5)'));
      expect(toProblem(slow, 'r1')).toMatchObject({ status: 503, body: { code: 'SERVICE_BUSY' } });

      // A lock held elsewhere.
      await handle.pool.query('create table if not exists lr67 (id int primary key)');
      const holder = await database.pool.connect();
      try {
        await holder.query('begin');
        await holder.query('lock table lr67 in access exclusive mode');
        const locked = await failure(handle.pool.query('select * from lr67'));
        expect(toProblem(locked, 'r2')).toMatchObject({ status: 503 });
      } finally {
        await holder.query('rollback');
        holder.release();
      }

      // Every connection taken: the next waits 300 ms, then fails.
      const a = await handle.pool.connect();
      const b = await handle.pool.connect();
      try {
        const started = Date.now();
        const full = await failure(handle.pool.query('select 1'));
        expect(Date.now() - started).toBeLessThan(2000);
        const answer = toProblem(full, 'r3');
        expect(answer).toMatchObject({ status: 503, headers: { 'retry-after': '5' } });
      } finally {
        a.release();
        b.release();
      }
    } finally {
      await handle.close();
    }
  });
});
