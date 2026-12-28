// `pnpm --filter api secrets:rewrap` (TDD §10.3, TC-CR-020): re-wraps every user's data key with
// the current KMS key. Batched and idempotent: only keys wrapped by another key id are touched,
// each with a compare-and-set, so it can be interrupted and run again. Output has user ids and
// counts only, never key material.
import { type KeyProvider, timingSafeEqualBytes } from '@dotpane/crypto';
import { type Db, dataKeysRepository } from '@dotpane/db';

import type { CliIo } from './invite-cli.ts';

export interface RewrapOptions {
  batchSize?: number;
  /** Stop after this many users (lets a test interrupt a run part-way). */
  maxUsers?: number;
}

export interface RewrapResult {
  rewrapped: number;
  /** Changed by someone else between read and write (left as they are). */
  skipped: number;
  failed: number;
}

export async function runRewrap(
  db: Db,
  keys: KeyProvider,
  io: CliIo,
  options: RewrapOptions = {},
): Promise<RewrapResult> {
  const repo = dataKeysRepository(db);
  const batchSize = options.batchSize ?? 100;
  const result: RewrapResult = { rewrapped: 0, skipped: 0, failed: 0 };
  let after: string | undefined;
  let seen = 0;
  for (;;) {
    const batch = await repo.wrappedWithOtherKey(keys.keyId, batchSize, after);
    if (batch.length === 0) break;
    for (const item of batch) {
      if (options.maxUsers !== undefined && seen >= options.maxUsers) return result;
      seen += 1;
      after = item.userId;
      let dek: Buffer | undefined;
      try {
        dek = await keys.unwrap(item.wrappedDek, item.kmsKeyId);
        const wrapped = await keys.wrap(dek);
        // LR-66: the new value must give back the same key before it replaces the old one; a
        // wrong answer from the KMS would otherwise make this user's secrets unreadable.
        const back = await keys.unwrap(wrapped, keys.keyId);
        const same = timingSafeEqualBytes(back, dek);
        back.fill(0);
        if (!same)
          throw Object.assign(new Error('rewrap check failed'), { name: 'RewrapMismatch' });
        if (await repo.replace(item, wrapped, keys.keyId)) result.rewrapped += 1;
        else result.skipped += 1;
      } catch (e) {
        result.failed += 1;
        const reason = e instanceof Error ? e.name : 'error';
        io.err(`rewrap: user ${item.userId} failed (${reason})`);
      } finally {
        dek?.fill(0);
      }
    }
  }
  await repo.recordRewrap({ ...result, keyId: keys.keyId });
  io.out(
    `rewrap: ${String(result.rewrapped)} re-wrapped, ${String(result.skipped)} changed concurrently, ${String(result.failed)} failed (current key ${keys.keyId})`,
  );
  return result;
}
