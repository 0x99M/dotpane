// TEST-PLAN §3.11 (SC) and the api-level crypto cases TC-CR-012/018: the vault against real
// Postgres and Redis, with the local KMS (wrapped to count calls or to fail).
import { createRepositories, type Repositories } from '@dotpane/db';
import {
  KeyServicesResponseSchema,
  SECRET_WRITES_PER_HOUR,
  SecretSummarySchema,
  SecretUsagesResponseSchema,
} from '@dotpane/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { OTHER_SECRET, SHORT_SECRET, TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { ControllableKeyProvider } from '../testing/key-providers.ts';
import { type Actor, actor, countRows, expectStatus, MOCK_HOST } from '../testing/resources.ts';
import { decryptStored } from '../testing/secrets.ts';
import { REPOS } from '../tokens.ts';
import { DataKeyService } from './data-keys.service.ts';

let t: TestApi;
let kms: ControllableKeyProvider;
beforeAll(async () => {
  t = await createTestApi({
    keyProvider: (local) => (kms = new ControllableKeyProvider(local)),
    env: { LIMIT_STORAGE_WRITES_PER_MINUTE: '1000' },
  });
});
afterAll(async () => {
  await t.close();
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
const create = (a: Actor, body: object) =>
  a.call('POST', '/v1/secrets', {
    name: 'TOKEN',
    value: TEST_SECRET,
    allowedHosts: [MOCK_HOST],
    ...body,
  });
const created = async (a: Actor, body: object = {}) =>
  SecretSummarySchema.parse(expectStatus(await create(a, body), 201));
const list = async (a: Actor) =>
  SecretSummarySchema.array().parse(expectStatus(await a.call('GET', '/v1/secrets'), 200));
const userRow = async (userId: string) =>
  (
    await t.database.pool.query<{ wrapped_dek: string | null; kms_key_id: string | null }>(
      'select wrapped_dek, kms_key_id from users where id = $1',
      [userId],
    )
  ).rows[0];

describe('secrets vault (FR-08)', () => {
  it('TC-SC-001 names must match ^[A-Z][A-Z0-9_]{0,63}$', async () => {
    const a = await actor(t, 'sc1');
    for (const name of ['A', 'A_1', `A${'B'.repeat(63)}`]) await created(a, { name });
    for (const name of ['a', '1A', 'A-B', `A${'B'.repeat(64)}`, '']) {
      const res = await create(a, { name });
      expect(res.statusCode, name).toBe(400);
      expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', errors: [{ path: 'name' }] });
    }
  });

  it('TC-SC-002 names are unique per user', async () => {
    const a = await actor(t, 'sc2a');
    const b = await actor(t, 'sc2b');
    await created(a, { name: 'X' });
    const again = await create(a, { name: 'X', value: OTHER_SECRET });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'VALIDATION_FAILED', errors: [{ path: 'name' }] });
    await created(b, { name: 'X' });
    expect((await list(a)).map((s) => s.name)).toEqual(['X']);
  });

  it('TC-SC-004 hint and weak flag (FR-08.2, OQ-12, OQ-13)', async () => {
    const a = await actor(t, 'sc4');
    const valueOf = (n: number) => `abcd${'x'.repeat(n - 8)}wxyz`;
    const cases: [string, number, string, boolean][] = [
      ['SEVEN', 7, '••••', true],
      ['FIFTEEN', 15, '••••', false],
      ['SIXTEEN', 16, 'abcd…wxyz', false],
      ['FORTY', 40, 'abcd…wxyz', false],
    ];
    for (const [name, n, hint, weak] of cases) {
      const value = n === 7 ? SHORT_SECRET : valueOf(n);
      expect(value).toHaveLength(n);
      expect(await created(a, { name, value })).toMatchObject({ name, hint, weak });
    }
  });

  it('TC-SC-005 allowed hosts: 1–10 exact public hostnames', async () => {
    const a = await actor(t, 'sc5');
    const hosts = (n: number) => Array.from({ length: n }, (_, i) => `h${String(i)}.dotpane.com`);
    await created(a, { name: 'ONE', allowedHosts: hosts(1) });
    await created(a, { name: 'TEN', allowedHosts: hosts(10) });
    for (const allowedHosts of [
      [],
      hosts(11),
      ['*.dotpane.com'],
      ['1.2.3.4'],
      ['API.github.com'],
      ['svc.internal'],
      ['api.github.com:443'],
      ['api.github.com', 'api.github.com'],
    ]) {
      const res = await create(a, { name: 'BAD', allowedHosts });
      expect(res.statusCode, JSON.stringify(allowedHosts)).toBe(400);
      expect(code(res)).toBe('VALIDATION_FAILED');
    }
  });

  it('TC-SC-006 limits: 50 secrets, 8 KB values', async () => {
    const a = await actor(t, 'sc6');
    await created(a, { name: 'BIG', value: 'é'.repeat(4096) }); // 8,192 bytes
    const tooBig = await create(a, { name: 'BIGGER', value: `${'é'.repeat(4096)}x` });
    expect(tooBig.statusCode).toBe(400);
    expect(tooBig.json()).toMatchObject({ errors: [{ path: 'value' }] });
    for (let i = 1; i < 50; i += 1) await created(a, { name: `S${String(i)}` });
    const res = await create(a, { name: 'S50' });
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe('LIMIT_REACHED');
    expect(await list(a)).toHaveLength(50);
  });

  it('TC-SC-007 update value and/or hosts; caches are cleared; the audit has no value', async () => {
    const a = await actor(t, 'sc7');
    const b = await actor(t, 'sc7b');
    const s = await created(a);
    const patch = (body: object) => a.call('PATCH', `/v1/secrets/${s.id}`, body);
    await t.redis.set(`cache:proxy:${a.userId}:abc`, 'cached');
    await t.redis.set(`cache:proxy:${b.userId}:abc`, 'cached');
    expect(t.dekCache.size).toBeGreaterThan(0);

    const longer = `${OTHER_SECRET}-and-more`;
    expect(
      SecretSummarySchema.parse(expectStatus(await patch({ value: longer }), 200)),
    ).toMatchObject({
      hint: 'dp_t…more',
      allowedHosts: [MOCK_HOST],
    });
    expect(await decryptStored(t, s.id)).toBe(longer);
    expect(await t.redis.get(`cache:proxy:${a.userId}:abc`)).toBeNull();
    expect(await t.redis.get(`cache:proxy:${b.userId}:abc`)).toBe('cached');

    expect(
      expectStatus(await patch({ allowedHosts: ['api.github.com', MOCK_HOST] }), 200),
    ).toMatchObject({ hint: 'dp_t…more', allowedHosts: ['api.github.com', MOCK_HOST] });
    expect(await decryptStored(t, s.id)).toBe(longer);
    expectStatus(await patch({ value: TEST_SECRET, allowedHosts: [MOCK_HOST] }), 200);
    expect(await decryptStored(t, s.id)).toBe(TEST_SECRET);
    expect((await patch({})).statusCode).toBe(400);

    const audit = await t.database.pool.query<{ meta: Record<string, unknown> }>(
      "select meta from audit_log where action = 'secret.update' and target_id = $1 order by id",
      [s.id],
    );
    expect(audit.rows.map((r) => r.meta)).toEqual([
      { name: 'TOKEN', allowedHosts: [MOCK_HOST], valueChanged: true },
      { name: 'TOKEN', allowedHosts: ['api.github.com', MOCK_HOST], valueChanged: false },
      { name: 'TOKEN', allowedHosts: [MOCK_HOST], valueChanged: true },
    ]);
  });

  it('TC-SC-008 lists binding counts and last use', async () => {
    const a = await actor(t, 'sc8');
    const s = await created(a);
    const c = await a.canvas();
    const pane = await a.pane();
    for (let i = 0; i < 2; i += 1) {
      const inst = await a.instance(c.id, pane.id);
      expectStatus(
        await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: s.id } }),
        200,
      );
    }
    expect((await list(a))[0]).toMatchObject({ bindingCount: 2, lastUsedAt: null });
    // The proxy records use (T-11); here the repository call it will make stands in for it.
    const at = new Date('2026-11-07T12:00:00Z');
    await createRepositories(t.database.db).secrets.touchLastUsed(a.userId, [s.id], at);
    expect((await list(a))[0]?.lastUsedAt).toBe(at.toISOString());
  });

  it('TC-SC-021 the Keys page’s answer: when each was added and the panes that use it, the user’s own only', async () => {
    const a = await actor(t, 'sc21a');
    const b = await actor(t, 'sc21b');
    const used = await created(a);
    const free = await created(a, { name: 'FREE' });
    await created(b);
    const c = await a.canvas({ name: 'Board' });
    const pane = await a.pane();
    // Twice on the same canvas is one line.
    for (let i = 0; i < 2; i += 1) {
      const inst = await a.instance(c.id, pane.id);
      expectStatus(
        await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: used.id } }),
        200,
      );
    }
    const res = await a.call('GET', '/v1/secrets/usages');
    const { secrets } = SecretUsagesResponseSchema.parse(expectStatus(res, 200));
    expect(secrets.map((s) => s.secretId).sort()).toEqual([used.id, free.id].sort());
    expect(secrets.find((s) => s.secretId === used.id)?.panes).toEqual([
      { paneId: pane.id, paneName: 'Pane', gallerySlug: null, canvasId: c.id, canvasName: 'Board' },
    ]);
    expect(secrets.find((s) => s.secretId === free.id)?.panes).toEqual([]);
    expect(Date.now() - Date.parse(secrets[0]?.createdAt ?? '')).toBeLessThan(60_000);
    // Never a value or its ciphertext (SEC-03).
    expect(res.body).not.toContain(TEST_SECRET);
    // Signed out: nothing.
    expect((await t.request('GET', '/v1/secrets/usages')).statusCode).toBe(401);
  });

  it('TC-SC-022 the services a key can be added for come from the Gallery, with the name and hosts its panes expect', async () => {
    const a = await actor(t, 'sc22');
    const { services } = KeyServicesResponseSchema.parse(
      expectStatus(await a.call('GET', '/v1/secrets/services'), 200),
    );
    expect(services[0]).toMatchObject({
      name: 'GitHub',
      hosts: ['api.github.com'],
      slots: [{ name: 'GITHUB_TOKEN', varies: true }],
    });
    const trello = services.find((s) => s.name === 'Trello');
    expect(trello?.slots.map((s) => s.name)).toEqual(['TRELLO_KEY', 'TRELLO_TOKEN']);
    expect((await t.request('GET', '/v1/secrets/services')).statusCode).toBe(401);
  });

  it('TC-SC-009 deleting a bound secret needs confirmation, then removes its bindings', async () => {
    const a = await actor(t, 'sc9');
    const s = await created(a);
    const c = await a.canvas({ name: 'Board' });
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);
    expectStatus(
      await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: s.id } }),
      200,
    );
    expectStatus(
      await a.call('PUT', `/v1/panes/${pane.id}/preview-bindings`, { slots: { TOKEN: s.id } }),
      200,
    );
    const refused = await a.call('DELETE', `/v1/secrets/${s.id}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      code: 'SECRET_IN_USE',
      usages: [{ paneName: 'Pane', canvasId: c.id, canvasName: 'Board' }],
    });
    expect((await a.call('DELETE', `/v1/secrets/${s.id}?confirm=yes`)).statusCode).toBe(400);
    expectStatus(await a.call('DELETE', `/v1/secrets/${s.id}?confirm=true`), 204);
    expect(await countRows(t, 'instance_secret_bindings', 'secret_id = $1', [s.id])).toBe(0);
    expect(await countRows(t, 'preview_bindings', 'secret_id = $1', [s.id])).toBe(0);
    expect(code(await a.call('DELETE', `/v1/secrets/${s.id}?confirm=true`))).toBe('NOT_FOUND');
    // An unbound secret needs no confirmation.
    const unbound = await created(a, { name: 'FREE' });
    expectStatus(await a.call('DELETE', `/v1/secrets/${unbound.id}`), 204);
  });

  it('TC-SC-010 the first secret creates and wraps the data key once', async () => {
    const a = await actor(t, 'sc10');
    expect(await userRow(a.userId)).toEqual({ wrapped_dek: null, kms_key_id: null });
    const wrapsBefore = kms.calls.wrap;
    await created(a, { name: 'FIRST' });
    const first = await userRow(a.userId);
    expect(first?.wrapped_dek).toEqual(expect.any(String));
    expect(first?.kms_key_id).toBe(kms.keyId);
    await created(a, { name: 'SECOND' });
    expect(await userRow(a.userId)).toEqual(first);
    expect(kms.calls.wrap - wrapsBefore).toBe(1);

    // Concurrent first secrets agree on one data key; every value decrypts with it.
    const c = await actor(t, 'sc10c');
    const made = await Promise.all(['P', 'Q', 'R'].map((name) => created(c, { name })));
    for (const s of made) expect(await decryptStored(t, s.id)).toBe(TEST_SECRET);
  });
});

describe('data key cache and KMS failures (TEST-PLAN §3.4)', () => {
  it('TC-CR-012 the DEK cache entry is evicted on secret update and on account deletion', async () => {
    const a = await actor(t, 'cr12');
    const s = await created(a);
    const keyId = kms.keyId;
    expect(t.dekCache.get(a.userId, keyId)).toBeDefined();
    expectStatus(await a.call('PATCH', `/v1/secrets/${s.id}`, { value: OTHER_SECRET }), 200);
    expect(t.dekCache.get(a.userId, keyId)).toBeUndefined();
    await created(a, { name: 'AGAIN' });
    expect(t.dekCache.get(a.userId, keyId)).toBeDefined();
    const me = expectStatus<{ user: { email: string } }>(await a.call('GET', '/v1/me'), 200);
    expectStatus(await a.call('DELETE', '/v1/me', { confirm: me.user.email }), 204);
    expect(t.dekCache.get(a.userId, keyId)).toBeUndefined();
  });

  it('TC-CR-018 KMS down: POST /secrets is 503 KMS_UNAVAILABLE and writes nothing', async () => {
    const fresh = await actor(t, 'cr18a');
    const existing = await actor(t, 'cr18b');
    await created(existing, { name: 'BEFORE' });
    t.dekCache.clear();
    kms.down = true;
    try {
      for (const a of [fresh, existing]) {
        const res = await create(a, { name: 'DURING' });
        expect(res.statusCode).toBe(503);
        expect(res.json()).toMatchObject({ code: 'KMS_UNAVAILABLE', status: 503 });
        expect(res.body).not.toContain(TEST_SECRET);
      }
      expect(await countRows(t, 'secrets', "name = 'DURING'", [])).toBe(0);
      expect(await userRow(fresh.userId)).toEqual({ wrapped_dek: null, kms_key_id: null });
    } finally {
      kms.down = false;
    }
    await created(fresh, { name: 'AFTER' });
    // The proxy half (an uncached DEK during a proxy call) is part of T-11.
  });
});

describe('changes to secrets are capped (LR-52)', () => {
  it('TC-SC-020 an account makes at most 120 changes to its secrets an hour', async () => {
    const a = await actor(t, 'sc20');
    const secret = await created(a);
    const statuses: number[] = [];
    for (let i = 0; i < SECRET_WRITES_PER_HOUR; i++)
      statuses.push(
        (await a.call('PATCH', `/v1/secrets/${secret.id}`, { allowedHosts: [MOCK_HOST] }))
          .statusCode,
      );
    // The create was the first of the 120.
    expect(statuses.slice(0, SECRET_WRITES_PER_HOUR - 1).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    t.clock.advance(60 * 60 * 1000);
    expect(
      (await a.call('PATCH', `/v1/secrets/${secret.id}`, { allowedHosts: [MOCK_HOST] })).statusCode,
    ).toBe(200);
  });
});

describe('limits set lower by configuration (FR-08.5)', () => {
  it('a value or host list over the configured limits is 400 on create and update, and nothing is written', async () => {
    const small = await createTestApi({
      env: { LIMIT_SECRET_VALUE_BYTES: '32', LIMIT_HOSTS_PER_SECRET: '2' },
    });
    try {
      const a = await actor(small, 'sclim');
      const body = (over: object) => ({
        name: 'TOKEN',
        value: 'v'.repeat(32),
        allowedHosts: [MOCK_HOST],
        ...over,
      });
      const tooLong = 'v'.repeat(33);
      const threeHosts = ['a.dotpane.com', 'b.dotpane.com', 'c.dotpane.com'];
      const cases: [object, string[]][] = [
        [{ value: tooLong }, ['value']],
        [{ allowedHosts: threeHosts }, ['allowedHosts']],
        [{ value: tooLong, allowedHosts: threeHosts }, ['value', 'allowedHosts']],
      ];
      for (const [over, paths] of cases) {
        const res = await a.call('POST', '/v1/secrets', body(over));
        expect(res.statusCode, JSON.stringify(paths)).toBe(400);
        expect(res.json()).toMatchObject({
          code: 'VALIDATION_FAILED',
          errors: paths.map((path) => ({ path })),
        });
      }
      expect(await countRows(small, 'secrets', 'user_id = $1', [a.userId])).toBe(0);

      // At the limits exactly, both are accepted.
      const ok = SecretSummarySchema.parse(
        expectStatus(
          await a.call('POST', '/v1/secrets', body({ allowedHosts: threeHosts.slice(0, 2) })),
          201,
        ),
      );
      for (const [over, paths] of cases) {
        const res = await a.call('PATCH', `/v1/secrets/${ok.id}`, over);
        expect(res.statusCode, JSON.stringify(paths)).toBe(400);
        expect(res.json()).toMatchObject({ errors: paths.map((path) => ({ path })) });
      }
      expect(await decryptStored(small, ok.id)).toBe('v'.repeat(32));
      const audit = await countRows(
        small,
        'audit_log',
        "action = 'secret.update' and target_id = $1",
        [ok.id],
      );
      expect(audit).toBe(0);
    } finally {
      await small.close();
    }
  });
});

describe('a secret deleted while it is being changed', () => {
  const repos = () => t.api.app.get<Repositories>(REPOS);
  /** The next `secrets.get` returns the row, then the row is deleted (another tab deleted it). */
  const deleteAfterGet = (secretId: string) => {
    const r = repos();
    const original = r.secrets.get.bind(r.secrets);
    return vi.spyOn(r.secrets, 'get').mockImplementationOnce(async (userId, id) => {
      const row = await original(userId, id);
      await t.database.pool.query('delete from secrets where id = $1', [secretId]);
      return row;
    });
  };
  const audited = (action: string, id: string) =>
    countRows(t, 'audit_log', 'action = $1 and target_id = $2', [action, id]);

  it('an update that loses the race is 404 and audits nothing', async () => {
    const a = await actor(t, 'scrace1');
    const s = await created(a);
    const spy = deleteAfterGet(s.id);
    try {
      const res = await a.call('PATCH', `/v1/secrets/${s.id}`, { value: OTHER_SECRET });
      expect(res.statusCode).toBe(404);
      expect(code(res)).toBe('NOT_FOUND');
      expect(res.body).not.toContain(OTHER_SECRET);
    } finally {
      spy.mockRestore();
    }
    expect(await audited('secret.update', s.id)).toBe(0);
    expect(await list(a)).toEqual([]);
  });

  it('a delete that loses the race is 404 and audits nothing', async () => {
    const a = await actor(t, 'scrace2');
    const s = await created(a);
    const spy = deleteAfterGet(s.id);
    try {
      const res = await a.call('DELETE', `/v1/secrets/${s.id}`);
      expect(res.statusCode).toBe(404);
      expect(code(res)).toBe('NOT_FOUND');
    } finally {
      spy.mockRestore();
    }
    expect(await audited('secret.delete', s.id)).toBe(0);
  });

  it('an update whose secret is gone by the time bindings are counted reports no bindings', async () => {
    const a = await actor(t, 'scrace3');
    const s = await created(a);
    const c = await a.canvas();
    const inst = await a.instance(c.id, (await a.pane()).id);
    expectStatus(
      await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: s.id } }),
      200,
    );
    const r = repos();
    const original = r.secrets.list.bind(r.secrets);
    const spy = vi.spyOn(r.secrets, 'list').mockImplementationOnce(async (userId) => {
      await t.database.pool.query('delete from secrets where id = $1', [s.id]);
      return original(userId);
    });
    try {
      const res = await a.call('PATCH', `/v1/secrets/${s.id}`, {
        allowedHosts: ['api.github.com'],
      });
      expect(SecretSummarySchema.parse(expectStatus(res, 200))).toMatchObject({
        id: s.id,
        allowedHosts: ['api.github.com'],
        bindingCount: 0,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('a change still succeeds when the proxy cache can’t be cleared; the failure is logged', async () => {
    const a = await actor(t, 'scscan');
    const s = await created(a);
    await t.redis.set(`cache:proxy:${a.userId}:abc`, 'cached');
    const scan = vi.spyOn(t.redis, 'scan').mockRejectedValue(new Error('redis down'));
    try {
      expect(
        expectStatus(
          await a.call('PATCH', `/v1/secrets/${s.id}`, { allowedHosts: ['api.github.com'] }),
          200,
        ),
      ).toMatchObject({ allowedHosts: ['api.github.com'] });
      expectStatus(await a.call('DELETE', `/v1/secrets/${s.id}`), 204);
    } finally {
      scan.mockRestore();
    }
    // The entry stays until it expires (FR-07.4).
    expect(await t.redis.get(`cache:proxy:${a.userId}:abc`)).toBe('cached');
    const failures = t.logs
      .entries()
      .filter(
        (e) => e['msg'] === 'secrets: proxy cache invalidation failed' && e['userId'] === a.userId,
      );
    expect(failures).toHaveLength(2);
    expect(t.logs.text()).not.toContain(TEST_SECRET);
  });
});

describe('data keys for accounts that are gone', () => {
  it('an unknown account gets no data key: 401, and the KMS is never asked', async () => {
    const wraps = kms.calls.wrap;
    const unwraps = kms.calls.unwrap;
    await expect(t.api.app.get(DataKeyService).dekFor(uuidv7())).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    expect([kms.calls.wrap, kms.calls.unwrap]).toEqual([wraps, unwraps]);
  });

  it('an account deleted while its first data key is made gets none, and none is cached', async () => {
    const a = await actor(t, 'dekgone');
    const r = t.api.app.get<Repositories>(REPOS);
    const original = r.users.setDataKeyIfAbsent.bind(r.users);
    const spy = vi
      .spyOn(r.users, 'setDataKeyIfAbsent')
      .mockImplementationOnce(async (userId, wrapped, keyId) => {
        await t.database.pool.query('delete from users where id = $1', [userId]);
        return original(userId, wrapped, keyId);
      });
    try {
      await expect(t.api.app.get(DataKeyService).dekFor(a.userId)).rejects.toThrow(
        'data key missing after setDataKeyIfAbsent',
      );
    } finally {
      spy.mockRestore();
    }
    expect(t.dekCache.get(a.userId, kms.keyId)).toBeUndefined();
    expect(await userRow(a.userId)).toBeUndefined();
  });
});
