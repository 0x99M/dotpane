// Repository behaviour against real Postgres (T-06). Business rules (limits, validation) are the
// api's job (T-08/T-09); these check the data layer does exactly what it promises.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { uuidv7 } from 'uuidv7';

import {
  type Repositories,
  type RepositoryConflict,
  createRepositories,
} from './repositories/index.ts';
import {
  VALID_MANIFEST,
  createTestDatabase,
  createUser,
  createWorld,
  type TestDatabase,
} from './testing/index.ts';

let t: TestDatabase;
let r: Repositories;
beforeAll(async () => {
  t = await createTestDatabase();
  r = createRepositories(t.db);
});
afterAll(async () => {
  await t.destroy();
});

const version = {
  html: 'h',
  css: 'c',
  js: 'j',
  manifest: VALID_MANIFEST,
  contentHash: 'x',
  sizeBytes: 3,
};

describe('canvases', () => {
  it('appends positions, lists in order with instance counts, and moves with renumbering (OQ-32)', async () => {
    const u = await createUser(t.db);
    const [a, b, c] = [
      await r.canvases.create(u, { name: 'A' }),
      await r.canvases.create(u, { name: 'B' }),
      await r.canvases.create(u, { name: 'C' }),
    ];
    expect([a.position, b.position, c.position]).toEqual([0, 1, 2]);
    expect(a).toMatchObject({ columns: 12, cellHeight: 64, layoutVersion: 0 });
    expect(await r.canvases.move(u, c.id, 0)).toBe(true);
    expect((await r.canvases.list(u)).map((x) => [x.name, x.position])).toEqual([
      ['C', 0],
      ['A', 1],
      ['B', 2],
    ]);
    expect(await r.canvases.move(u, a.id, 99)).toBe(true);
    expect((await r.canvases.list(u)).map((x) => x.name)).toEqual(['C', 'B', 'A']);
    expect(await r.canvases.count(u)).toBe(3);
  });

  it('updates, counts instances and removes', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    expect((await r.canvases.list(u))[0]?.instanceCount).toBe(1);
    expect((await r.canvases.update(u, w.canvas.id, { name: 'Renamed', columns: 8 }))?.name).toBe(
      'Renamed',
    );
    expect(await r.users.setLastCanvas(u, w.canvas.id)).toBe(true);
    expect((await r.users.get(u))?.lastCanvasId).toBe(w.canvas.id);
    expect(await r.canvases.remove(u, w.canvas.id)).toBe(true);
    expect((await r.users.get(u))?.lastCanvasId).toBeNull(); // ON DELETE SET NULL
    expect(await r.canvases.remove(u, w.canvas.id)).toBe(false);
  });
});

describe('panes and versions', () => {
  it('stores the draft manifest as raw text (OQ-26) and numbers versions v1, v2… under concurrency', async () => {
    const u = await createUser(t.db);
    const pane = await r.panes.create(u, {
      name: 'P',
      html: '',
      css: '',
      js: '',
      manifestText: '{not json',
    });
    expect(pane.draftManifest).toEqual({ raw: '{not json' });
    const saved = await r.panes.saveDraft(u, pane.id, {
      html: '<b>',
      css: '',
      js: '',
      manifestText: '{ "name": "x" }',
    });
    expect(saved?.draftManifest).toEqual({ raw: '{ "name": "x" }' });
    expect(saved?.draftUpdatedAt).toBeInstanceOf(Date);

    // Distinct content per version: identical content would be deduped (see the T-08 tests below).
    const made = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        r.versions.create(u, pane.id, { ...version, contentHash: `x${String(i)}` }),
      ),
    );
    expect(made.map((v) => v?.number).sort()).toEqual([1, 2, 3, 4, 5]);
    expect((await r.panes.get(u, pane.id))?.latestVersionNumber).toBe(5);
    expect((await r.versions.latest(u, pane.id))?.number).toBe(5);
    expect((await r.versions.get(u, pane.id, 2))?.number).toBe(2);
    expect((await r.versions.list(u, pane.id)).map((v) => v.number)).toEqual([5, 4, 3, 2, 1]);
  });

  it('refuses to delete a pane in use and lists the canvases (FR-04.8)', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    const second = await r.canvases.create(u, { name: 'Second' });
    await r.instances.create(u, second.id, { paneId: w.pane.id, x: 0, y: 0, w: 4, h: 3 });
    const res = await r.panes.remove(u, w.pane.id);
    expect(res).toEqual({
      deleted: false,
      reason: 'in_use',
      canvases: [
        { canvasId: w.canvas.id, canvasName: 'Home' },
        { canvasId: second.id, canvasName: 'Second' },
      ],
    });
    expect((await r.panes.list(u))[0]?.usedOnCanvases).toBe(2);
    const free = await r.panes.create(u, {
      name: 'Free',
      html: '',
      css: '',
      js: '',
      manifestText: '{}',
    });
    expect(await r.panes.remove(u, free.id)).toEqual({ deleted: true });
    expect(await r.panes.remove(u, free.id)).toEqual({ deleted: false, reason: 'not_found' });
  });
});

