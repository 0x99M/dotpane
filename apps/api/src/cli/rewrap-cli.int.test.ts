// The rewrap logic with two local KEKs standing in for a rotated KMS key (TC-CR-020 runs the same
// against Infisical in the KMS job). Also covers the compare-and-set path.
import { type KeyProvider, LocalDevKeyProvider, generateDataKey } from '@dotpane/crypto';
import { createRepositories } from '@dotpane/db';
import { createTestDatabase, createUser, type TestDatabase } from '@dotpane/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { testKey } from '../testing/env.ts';
import { runRewrap } from './rewrap-cli.ts';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.destroy();
});

const oldKeys = new LocalDevKeyProvider({ kekHex: testKey('kek-old'), nodeEnv: 'test' });
const newKeys = new LocalDevKeyProvider({ kekHex: testKey('kek-new'), nodeEnv: 'test' });
/** Like a rotated KMS: unwraps with whichever key wrapped it, wraps with the current one. */
const rotated: KeyProvider = {
  keyId: newKeys.keyId,
  wrap: (dek) => newKeys.wrap(dek),
  unwrap: (wrapped, keyId) => (keyId === oldKeys.keyId ? oldKeys : newKeys).unwrap(wrapped, keyId),
  health: () => Promise.resolve(true),
};
const io = () => {
  const lines: string[] = [];
  return { lines, io: { out: (l: string) => lines.push(l), err: (l: string) => lines.push(l) } };
};

async function seed(n: number) {
  const repos = createRepositories(t.db);
  const out: { id: string; dek: Buffer }[] = [];
  for (let i = 0; i < n; i += 1) {
    const id = await createUser(t.db);
    const dek = generateDataKey();
    await repos.users.setDataKeyIfAbsent(id, await oldKeys.wrap(dek), oldKeys.keyId);
    out.push({ id, dek });
  }
  return out;
}

describe('runRewrap', () => {
  it('re-wraps in batches, is idempotent, and keeps every DEK', async () => {
    const users = await seed(5);
    const first = io();
    expect(await runRewrap(t.db, rotated, first.io, { batchSize: 2 })).toEqual({
      rewrapped: 5,
      skipped: 0,
      failed: 0,
    });
    expect(first.lines.join('\n')).toContain(newKeys.keyId);
    expect(await runRewrap(t.db, rotated, io().io)).toEqual({
      rewrapped: 0,
      skipped: 0,
      failed: 0,
    });
    const repos = createRepositories(t.db);
    for (const u of users) {
      const row = await repos.users.get(u.id);
      expect(row?.kmsKeyId).toBe(newKeys.keyId);
      expect(await newKeys.unwrap(row?.wrappedDek ?? '', newKeys.keyId)).toEqual(u.dek);
    }
  });

  it('never overwrites a key that changed while it was being re-wrapped', async () => {
    const [user] = await seed(1);
    if (user === undefined) throw new Error('seed');
    const repos = createRepositories(t.db);
    // A wrap that, mid-flight, sees the row change (e.g. another rewrap run won the race).
    const racing: KeyProvider = {
      keyId: newKeys.keyId,
      // As a KMS does, it unwraps with whichever key wrapped (the run checks its own result).
      unwrap: (w, k) => (k === oldKeys.keyId ? oldKeys : newKeys).unwrap(w, k),
      health: () => Promise.resolve(true),
      wrap: async (dek) => {
        await t.pool.query('update users set wrapped_dek = $2 where id = $1', [
          user.id,
          await oldKeys.wrap(dek),
        ]);
        return newKeys.wrap(dek);
      },
    };
    expect(await runRewrap(t.db, racing, io().io)).toMatchObject({ rewrapped: 0, skipped: 1 });
    expect((await repos.users.get(user.id))?.kmsKeyId).toBe(oldKeys.keyId);
  });

  it('reports a damaged key by user id and carries on', async () => {
    const [good] = await seed(1);
    const broken = await createUser(t.db);
    await createRepositories(t.db).users.setDataKeyIfAbsent(broken, 'v1.garbage', oldKeys.keyId);
    const out = io();
    const result = await runRewrap(t.db, rotated, out.io, { maxUsers: 10 });
    expect(result.failed).toBe(1);
    expect(result.rewrapped).toBeGreaterThanOrEqual(1);
    expect(out.lines.join('\n')).toContain(`user ${broken} failed (CryptoError)`);
    expect(out.lines.join('\n')).not.toContain('garbage');
    expect((await createRepositories(t.db).users.get(good?.id ?? ''))?.kmsKeyId).toBe(
      newKeys.keyId,
    );
    await t.pool.query('delete from users where id = $1', [broken]);
  });

  it('TC-CR-022 a re-wrap that does not give back the same key is not saved; each run leaves an audit row (LR-66)', async () => {
    const [user] = await seed(1);
    const before = await createRepositories(t.db).users.get(user?.id ?? '');
    // A KMS that answers with the wrong key: wraps a different one than it was given.
    const lying: KeyProvider = {
      ...rotated,
      wrap: () => newKeys.wrap(generateDataKey()),
    };
    const out = io();
    const result = await runRewrap(t.db, lying, out.io, { batchSize: 100 });
    expect(result).toMatchObject({ rewrapped: 0, failed: 1 });
    expect(out.lines.join('\n')).toContain(`user ${user?.id ?? ''} failed (RewrapMismatch)`);
    const after = await createRepositories(t.db).users.get(user?.id ?? '');
    expect(after?.wrappedDek).toBe(before?.wrappedDek);
    expect(after?.kmsKeyId).toBe(oldKeys.keyId);
    const audit = await t.pool.query<{ action: string; meta: Record<string, unknown> }>(
      "select action, meta from audit_log where action = 'secrets.rewrap' order by id desc limit 1",
    );
    expect(audit.rows[0]).toEqual({
      action: 'secrets.rewrap',
      meta: { rewrapped: 0, skipped: 0, failed: 1, keyId: newKeys.keyId },
    });
    await t.pool.query('delete from users where id = $1', [user?.id ?? '']);
  });
});
