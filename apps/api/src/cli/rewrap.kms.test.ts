// TC-CR-020 (TDD §10.3): `secrets:rewrap` against a real Infisical, with Postgres. Run through
// `pnpm test:kms`, whose fixture has a second key to rotate to.
import {
  decryptSecret,
  encryptSecret,
  generateDataKey,
  InfisicalKeyProvider,
} from '@dotpane/crypto';
import { createRepositories } from '@dotpane/db';
import { createTestDatabase, createUser, type TestDatabase } from '@dotpane/db/testing';
import { readFileSync } from 'node:fs';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { runRewrap } from './rewrap-cli.ts';

interface KmsEnv {
  url: string;
  keyId: string;
  rotatedKeyId: string;
  api: { clientId: string; clientSecret: string };
}

let env: KmsEnv;
let t: TestDatabase;
beforeAll(async () => {
  const path = process.env['DP_KMS_ENV'];
  if (path === undefined)
    throw new Error('DP_KMS_ENV is not set: run the KMS contract through `pnpm test:kms`');
  env = JSON.parse(readFileSync(path, 'utf8')) as KmsEnv;
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.destroy();
});

const provider = (keyId: string) =>
  new InfisicalKeyProvider({ baseUrl: env.url, keyId, ...env.api });

async function cli(keyId: string, maxUsers?: number) {
  const out: string[] = [];
  const err: string[] = [];
  const result = await runRewrap(
    t.db,
    provider(keyId),
    { out: (l) => out.push(l), err: (l) => err.push(l) },
    { batchSize: 2, ...(maxUsers === undefined ? {} : { maxUsers }) },
  );
  return { result, out: out.join('\n'), err: err.join('\n') };
}

async function keyRows(ids: readonly string[]) {
  const { rows } = await t.pool.query<{ id: string; wrapped_dek: string; kms_key_id: string }>(
    'select id, wrapped_dek, kms_key_id from users where id = any($1) order by id',
    [ids],
  );
  return rows;
}

describe('secrets:rewrap', () => {
  it('TC-CR-020 moves every DEK to the current key; reruns change nothing; an interrupted run completes', async () => {
    const repos = createRepositories(t.db);
    const old = provider(env.keyId);
    const users: { id: string; secretId: string }[] = [];
    for (let i = 0; i < 3; i += 1) {
      const id = await createUser(t.db);
      const dek = generateDataKey();
      await repos.users.setDataKeyIfAbsent(id, await old.wrap(dek), old.keyId);
      const secretId = uuidv7();
      await repos.secrets.create(id, {
        id: secretId,
        name: 'TOKEN',
        ...encryptSecret({ dek, plaintext: TEST_SECRET, userId: id, secretId }),
        hint: 'dp_t…9c2e',
        allowedHosts: ['api.github.com'],
      });
      users.push({ id, secretId });
    }
    // One user whose wrapped key is damaged: reported, never fatal, never printed.
    const broken = await createUser(t.db);
    await repos.users.setDataKeyIfAbsent(broken, 'not-a-wrapped-key', old.keyId);
    const ids = users.map((u) => u.id);

    // "Interrupted" after one user, then run again.
    const partial = await cli(env.rotatedKeyId, 1);
    expect(partial.result.rewrapped + partial.result.failed).toBe(1);
    const full = await cli(env.rotatedKeyId);
    expect(full.result.rewrapped + partial.result.rewrapped).toBe(3);
    expect(full.result.failed + partial.result.failed).toBe(1);
    expect(full.err + partial.err).toContain(`user ${broken} failed`);
    expect(full.out).toMatch(/re-wrapped/);
    expect((await keyRows(ids)).map((r) => r.kms_key_id)).toEqual([
      env.rotatedKeyId,
      env.rotatedKeyId,
      env.rotatedKeyId,
    ]);

    await t.pool.query('delete from users where id = $1', [broken]);
    const before = await keyRows(ids);
    const again = await cli(env.rotatedKeyId);
    expect(again.result).toEqual({ rewrapped: 0, skipped: 0, failed: 0 });
    expect(await keyRows(ids)).toEqual(before);

    // Every secret still decrypts through the new wrapping.
    const current = provider(env.rotatedKeyId);
    for (const { id, secretId } of users) {
      const row = (await keyRows([id]))[0];
      const secret = await repos.secrets.get(id, secretId);
      if (row === undefined || secret === undefined) throw new Error('missing row');
      const dek = await current.unwrap(row.wrapped_dek, row.kms_key_id);
      expect(decryptSecret({ ...secret, dek, userId: id, secretId })).toBe(TEST_SECRET);
    }
    // No key material in the output.
    for (const row of before)
      expect(full.out + full.err + partial.out).not.toContain(row.wrapped_dek);
  });
});
