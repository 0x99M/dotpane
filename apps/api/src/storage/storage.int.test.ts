// TEST-PLAN §3.12 (STO): pane storage against real Postgres and Redis.
import { StorageKeysResponseSchema, StorageValueResponseSchema } from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, expectStatus } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  // These tests make many writes; the write rate limit has its own tests (TC-STO-003).
  t = await createTestApi({ env: { LIMIT_STORAGE_WRITES_PER_MINUTE: '100000' } });
});
afterAll(async () => {
  await t.close();
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;

async function instanceOf(a: Actor) {
  const c = await a.canvas();
  const pane = await a.pane();
  const inst = await a.instance(c.id, pane.id);
  const base = `/v1/instances/${inst.id}/storage`;
  return {
    id: inst.id,
    pane,
    canvas: c,
    set: (key: string, value: unknown) =>
      a.call('PUT', `${base}/${encodeURIComponent(key)}`, { value }),
    get: (key: string) => a.call('GET', `${base}/${encodeURIComponent(key)}`),
    remove: (key: string) => a.call('DELETE', `${base}/${encodeURIComponent(key)}`),
    keys: async () =>
      StorageKeysResponseSchema.parse(expectStatus(await a.call('GET', base), 200)).keys,
  };
}

/** A JSON string value whose serialisation is exactly `bytes` bytes. */
const jsonOfBytes = (bytes: number) => 'x'.repeat(bytes - 2);

describe('pane storage (FR-09)', () => {
  it('TC-STO-001 round-trips JSON values, lists keys and removes', async () => {
    const a = await actor(t, 'sto1');
    const s = await instanceOf(a);
    const values: Record<string, unknown> = {
      object: { a: [1, { b: null }], ü: 'ß' },
      array: [1, 'two', false],
      number: 3.25,
      string: 'hello',
      null: null,
      'with/slash and space': 1,
    };
    for (const [key, value] of Object.entries(values)) expectStatus(await s.set(key, value), 204);
    for (const [key, value] of Object.entries(values))
      expect(StorageValueResponseSchema.parse(expectStatus(await s.get(key), 200)).value).toEqual(
        value,
      );
    expect(await s.keys()).toEqual(Object.keys(values).sort());
    expectStatus(await s.set('number', 4), 204);
    expect(expectStatus(await s.get('number'), 200)).toEqual({ value: 4 });
    expectStatus(await s.remove('string'), 204);
    expect(code(await s.get('string'))).toBe('NOT_FOUND');
    expectStatus(await s.remove('string'), 204); // removing again is not an error
    expect(await s.keys()).not.toContain('string');
  });

  it('TC-STO-002 enforces value, total, key-count and key-length limits', async () => {
    const a = await actor(t, 'sto2');
    const s = await instanceOf(a);
    const KB = 1024;
    // Value: 64 KB serialised is fine, one byte more is not.
    expectStatus(await s.set('v0', jsonOfBytes(64 * KB)), 204);
    const big = await s.set('big', jsonOfBytes(64 * KB + 1));
    expect(big.statusCode).toBe(413);
    expect(code(big)).toBe('VALIDATION_FAILED');
    // Total: four 64 KB values = 256 KB exactly; any byte more is LIMIT_REACHED.
    for (const key of ['v1', 'v2', 'v3']) expectStatus(await s.set(key, jsonOfBytes(64 * KB)), 204);
    const over = await s.set('one-more', 1);
    expect(over.statusCode).toBe(409);
    expect(code(over)).toBe('LIMIT_REACHED');
    // Replacing a value counts its new size, not old + new.
    expectStatus(await s.set('v3', jsonOfBytes(64 * KB)), 204);
    expectStatus(await s.set('v3', 1), 204);

    const k = await instanceOf(a);
    for (let i = 0; i < 100; i += 1) expectStatus(await k.set(`k${String(i)}`, i), 204);
    const extra = await k.set('k100', 100);
    expect(extra.statusCode).toBe(409);
    expect(code(extra)).toBe('LIMIT_REACHED');
    expectStatus(await k.set('k0', 'replaced'), 204); // an existing key is not a new one
    expect(await k.keys()).toHaveLength(100);

    const l = await instanceOf(a);
    expectStatus(await l.set('k'.repeat(128), 1), 204);
    // 128 characters that arrive percent-encoded as 768 (the router's parameter limit is raw).
    expectStatus(await l.set('ü'.repeat(128), 1), 204);
    expect((await l.set('ü'.repeat(129), 1)).statusCode).toBe(400);
    for (const key of ['k'.repeat(129), '\u0000']) {
      const res = await l.set(key, 1);
      expect(res.statusCode, JSON.stringify(key)).toBe(400);
      expect(code(res)).toBe('VALIDATION_FAILED');
    }
    // An empty key never matches the `:key` route at all.
    expect(code(await l.set('', 1))).toBe('NOT_FOUND');
    expect(await l.keys()).toEqual(['k'.repeat(128), 'ü'.repeat(128)]);
  });

  it('TC-STO-006 `.` and `..` are no storage keys; the placement stays (LR-57)', async () => {
    const a = await actor(t, 'sto6');
    const s = await instanceOf(a);
    for (const key of ['%2E', '%2E%2E']) {
      for (const method of ['PUT', 'GET', 'DELETE'] as const) {
        const res = await a.call(
          method,
          `/v1/instances/${s.id}/storage/${key}`,
          method === 'PUT' ? { value: 1 } : undefined,
        );
        // Refused by the router (404) or the key's rule (400); never the placement's route.
        expect([400, 404], `${method} ${key}`).toContain(res.statusCode);
      }
    }
    expect((await a.call('GET', `/v1/instances/${s.id}/storage`)).statusCode).toBe(200);
  });

  it('TC-STO-004 two instances of the same pane keep separate values', async () => {
    const a = await actor(t, 'sto4');
    const first = await instanceOf(a);
    const inst = await a.instance(first.canvas.id, first.pane.id);
    const second = `/v1/instances/${inst.id}/storage/shared`;
    expectStatus(await first.set('shared', 'first'), 204);
    expectStatus(await a.call('PUT', second, { value: 'second' }), 204);
    expect(expectStatus(await first.get('shared'), 200)).toEqual({ value: 'first' });
    expect(expectStatus(await a.call('GET', second), 200)).toEqual({ value: 'second' });
  });

  it('refuses values Postgres cannot store or that nest too deeply', async () => {
    const a = await actor(t, 'sto-x');
    const s = await instanceOf(a);
    expect((await s.set('nul', 'a\u0000b')).statusCode).toBe(400);
    let deep: unknown = 1;
    for (let i = 0; i < 100; i += 1) deep = [deep];
    expect((await s.set('deep', deep)).statusCode).toBe(400);
    expect((await a.call('PUT', `/v1/instances/${s.id}/storage/k`, {})).statusCode).toBe(400);
    expect(await s.keys()).toEqual([]);
  });
});
