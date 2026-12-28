// TEST-PLAN §3.7 (CV) and §3.8 (LY): canvases and layout against real Postgres and Redis.
import {
  CanvasDetailSchema,
  CanvasSummarySchema,
  MeResponseSchema,
  PutLayoutResponseSchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, countRows, expectStatus, manifestText } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi({ env: { LIMIT_STORAGE_WRITES_PER_MINUTE: '1000' } });
});
afterAll(async () => {
  await t.close();
});

const list = async (a: Actor) =>
  CanvasSummarySchema.array().parse(expectStatus(await a.call('GET', '/v1/canvases'), 200));
const detail = async (a: Actor, id: string) =>
  CanvasDetailSchema.parse(expectStatus(await a.call('GET', `/v1/canvases/${id}`), 200));
const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;

describe('canvases (FR-02)', () => {
  it('TC-CV-001 creates, renames, lists in order with instance counts, and deletes', async () => {
    const a = await actor(t, 'cv1');
    const [one, two, three] = [
      await a.canvas({ name: 'One' }),
      await a.canvas({ name: 'Two' }),
      await a.canvas({ name: 'Three' }),
    ];
    CanvasSummarySchema.parse(one);
    const renamed = expectStatus(
      await a.call('PATCH', `/v1/canvases/${two.id}`, { name: 'Deux' }),
      200,
    );
    expect(CanvasSummarySchema.parse(renamed).name).toBe('Deux');
    const pane = await a.pane();
    await a.instance(one.id, pane.id);
    expect((await list(a)).map((c) => [c.name, c.position, c.instanceCount])).toEqual([
      ['One', 0, 1],
      ['Deux', 1, 0],
      ['Three', 2, 0],
    ]);
    expectStatus(await a.call('DELETE', `/v1/canvases/${three.id}`), 204);
    expect((await list(a)).map((c) => c.name)).toEqual(['One', 'Deux']);
    expect(code(await a.call('DELETE', `/v1/canvases/${three.id}`))).toBe('NOT_FOUND');
  });

  it('TC-CV-002 reorders by target index and renumbers without duplicates under concurrency', async () => {
    const a = await actor(t, 'cv2');
    const ids = [];
    for (const name of ['A', 'B', 'C', 'D']) ids.push((await a.canvas({ name })).id);
    expectStatus(await a.call('PATCH', `/v1/canvases/${String(ids[2])}`, { position: 0 }), 200);
    expect((await list(a)).map((c) => [c.name, c.position])).toEqual([
      ['C', 0],
      ['A', 1],
      ['B', 2],
      ['D', 3],
    ]);
    const moves = await Promise.all(
      ids.map((id, i) => a.call('PATCH', `/v1/canvases/${id}`, { position: (i * 3) % 4 })),
    );
    for (const res of moves) expect(res.statusCode).toBe(200);
    expect((await list(a)).map((c) => c.position)).toEqual([0, 1, 2, 3]);
  });

  it('TC-CV-003 refuses the 21st canvas with LIMIT_REACHED', async () => {
    const a = await actor(t, 'cv3');
    for (let i = 0; i < 20; i += 1) await a.canvas({ name: `C${String(i)}` });
    const res = await a.call('POST', '/v1/canvases', { name: 'one too many' });
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe('LIMIT_REACHED');
    expect(await list(a)).toHaveLength(20);
  });

  it('TC-CV-004 defaults to 12 columns × 64 px and accepts exactly 6–24 and 40–120', async () => {
    const a = await actor(t, 'cv4');
    expect(await a.canvas()).toMatchObject({ columns: 12, cellHeight: 64 });
    const make = (body: object) => a.call('POST', '/v1/canvases', { name: 'G', ...body });
    for (const ok of [{ columns: 6 }, { columns: 24 }, { cellHeight: 40 }, { cellHeight: 120 }])
      expectStatus(await make(ok), 201);
    for (const bad of [{ columns: 5 }, { columns: 25 }, { cellHeight: 39 }, { cellHeight: 121 }]) {
      const res = await make(bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(code(res)).toBe('VALIDATION_FAILED');
    }
    const c = await a.canvas();
    expect((await a.call('PATCH', `/v1/canvases/${c.id}`, { cellHeight: 121 })).statusCode).toBe(
      400,
    );
    expect((await a.call('PATCH', `/v1/canvases/${c.id}`, {})).statusCode).toBe(400);
  });

  it('TC-CV-005 a columns change that would push a pane off the grid is LAYOUT_INVALID', async () => {
    const a = await actor(t, 'cv5');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id, { x: 10, y: 0, w: 2, h: 2 });
    const res = await a.call('PATCH', `/v1/canvases/${c.id}`, { columns: 11, name: 'Narrow' });
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe('LAYOUT_INVALID');
    const before = await detail(a, c.id);
    expect(before).toMatchObject({ columns: 12, name: 'Canvas' });

    expectStatus(
      await a.call('PUT', `/v1/canvases/${c.id}/layout`, {
        layoutVersion: before.layoutVersion,
        items: [{ instanceId: inst.id, x: 0, y: 0, w: 2, h: 2 }],
      }),
      200,
    );
    const narrowed = CanvasSummarySchema.parse(
      expectStatus(await a.call('PATCH', `/v1/canvases/${c.id}`, { columns: 8 }), 200),
    );
    expect(narrowed.columns).toBe(8);
    // A column change is a layout change: a layout validated against 12 columns is now stale.
    expect(narrowed.layoutVersion).toBe(before.layoutVersion + 2);
  });

  it('TC-CV-006 names must be 1–60 characters', async () => {
    const a = await actor(t, 'cv6');
    expectStatus(await a.call('POST', '/v1/canvases', { name: 'x'.repeat(60) }), 201);
    for (const name of ['', '   ', 'x'.repeat(61)]) {
      const res = await a.call('POST', '/v1/canvases', { name });
      expect(res.statusCode, JSON.stringify(name)).toBe(400);
    }
  });

  it('TC-CV-007 deleting a canvas removes its instances, bindings and storage, not panes or secrets', async () => {
    const a = await actor(t, 'cv7');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);
    const secret = await a.secret();
    expectStatus(
      await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expectStatus(await a.call('PUT', `/v1/instances/${inst.id}/storage/k`, { value: 1 }), 204);
    expectStatus(await a.call('DELETE', `/v1/canvases/${c.id}`), 204);
    expect(await countRows(t, 'instances', 'canvas_id = $1', [c.id])).toBe(0);
    expect(await countRows(t, 'instance_secret_bindings', 'instance_id = $1', [inst.id])).toBe(0);
    expect(await countRows(t, 'instance_storage', 'instance_id = $1', [inst.id])).toBe(0);
    expect(await countRows(t, 'panes', 'id = $1', [pane.id])).toBe(1);
    expect(await countRows(t, 'secrets', 'id = $1', [secret])).toBe(1);
  });

  it('TC-CV-008 opening a canvas makes it the last opened one (OQ-31)', async () => {
    const a = await actor(t, 'cv8');
    await a.canvas({ name: 'First' });
    const second = await a.canvas({ name: 'Second' });
    const me = () =>
      a.call('GET', '/v1/me').then((r) => MeResponseSchema.parse(expectStatus(r, 200)));
    expect((await me()).lastCanvasId).toBeNull();
    await detail(a, second.id);
    expect((await me()).lastCanvasId).toBe(second.id);
  });
});

