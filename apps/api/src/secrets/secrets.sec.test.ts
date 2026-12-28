// SEC-03 / SEC-16 for the vault: TC-SC-003, TC-SC-011, TC-SC-012, and the secrets half of
// TC-OBS-002 / TC-OBS-004 (the proxy half lands with T-11).
import { decryptSecret, LocalDevKeyProvider } from '@dotpane/crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OTHER_SECRET, SPECIAL_SECRET, TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, expectStatus, MOCK_HOST } from '../testing/resources.ts';
import { containsLeak, decryptStored } from '../testing/secrets.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

const responses: LightMyRequestResponse[] = [];
async function call(a: Actor, method: string, url: string, body?: unknown, headers = {}) {
  const res = await t.request(method, url, {
    cookie: a.cookie,
    body,
    headers: { authorization: `Bearer ${TEST_SECRET}`, ...headers },
  });
  responses.push(res);
  return res;
}
const leaked = (res: LightMyRequestResponse, value: string) =>
  containsLeak(res.body, value) || containsLeak(JSON.stringify(res.headers), value);

describe('the vault never gives a value back (SEC-03)', () => {
  it('TC-SC-003 no response body or header contains the value, including validation failures', async () => {
    const a = await actor(t, 'sc3');
    const base = { name: 'TOKEN', allowedHosts: [MOCK_HOST] };
    for (const value of [TEST_SECRET, SPECIAL_SECRET]) {
      const name = value === TEST_SECRET ? 'TOKEN' : 'SPECIAL';
      const made = await call(a, 'POST', '/v1/secrets', { ...base, name, value });
      const id = expectStatus<{ id: string }>(made, 201).id;
      await call(a, 'PATCH', `/v1/secrets/${id}`, { value });
      await call(a, 'GET', '/v1/secrets');
      // Validation failures with the value in the request (TC-OBS-004 for the vault).
      for (const bad of [
        { ...base, name: 'bad name', value },
        { ...base, value, extra: value },
        { ...base, name, value }, // duplicate name
        { ...base, name: 'OK', value, allowedHosts: [value] },
        { ...base, name: 'LONG', value: `${value}${'x'.repeat(9000)}` },
        { value: 1, name: value },
      ])
        expect((await call(a, 'POST', '/v1/secrets', bad)).statusCode).toBeGreaterThanOrEqual(400);
      expect((await call(a, 'PATCH', `/v1/secrets/${id}`, { value, nope: 1 })).statusCode).toBe(
        400,
      );
    }
    expect(responses.length).toBeGreaterThan(10);
    for (const res of responses)
      for (const value of [TEST_SECRET, SPECIAL_SECRET])
        expect(leaked(res, value), `${String(res.statusCode)} ${res.body}`).toBe(false);
  });

  it('TC-SC-011 at rest: 12-byte IV, 16-byte tag, no plaintext anywhere; ciphertext is bound to its row', async () => {
    const a = await actor(t, 'sc11');
    const b = await actor(t, 'sc11b');
    const one = expectStatus<{ id: string }>(
      await call(a, 'POST', '/v1/secrets', {
        name: 'ONE',
        value: TEST_SECRET,
        allowedHosts: [MOCK_HOST],
      }),
      201,
    ).id;
    const two = expectStatus<{ id: string }>(
      await call(a, 'POST', '/v1/secrets', {
        name: 'TWO',
        value: OTHER_SECRET,
        allowedHosts: [MOCK_HOST],
      }),
      201,
    ).id;
    expectStatus(
      await call(b, 'POST', '/v1/secrets', {
        name: 'B',
        value: OTHER_SECRET,
        allowedHosts: [MOCK_HOST],
      }),
      201,
    );
    const { rows } = await t.database.pool.query<{
      id: string;
      user_id: string;
      iv: Buffer;
      ciphertext: Buffer;
      auth_tag: Buffer;
    }>(
      'select id, user_id, iv, ciphertext, auth_tag from secrets where user_id = $1 order by name',
      [a.userId],
    );
    for (const row of rows) {
      expect(row.iv).toHaveLength(12);
      expect(row.auth_tag).toHaveLength(16);
      expect(row.ciphertext.toString('utf8')).not.toContain('dp_test');
    }
    // No text, jsonb or bytea column of any table holds the plaintext (encrypted columns are
    // compared as bytes above).
    for (const table of ['users', 'secrets', 'audit_log', 'instance_storage', 'panes']) {
      const dump = await t.database.pool.query<{ row: string }>(
        `select row_to_json(x)::text as row from ${table} x`,
      );
      for (const r of dump.rows) {
        expect(containsLeak(r.row, TEST_SECRET), table).toBe(false);
        expect(containsLeak(r.row, OTHER_SECRET), table).toBe(false);
      }
    }
    expect(await decryptStored(t, one)).toBe(TEST_SECRET);

    // Moving ONE's ciphertext onto TWO (same user) or onto B's row fails authentication (AAD).
    const source = rows.find((r) => r.id === one);
    if (source === undefined || t.config.kms.provider !== 'local') throw new Error('setup');
    const keys = new LocalDevKeyProvider({ kekHex: t.config.kms.kekHex, nodeEnv: 'test' });
    const { rows: users } = await t.database.pool.query<{
      id: string;
      wrapped_dek: string;
      kms_key_id: string;
    }>('select id, wrapped_dek, kms_key_id from users where id = any($1)', [[a.userId, b.userId]]);
    const dekOf = async (userId: string) => {
      const u = users.find((x) => x.id === userId);
      if (u === undefined) throw new Error('setup');
      return keys.unwrap(u.wrapped_dek, u.kms_key_id);
    };
    const sealed = { iv: source.iv, ciphertext: source.ciphertext, authTag: source.auth_tag };
    const dekA = await dekOf(a.userId);
    expect(() => decryptSecret({ ...sealed, dek: dekA, userId: a.userId, secretId: two })).toThrow(
      /decryption failed/,
    );
    const dekB = await dekOf(b.userId);
    expect(() => decryptSecret({ ...sealed, dek: dekB, userId: b.userId, secretId: one })).toThrow(
      /decryption failed/,
    );
    expect(decryptSecret({ ...sealed, dek: dekA, userId: a.userId, secretId: one })).toBe(
      TEST_SECRET,
    );
  });

  it('TC-SC-012 create, update and delete are audited with the name and hosts only', async () => {
    const a = await actor(t, 'sc12');
    const id = expectStatus<{ id: string }>(
      await call(a, 'POST', '/v1/secrets', {
        name: 'AUDITED',
        value: TEST_SECRET,
        allowedHosts: [MOCK_HOST],
      }),
      201,
    ).id;
    expectStatus(await call(a, 'PATCH', `/v1/secrets/${id}`, { value: OTHER_SECRET }), 200);
    expectStatus(await call(a, 'DELETE', `/v1/secrets/${id}`), 204);
    const audit = await t.database.pool.query<{
      action: string;
      target_type: string;
      target_id: string;
      meta: Record<string, unknown>;
    }>(
      'select action, target_type, target_id, meta from audit_log where user_id = $1 and target_id = $2 order by id',
      [a.userId, id],
    );
    expect(audit.rows).toEqual([
      {
        action: 'secret.create',
        target_type: 'secret',
        target_id: id,
        meta: { name: 'AUDITED', allowedHosts: [MOCK_HOST] },
      },
      {
        action: 'secret.update',
        target_type: 'secret',
        target_id: id,
        meta: { name: 'AUDITED', allowedHosts: [MOCK_HOST], valueChanged: true },
      },
      {
        action: 'secret.delete',
        target_type: 'secret',
        target_id: id,
        meta: { name: 'AUDITED', allowedHosts: [MOCK_HOST] },
      },
    ]);
    const text = JSON.stringify(audit.rows);
    for (const value of [TEST_SECRET, OTHER_SECRET]) expect(containsLeak(text, value)).toBe(false);
    expect(text).not.toContain('dp_t…');
  });

  it('TC-OBS-002 (secrets routes) the captured api logs never contain a value', () => {
    // Every request above went through the secrets routes with the value in the body and an
    // authorization header and session cookie; failures were logged at error level too.
    expect(t.logs.lines.length).toBeGreaterThan(0);
    const logs = t.logs.text();
    for (const value of [TEST_SECRET, SPECIAL_SECRET, OTHER_SECRET])
      expect(containsLeak(logs, value), value).toBe(false);
  });
});