describe('instances and layout (FR-03.4, OQ-28)', () => {
  it('bumps layoutVersion on add/remove and applies a full layout atomically', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    const canvas = await r.canvases.get(u, w.canvas.id);
    expect(canvas?.layoutVersion).toBe(1);
    const second = await r.instances.create(u, w.canvas.id, {
      paneId: w.pane.id,
      x: 4,
      y: 0,
      w: 4,
      h: 3,
    });
    expect((await r.canvases.get(u, w.canvas.id))?.layoutVersion).toBe(2);
    const items = [
      { instanceId: w.instance.id, x: 0, y: 3, w: 4, h: 3 },
      { instanceId: second?.id ?? '', x: 8, y: 0, w: 4, h: 3 },
    ];
    expect(await r.instances.applyLayout(u, w.canvas.id, 1, items)).toEqual({
      status: 'conflict',
      layoutVersion: 2,
    });
    expect(await r.instances.applyLayout(u, w.canvas.id, 2, items.slice(0, 1))).toEqual({
      status: 'mismatch',
    });
    expect(
      await r.instances.applyLayout(
        u,
        w.canvas.id,
        2,
        [items[0], items[0]].filter((x) => x !== undefined),
      ),
    ).toEqual({ status: 'mismatch' });
    expect(await r.instances.applyLayout(u, w.canvas.id, 2, items)).toEqual({
      status: 'ok',
      layoutVersion: 3,
    });
    expect(
      (await r.instances.listByCanvas(u, w.canvas.id)).map((x) => [x.instance.x, x.instance.y]),
    ).toEqual([
      [8, 0],
      [0, 3],
    ]);
    expect(await r.instances.remove(u, second?.id ?? '')).toBe(true);
    expect((await r.canvases.get(u, w.canvas.id))?.layoutVersion).toBe(4);
    expect(await r.instances.countOnCanvas(u, w.canvas.id)).toBe(1);
  });

  it('two concurrent saves with the same version: exactly one wins', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    const item = (x: number) => [{ instanceId: w.instance.id, x, y: 0, w: 4, h: 3 }];
    const results = await Promise.all([
      r.instances.applyLayout(u, w.canvas.id, 1, item(1)),
      r.instances.applyLayout(u, w.canvas.id, 1, item(2)),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual(['conflict', 'ok']);
  });

  it('updates props and reads an instance with its canvas and pane', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    await r.instances.updateProps(u, w.instance.id, { label: 'x' });
    const got = await r.instances.get(u, w.instance.id);
    expect(got?.instance.props).toEqual({ label: 'x' });
    expect(got?.canvas.id).toBe(w.canvas.id);
    expect(got?.pane.id).toBe(w.pane.id);
  });
});