// --- layout --------------------------------------------------------------------------------

/**
 * A 12-column canvas (a board with `{ kind: 'board' }`) with three 2×2 instances of a pane
 * limited to 2×2…6×6.
 */
async function layoutWorld(label: string, canvasBody: Record<string, unknown> = {}) {
  const a = await actor(t, label);
  const c = await a.canvas(canvasBody);
  const manifest = manifestText({ size: { default: [2, 2], min: [2, 2], max: [6, 6] } });
  const pane = await a.pane({ manifest });
  const ids: string[] = [];
  for (let i = 0; i < 3; i += 1) ids.push((await a.instance(c.id, pane.id)).id);
  const [i0 = '', i1 = '', i2 = ''] = ids;
  const version = (await detail(a, c.id)).layoutVersion;
  const put = (layoutVersion: number, items: object[], sections?: object[]) =>
    a.call('PUT', `/v1/canvases/${c.id}/layout`, {
      layoutVersion,
      items,
      ...(sections === undefined ? {} : { sections }),
    });
  const item = (instanceId: string, x: number, y: number, w = 2, h = 2) => ({
    instanceId,
    x,
    y,
    w,
    h,
  });
  const geometry = async () =>
    (await detail(a, c.id)).instances
      .map((i) => [i.id, i.x, i.y, i.w, i.h])
      .sort((p, q) => String(p[0]).localeCompare(String(q[0])));
  return { a, c, pane, i0, i1, i2, version, put, item, geometry };
}

