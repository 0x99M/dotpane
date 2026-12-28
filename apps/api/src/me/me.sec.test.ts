// TEST-PLAN §3.5 TC-AU-027: after deletion the user's secrets can't be decrypted through the system.
import { secretsRepository } from '@dotpane/db';
import { createWorld } from '@dotpane/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, email, type TestApi } from '../testing/harness.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

describe('account deletion and secrets (FR-01.5, SEC-16)', () => {
  it('TC-AU-027 secret rows, the wrapped DEK and the DEK cache entry are gone (the proxy step is in proxy.sec.test.ts)', async () => {
    const address = email('unrecoverable');
    const s = await t.signIn(address);
    const world = await createWorld(t.database.db, s.userId);
    t.dekCache.set(s.userId, 'local-dev', Buffer.alloc(32, 9));
    expect(t.dekCache.get(s.userId, 'local-dev')).toBeDefined();

    const res = await t.request('DELETE', '/v1/me', {
      cookie: s.cookie,
      body: { confirm: address },
    });
    expect(res.statusCode).toBe(204);

    expect(t.dekCache.get(s.userId, 'local-dev')).toBeUndefined();
    expect(await secretsRepository(t.database.db).get(s.userId, world.secret.id)).toBeUndefined();
    const raw = await t.database.pool.query(
      'select 1 from secrets where id = $1 union all select 1 from users where id = $2',
      [world.secret.id, s.userId],
    );
    expect(raw.rows).toHaveLength(0);
  });
});