describe('secrets, bindings, storage', () => {
  it('lists secrets with binding counts and never the ciphertext; reports usages', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    const [summary] = await r.secrets.list(u);
    expect(summary).toMatchObject({ name: 'TOKEN', bindingCount: 1, hint: 'dp_t…9c2e' });
    expect(Object.keys(summary ?? {})).not.toContain('ciphertext');
    expect(await r.secrets.usages(u, w.secret.id)).toEqual([
      { paneName: 'Pane', canvasId: w.canvas.id, canvasName: 'Home' },
    ]);
    expect(await r.secrets.touchLastUsed(u, [w.secret.id], new Date('2026-11-07T00:00:00Z'))).toBe(
      1,
    );
    expect((await r.secrets.get(u, w.secret.id))?.lastUsedAt?.toISOString()).toBe(
      '2026-11-07T00:00:00.000Z',
    );
    expect((await r.secrets.getMany(u, [w.secret.id])).length).toBe(1);
    expect(
      (await r.secrets.update(u, w.secret.id, { allowedHosts: ['a.example.org'] }))?.allowedHosts,
    ).toEqual(['a.example.org']);
    expect(await r.secrets.remove(u, w.secret.id)).toBe(true);
    expect(await r.bindings.listForInstance(u, w.instance.id)).toEqual([]); // cascaded
  });

  it("binds and unbinds slots, and refuses another user's secret", async () => {
    const u = await createUser(t.db);
    const v = await createUser(t.db);
    const w = await createWorld(t.db, u);
    const foreign = await createWorld(t.db, v);
    expect(await r.bindings.setForInstance(u, w.instance.id, { TOKEN: null })).toBe(true);
    expect(await r.bindings.listForInstance(u, w.instance.id)).toEqual([]);
    expect(await r.bindings.setForInstance(u, w.instance.id, { TOKEN: foreign.secret.id })).toBe(
      false,
    );
    expect(await r.bindings.setForPreview(u, w.pane.id, { TOKEN: foreign.secret.id })).toBe(false);
    expect(await r.bindings.listForPreview(u, w.pane.id)).toEqual([
      { slot: 'TOKEN', secretId: w.secret.id },
    ]);
    expect(await r.bindings.setForInstance(u, w.instance.id, { TOKEN: w.secret.id })).toBe(true);
    expect(await r.bindings.listForCanvas(u, w.canvas.id)).toEqual([
      { instanceId: w.instance.id, slot: 'TOKEN', secretId: w.secret.id },
    ]);
  });

  it('upserts storage values and totals them', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    await r.storage.set(u, w.instance.id, 'counter', { n: 2 }, 7);
    await r.storage.set(u, w.instance.id, 'other', [1, 2], 5);
    expect(await r.storage.keys(u, w.instance.id)).toEqual(['counter', 'other']);
    expect(await r.storage.get(u, w.instance.id, 'counter')).toEqual({ value: { n: 2 } });
    expect(await r.storage.totals(u, w.instance.id)).toEqual({ keys: 2, bytes: 12 });
    expect(await r.storage.remove(u, w.instance.id, 'other')).toBe(true);
    expect(await r.storage.totals(u, w.instance.id)).toEqual({ keys: 1, bytes: 7 });
  });

  it('sets the data key only once (first secret, TDD §10.1)', async () => {
    const u = await createUser(t.db);
    expect(await r.users.setDataKeyIfAbsent(u, 'wrapped-1', 'kid')).toEqual({
      wrappedDek: 'wrapped-1',
      kmsKeyId: 'kid',
    });
    expect(await r.users.setDataKeyIfAbsent(u, 'wrapped-2', 'kid2')).toEqual({
      wrappedDek: 'wrapped-1',
      kmsKeyId: 'kid',
    });
  });
});

const conflict = (reason: RepositoryConflict['reason']): unknown =>
  expect.objectContaining({ name: 'RepositoryConflict', reason });