describe('layout (FR-03)', () => {
  it('TC-LY-001 saves a valid layout and returns layoutVersion + 1', async () => {
    const w = await layoutWorld('ly1');
    expect(w.version).toBe(3); // one bump per added instance (OQ-28)
    const res = await w.put(w.version, [
      w.item(w.i0, 0, 2),
      w.item(w.i1, 6, 0, 6, 6),
      w.item(w.i2, 0, 0),
    ]);
    expect(PutLayoutResponseSchema.parse(expectStatus(res, 200))).toEqual({ layoutVersion: 4 });
    const after = await detail(w.a, w.c.id);
    expect(after.layoutVersion).toBe(4);
    expect(after.instances.find((i) => i.id === w.i1)).toMatchObject({ x: 6, y: 0, w: 6, h: 6 });
  });

  it('TC-LY-002 overlap by one cell is LAYOUT_INVALID; touching edges is fine', async () => {
    const w = await layoutWorld('ly2');
    const overlap = await w.put(w.version, [
      w.item(w.i0, 0, 0),
      w.item(w.i1, 1, 1),
      w.item(w.i2, 6, 0),
    ]);
    expect(overlap.statusCode).toBe(409);
    expect(overlap.json()).toMatchObject({
      code: 'LAYOUT_INVALID',
      errors: [{ path: 'items.0', message: 'overlaps another pane' }],
    });
    expectStatus(
      await w.put(w.version, [w.item(w.i0, 0, 0), w.item(w.i1, 0, 2), w.item(w.i2, 2, 0)]),
      200,
    );
  });

  it('TC-LY-003 positions outside the grid are LAYOUT_INVALID', async () => {
    const w = await layoutWorld('ly3');
    for (const [x, y] of [
      [-1, 6],
      [6, -1],
      [11, 6],
    ] as const) {
      const res = await w.put(w.version, [
        w.item(w.i0, 0, 0),
        w.item(w.i1, 2, 0),
        w.item(w.i2, x, y),
      ]);
      expect(res.statusCode, `${String(x)},${String(y)}`).toBe(409);
      expect(code(res)).toBe('LAYOUT_INVALID');
    }
  });

  it('TC-LY-004 enforces the manifest size limits on resized items only (OQ-28)', async () => {
    const w = await layoutWorld('ly4');
    for (const [size, message] of [
      [1, 'minimum size is 2 × 2'],
      [7, 'maximum size is 6 × 6'],
    ] as const) {
      const res = await w.put(w.version, [
        w.item(w.i0, 0, 0, size, size),
        w.item(w.i1, 8, 0),
        w.item(w.i2, 10, 0),
      ]);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'LAYOUT_INVALID', errors: [{ message }] });
    }
    // v2 tightens min to 3×3: the existing 2×2 items may still move, unchanged in size.
    await w.a.saveVersion(
      w.pane.id,
      manifestText({ size: { default: [3, 3], min: [3, 3], max: [6, 6] } }),
    );
    expectStatus(
      await w.put(w.version, [w.item(w.i0, 0, 4), w.item(w.i1, 2, 4), w.item(w.i2, 4, 4)]),
      200,
    );
    const resized = await w.put(w.version + 1, [
      w.item(w.i0, 0, 4, 2, 3),
      w.item(w.i1, 2, 4),
      w.item(w.i2, 4, 4),
    ]);
    expect(code(resized)).toBe('LAYOUT_INVALID');
  });

  it('TC-LY-005 a stale layoutVersion is LAYOUT_CONFLICT', async () => {
    const w = await layoutWorld('ly5');
    const items = [w.item(w.i0, 0, 0), w.item(w.i1, 2, 0), w.item(w.i2, 4, 0)];
    for (const stale of [w.version - 1, w.version + 1]) {
      const res = await w.put(stale, items);
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe('LAYOUT_CONFLICT');
    }
  });

  it('TC-LY-006 is atomic: one invalid item leaves every row and the version unchanged', async () => {
    const w = await layoutWorld('ly6');
    const before = await w.geometry();
    const res = await w.put(w.version, [
      w.item(w.i0, 0, 5),
      w.item(w.i1, 2, 5),
      w.item(w.i2, 11, 5),
    ]);
    expect(code(res)).toBe('LAYOUT_INVALID');
    expect(await w.geometry()).toEqual(before);
    expect((await detail(w.a, w.c.id)).layoutVersion).toBe(w.version);
  });

  it('TC-LY-007 the items must be exactly the canvas instances (OQ-28)', async () => {
    const w = await layoutWorld('ly7');
    const unknown = '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b';
    for (const items of [
      [w.item(w.i0, 0, 0), w.item(w.i1, 2, 0)],
      [w.item(w.i0, 0, 0), w.item(w.i1, 2, 0), w.item(w.i2, 4, 0), w.item(unknown, 6, 0)],
      [w.item(w.i0, 0, 0), w.item(w.i0, 2, 0), w.item(w.i2, 4, 0)],
    ]) {
      const res = await w.put(w.version, items);
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe('LAYOUT_CONFLICT');
    }
  });

  it('TC-LY-008 two concurrent saves with the same version: exactly one wins', async () => {
    const w = await layoutWorld('ly8');
    const results = await Promise.all([
      w.put(w.version, [w.item(w.i0, 0, 3), w.item(w.i1, 2, 3), w.item(w.i2, 4, 3)]),
      w.put(w.version, [w.item(w.i0, 6, 3), w.item(w.i1, 8, 3), w.item(w.i2, 10, 3)]),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(results.map((r) => (r.statusCode === 409 ? code(r) : 'ok')).sort()).toEqual([
      'LAYOUT_CONFLICT',
      'ok',
    ]);
  });

  it('TC-LY-009 adding and removing an instance each bump layoutVersion', async () => {
    const w = await layoutWorld('ly9');
    const added = await w.a.instance(w.c.id, w.pane.id);
    expect((await detail(w.a, w.c.id)).layoutVersion).toBe(w.version + 1);
    expectStatus(await w.a.call('DELETE', `/v1/instances/${added.id}`), 204);
    expect((await detail(w.a, w.c.id)).layoutVersion).toBe(w.version + 2);
  });

  it('TC-LY-010 refuses the 41st instance on a canvas with LIMIT_REACHED', async () => {
    const a = await actor(t, 'ly10');
    const c = await a.canvas();
    const pane = await a.pane({ manifest: manifestText({ size: { default: [1, 1] } }) });
    for (let i = 0; i < 40; i += 1) await a.instance(c.id, pane.id);
    const res = await a.call('POST', `/v1/canvases/${c.id}/instances`, { paneId: pane.id });
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe('LIMIT_REACHED');
    expect((await detail(a, c.id)).instanceCount).toBe(40);
  });
});

