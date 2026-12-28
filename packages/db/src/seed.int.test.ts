// TC-DB-005 (TESTING §4.10): the e2e seed creates the documented data and is idempotent.
import { LocalDevKeyProvider, decryptSecret } from '@dotpane/crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createRepositories } from './repositories/index.ts';
import { DEMO_EMAIL, E2E_WORKER_INVITES, seed } from './seed.ts';
import { createTestDatabase, type TestDatabase } from './testing/index.ts';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.destroy();
});

const keyProvider = new LocalDevKeyProvider({ kekHex: 'c3'.repeat(32), nodeEnv: 'test' });
const secretValues = {
  TEST_TOKEN: 'dp_test_secret_value_7f3a9c2e',
  OTHER_TOKEN: 'dp_test_other_value_4b1d8e60',
};

async function counts() {
  const r = await t.pool.query<Record<string, string>>(`select
    (select count(*) from users) as users, (select count(*) from invites) as invites, (select count(*) from canvases) as canvases,
    (select count(*) from panes) as panes, (select count(*) from pane_versions) as versions, (select count(*) from instances) as instances,
    (select count(*) from secrets) as secrets, (select count(*) from instance_secret_bindings) as bindings`);
  return Object.fromEntries(Object.entries(r.rows[0] ?? {}).map(([k, v]) => [k, Number(v)]));
}

describe('TC-DB-005 seed', () => {
  it('TC-DB-005 creates the demo user with 3 canvases, 10 panes and secrets bound to mock-upstream; a second run changes nothing', async () => {
    const first = await seed(t.db, { profile: 'e2e', keyProvider, secretValues });
    expect(first.created).toBe(true);
    const after = await counts();
    expect(after).toEqual({
      users: 1,
      invites: 1 + E2E_WORKER_INVITES.length,
      canvases: 3,
      panes: 10,
      versions: 10,
      instances: 8,
      secrets: 2,
      bindings: 4,
    });

    const r = createRepositories(t.db);
    const user = await r.users.get(first.userId);
    expect(user?.email).toBe(DEMO_EMAIL);
    expect(user?.lastCanvasId).not.toBeNull();
    expect((await r.canvases.list(first.userId)).map((c) => [c.name, c.instanceCount])).toEqual([
      ['Home', 5],
      ['Ops', 3],
      ['Empty', 0],
    ]);

    // The stored secret decrypts with the seeded, wrapped data key.
    const secret = (await r.secrets.list(first.userId)).find((s) => s.name === 'TEST_TOKEN');
    const row = await r.secrets.get(first.userId, secret?.id ?? '');
    const dek = await keyProvider.unwrap(user?.wrappedDek ?? '', user?.kmsKeyId ?? '');
    expect(
      row &&
        decryptSecret({
          dek,
          iv: row.iv,
          ciphertext: row.ciphertext,
          authTag: row.authTag,
          userId: first.userId,
          secretId: row.id,
        }),
    ).toBe(secretValues.TEST_TOKEN);
    expect(secret?.hint).toBe('dp_t…9c2e');

    const second = await seed(t.db, { profile: 'e2e', keyProvider, secretValues });
    expect(second).toEqual({ created: false, userId: first.userId });
    expect(await counts()).toEqual(after);
  });
});