describe('T-08: rules checked atomically inside the repository', () => {
  it('canvas and pane limits hold under concurrent creates (FR-02.1, FR-04.9)', async () => {
    const u = await createUser(t.db);
    const canvases = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) =>
        r.canvases.create(u, { name: `C${String(i)}` }, { limit: 3 }),
      ),
    );
    expect(canvases.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
    for (const x of canvases.filter((y) => y.status === 'rejected'))
      expect(x.reason).toEqual(conflict('limit_reached'));
    expect(await r.canvases.count(u)).toBe(3);
    expect((await r.canvases.list(u)).map((c) => c.position)).toEqual([0, 1, 2]);

    const pane = { name: 'P', html: '', css: '', js: '', manifestText: '{}' };
    const panes = await Promise.allSettled(
      Array.from({ length: 4 }, () => r.panes.create(u, pane, { limit: 2 })),
    );
    expect(panes.filter((x) => x.status === 'fulfilled')).toHaveLength(2);
    await expect(r.panes.create(u, pane, { limit: 2 })).rejects.toEqual(conflict('limit_reached'));
  });

  it('a columns change is refused when an instance would not fit, atomically (FR-02.2)', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    await r.instances.create(u, w.canvas.id, { paneId: w.pane.id, x: 8, y: 0, w: 4, h: 3 });
    const before = await r.canvases.get(u, w.canvas.id);
    await expect(
      r.canvases.update(u, w.canvas.id, { name: 'Changed', columns: 11 }),
    ).rejects.toEqual(conflict('layout_invalid'));
    expect(await r.canvases.get(u, w.canvas.id)).toEqual(before);

    const ok = await r.canvases.update(u, w.canvas.id, { columns: 12, cellHeight: 80 });
    expect(ok).toMatchObject({ columns: 12, cellHeight: 80 });
    // Same column count: no layout change, no version bump.
    expect(ok?.layoutVersion).toBe(before?.layoutVersion);
    const wider = await r.canvases.update(u, w.canvas.id, { columns: 16 });
    expect(wider?.layoutVersion).toBe((before?.layoutVersion ?? 0) + 1);
    expect(await r.canvases.update(u, uuidv7(), { name: 'x' })).toBeUndefined();
  });

  it('update moves a canvas in the same transaction (OQ-32)', async () => {
    const u = await createUser(t.db);
    const [a, b] = [
      await r.canvases.create(u, { name: 'A' }),
      await r.canvases.create(u, { name: 'B' }),
    ];
    expect(await r.canvases.update(u, b.id, { name: 'B2', position: 0 })).toMatchObject({
      name: 'B2',
      position: 0,
    });
    expect((await r.canvases.get(u, a.id))?.position).toBe(1);
  });

  it('versions dedupe against the latest only (FR-04.6, OQ-27)', async () => {
    const u = await createUser(t.db);
    const pane = await r.panes.create(u, {
      name: 'P',
      html: '',
      css: '',
      js: '',
      manifestText: '{}',
    });
    const v1 = await r.versions.create(u, pane.id, { ...version, contentHash: 'X' });
    const same = await r.versions.create(u, pane.id, { ...version, contentHash: 'X' });
    expect([v1?.number, v1?.created, same?.number, same?.created]).toEqual([1, true, 1, false]);
    const v2 = await r.versions.create(u, pane.id, { ...version, contentHash: 'Y' });
    const v3 = await r.versions.create(u, pane.id, { ...version, contentHash: 'X' });
    expect([v2?.number, v3?.number, v3?.created]).toEqual([2, 3, true]);
    const racing = await Promise.all(
      Array.from({ length: 4 }, () =>
        r.versions.create(u, pane.id, { ...version, contentHash: 'Z' }),
      ),
    );
    expect(racing.map((v) => v?.number)).toEqual([4, 4, 4, 4]);
    expect(racing.filter((v) => v?.created)).toHaveLength(1);
  });

  it('instance create checks the layout version and the per-canvas limit under the lock (FR-03.6)', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    const at = (y: number) => ({ paneId: w.pane.id, x: 0, y, w: 1, h: 1 });
    await expect(
      r.instances.create(u, w.canvas.id, at(10), { expectedLayoutVersion: 0 }),
    ).rejects.toEqual(conflict('layout_conflict'));
    expect(await r.instances.countOnCanvas(u, w.canvas.id)).toBe(1);
    const made = await r.instances.create(u, w.canvas.id, at(10), {
      expectedLayoutVersion: 1,
      limit: 2,
    });
    expect(made?.y).toBe(10);
    await expect(r.instances.create(u, w.canvas.id, at(20), { limit: 2 })).rejects.toEqual(
      conflict('limit_reached'),
    );
    const listed = await r.instances.listByCanvas(u, w.canvas.id);
    expect(listed.map((x) => x.manifest)).toEqual([VALID_MANIFEST, VALID_MANIFEST]);
  });

  it('storage limits count the write being made, not the value it replaces (FR-09.2)', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u); // holds 'counter' (7 bytes)
    const limits = { maxKeys: 2, maxTotalBytes: 20 };
    expect(await r.storage.set(u, w.instance.id, 'a', 1, 13, limits)).toBe(true); // 20 total
    await expect(r.storage.set(u, w.instance.id, 'b', 1, 1, limits)).rejects.toEqual(
      conflict('limit_reached'),
    ); // third key
    expect(await r.storage.set(u, w.instance.id, 'a', 2, 13, limits)).toBe(true); // replace
    await expect(r.storage.set(u, w.instance.id, 'a', 3, 14, limits)).rejects.toEqual(
      conflict('limit_reached'),
    ); // 21 bytes
    expect(await r.storage.totals(u, w.instance.id)).toEqual({ keys: 2, bytes: 20 });
    expect(await r.storage.get(u, w.instance.id, 'a')).toEqual({ value: 2 });
  });

  it('stores the JSON value null as a value, not as a missing one (FR-09.1)', async () => {
    const u = await createUser(t.db);
    const w = await createWorld(t.db, u);
    expect(await r.storage.set(u, w.instance.id, 'nothing', null, 4)).toBe(true);
    expect(await r.storage.get(u, w.instance.id, 'nothing')).toEqual({ value: null });
    expect(await r.storage.set(u, w.instance.id, 'nothing', 'x', 3)).toBe(true);
    expect(await r.storage.set(u, w.instance.id, 'nothing', null, 4)).toBe(true);
    expect(await r.storage.get(u, w.instance.id, 'nothing')).toEqual({ value: null });
  });
});