// --- boards (FR-03.7, FR-03.10) --------------------------------------------------------------

const section = (n: number, x: number, y: number, extra: object = {}) => ({
  id: `0190a3c4-5b6d-7e8f-9a0b-${String(n).padStart(12, '0')}`,
  name: `Section ${String(n)}`,
  color: 'blue',
  x,
  y,
  w: 8,
  h: 6,
  ...extra,
});

describe('boards (FR-03.7, FR-03.10)', () => {
  it('TC-LY-013 a board takes negative and far positions; overlap and size limits still apply', async () => {
    const w = await layoutWorld('ly13', { kind: 'board' });
    const created = (await list(w.a)).find((c) => c.id === w.c.id);
    expect(created?.kind).toBe('board');
    const res = await w.put(w.version, [
      w.item(w.i0, -40, -12),
      w.item(w.i1, 300, 0, 6, 6),
      w.item(w.i2, 0, -2),
    ]);
    expectStatus(res, 200);
    expect(await w.geometry()).toEqual(
      [
        [w.i0, -40, -12, 2, 2],
        [w.i1, 300, 0, 6, 6],
        [w.i2, 0, -2, 2, 2],
      ].sort((p, q) => String(p[0]).localeCompare(String(q[0]))),
    );
    const version = (await detail(w.a, w.c.id)).layoutVersion;
    const overlap = await w.put(version, [
      w.item(w.i0, -40, -12),
      w.item(w.i1, -39, -11),
      w.item(w.i2, 0, -2),
    ]);
    expect(code(overlap)).toBe('LAYOUT_INVALID');
    const small = await w.put(version, [
      w.item(w.i0, -40, -12, 1, 1),
      w.item(w.i1, 300, 0, 6, 6),
      w.item(w.i2, 0, -2),
    ]);
    expect(small.json()).toMatchObject({
      code: 'LAYOUT_INVALID',
      errors: [{ message: 'minimum size is 2 × 2' }],
    });
    const far = await w.put(version, [
      w.item(w.i0, -10_001, 0),
      w.item(w.i1, 300, 0, 6, 6),
      w.item(w.i2, 0, -2),
    ]);
    expect(far.statusCode).toBe(400);
  });

  it('TC-LY-014 sections save with the layout, replace the old ones, and exist only on boards', async () => {
    const w = await layoutWorld('ly14', { kind: 'board' });
    const items = [w.item(w.i0, 0, 0), w.item(w.i1, 2, 0), w.item(w.i2, 4, 0)];
    expectStatus(await w.put(w.version, items, [section(1, -2, -2), section(2, 20, 0)]), 200);
    const saved = await detail(w.a, w.c.id);
    expect(saved.sections.map((s) => [s.name, s.x, s.y])).toEqual([
      ['Section 1', -2, -2],
      ['Section 2', 20, 0],
    ]);
    // Absent: the sections stay. Present: they're replaced.
    expectStatus(await w.put(saved.layoutVersion, items), 200);
    expect((await detail(w.a, w.c.id)).sections).toHaveLength(2);
    expectStatus(await w.put(saved.layoutVersion + 1, items, [section(3, 0, 9)]), 200);
    const replaced = await detail(w.a, w.c.id);
    expect(replaced.sections.map((s) => s.name)).toEqual(['Section 3']);
    // Each id once; a known colour; at most 50; nothing changes when refused.
    const twice = await w.put(replaced.layoutVersion, items, [section(4, 0, 0), section(4, 9, 9)]);
    expect(twice.json()).toMatchObject({
      code: 'LAYOUT_INVALID',
      errors: [{ path: 'sections.1', message: 'listed twice' }],
    });
    expect(
      (await w.put(replaced.layoutVersion, items, [section(5, 0, 0, { color: 'red' })])).statusCode,
    ).toBe(400);
    const many = Array.from({ length: 51 }, (_, n) => section(100 + n, n * 10, 0));
    expect((await w.put(replaced.layoutVersion, items, many)).statusCode).toBe(400);
    expect((await detail(w.a, w.c.id)).sections.map((s) => s.name)).toEqual(['Section 3']);
    // A dashboard has none.
    const d = await layoutWorld('ly14d');
    const onDashboard = await d.put(
      d.version,
      [d.item(d.i0, 0, 0), d.item(d.i1, 2, 0), d.item(d.i2, 4, 0)],
      [section(6, 0, 0)],
    );
    expect(onDashboard.json()).toMatchObject({
      code: 'LAYOUT_INVALID',
      errors: [{ path: 'sections', message: 'only a board has sections' }],
    });
    expect((await detail(d.a, d.c.id)).sections).toEqual([]);
  });

  it('TC-LY-015 a dashboard becomes a board; a board becomes a dashboard only if every pane fits', async () => {
    const w = await layoutWorld('ly15');
    const before = (await detail(w.a, w.c.id)).layoutVersion;
    const board = expectStatus(
      await w.a.call('PATCH', `/v1/canvases/${w.c.id}`, { kind: 'board' }),
      200,
    );
    expect(CanvasSummarySchema.parse(board)).toMatchObject({
      kind: 'board',
      layoutVersion: before + 1,
    });
    expectStatus(
      await w.put(
        before + 1,
        [w.item(w.i0, -4, 0), w.item(w.i1, 2, 0), w.item(w.i2, 4, 0)],
        [section(7, -6, -1)],
      ),
      200,
    );
    const back = await w.a.call('PATCH', `/v1/canvases/${w.c.id}`, { kind: 'dashboard' });
    expect(back.statusCode).toBe(409);
    expect(code(back)).toBe('LAYOUT_INVALID');
    let version = (await detail(w.a, w.c.id)).layoutVersion;
    expectStatus(
      await w.put(version, [w.item(w.i0, 20, 0), w.item(w.i1, 2, 0), w.item(w.i2, 4, 0)]),
      200,
    );
    const pastColumns = await w.a.call('PATCH', `/v1/canvases/${w.c.id}`, { kind: 'dashboard' });
    expect(code(pastColumns)).toBe('LAYOUT_INVALID');
    version = (await detail(w.a, w.c.id)).layoutVersion;
    expectStatus(
      await w.put(version, [w.item(w.i0, 0, 0), w.item(w.i1, 2, 0), w.item(w.i2, 4, 0)]),
      200,
    );
    expectStatus(await w.a.call('PATCH', `/v1/canvases/${w.c.id}`, { kind: 'dashboard' }), 200);
    const dashboard = await detail(w.a, w.c.id);
    expect(dashboard).toMatchObject({ kind: 'dashboard', sections: [] });
    // Its old sections went with the dashboard: as a board again, it has none.
    expectStatus(await w.a.call('PATCH', `/v1/canvases/${w.c.id}`, { kind: 'board' }), 200);
    expect((await detail(w.a, w.c.id)).sections).toEqual([]);
  });

  it('TC-LY-016 on a board a new pane goes to the free spot nearest `near`; a dashboard ignores it', async () => {
    const a = await actor(t, 'ly16');
    const board = await a.canvas({ kind: 'board' });
    const manifest = manifestText({ size: { default: [4, 2] } });
    const pane = await a.pane({ manifest });
    const add = (canvasId: string, body: object) =>
      a.call('POST', `/v1/canvases/${canvasId}/instances`, { paneId: pane.id, ...body });
    const first = expectStatus(await add(board.id, { near: { x: -30, y: -10 } }), 201);
    expect(first).toMatchObject({ x: -32, y: -11, w: 4, h: 2 });
    const second = expectStatus<{ x: number; y: number }>(
      await add(board.id, { near: { x: -30, y: -10 } }),
      201,
    );
    expect([second.x, second.y]).not.toEqual([-32, -11]);
    expect(Math.abs(second.x + 32) + Math.abs(second.y + 11)).toBeLessThanOrEqual(4);
    // Without `near`: the first free spot from 0, 0. An explicit spot may be negative.
    expect(expectStatus(await add(board.id, {}), 201)).toMatchObject({ x: 0, y: 0 });
    expect(expectStatus(await add(board.id, { x: -100, y: 50 }), 201)).toMatchObject({
      x: -100,
      y: 50,
    });
    const dashboard = await a.canvas();
    expect(expectStatus(await add(dashboard.id, { near: { x: -30, y: -10 } }), 201)).toMatchObject({
      x: 0,
      y: 0,
    });
    const negative = await add(dashboard.id, { x: -1, y: 0 });
    expect(code(negative)).toBe('LAYOUT_INVALID');
  });
});
