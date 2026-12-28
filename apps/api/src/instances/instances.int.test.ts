// TEST-PLAN §3.10 (IN): instances, props and bindings against real Postgres.
import {
  BindingsResponseSchema,
  CanvasDetailSchema,
  InstanceRuntimeSchema,
  InstanceSummarySchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { actor, countRows, expectStatus, manifestText } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi({ env: { LIMIT_STORAGE_WRITES_PER_MINUTE: '1000' } });
});
afterAll(async () => {
  await t.close();
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
const wide = manifestText({ size: { default: [4, 6], min: [1, 1], max: [12, 12] } });

describe('instances (FR-05)', () => {
  it('TC-IN-001 lands at the first free spot in reading order, or below a full row', async () => {
    const a = await actor(t, 'in1');
    const c = await a.canvas();
    const pane = await a.pane({ manifest: wide });
    await a.instance(c.id, pane.id, { x: 0, y: 0, w: 4, h: 6 });
    await a.instance(c.id, pane.id, { x: 4, y: 0, w: 8, h: 2 });
    const placed = InstanceSummarySchema.parse(await a.instance(c.id, pane.id));
    expect(placed).toMatchObject({ x: 4, y: 2, w: 4, h: 6, paneId: pane.id, versionNumber: 1 });

    const full = await a.canvas();
    await a.instance(full.id, pane.id, { x: 0, y: 0, w: 12, h: 3 });
    expect(await a.instance(full.id, pane.id)).toMatchObject({ x: 0, y: 3, w: 4, h: 6 });
  });

  it('TC-IN-002 an explicit free position is used; an overlapping one is LAYOUT_INVALID', async () => {
    const a = await actor(t, 'in2');
    const c = await a.canvas();
    const pane = await a.pane({ manifest: wide });
    expect(await a.instance(c.id, pane.id, { x: 2, y: 1 })).toMatchObject({ x: 2, y: 1, w: 4 });
    for (const at of [
      { x: 0, y: 0 },
      { x: 9, y: 20 },
      { x: 8, y: 20, w: 2, h: 13 },
    ]) {
      const res = await a.call('POST', `/v1/canvases/${c.id}/instances`, {
        paneId: pane.id,
        ...at,
      });
      expect(res.statusCode, JSON.stringify(at)).toBe(409);
      expect(code(res)).toBe('LAYOUT_INVALID');
    }
    const half = await a.call('POST', `/v1/canvases/${c.id}/instances`, { paneId: pane.id, x: 1 });
    expect(half.statusCode).toBe(400);
  });

  it('TC-IN-003 a pane without a saved version cannot be placed (OQ-29)', async () => {
    const a = await actor(t, 'in3');
    const c = await a.canvas();
    const pane = await a.pane({ version: false });
    const res = await a.call('POST', `/v1/canvases/${c.id}/instances`, { paneId: pane.id });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ path: 'paneId' }],
    });
  });

  it('TC-IN-004 props are validated against the manifest', async () => {
    const a = await actor(t, 'in4');
    const c = await a.canvas();
    const pane = await a.pane({
      manifest: manifestText({
        props: {
          refresh: { type: 'number', label: 'Refresh', min: 15, max: 3600 },
          sort: { type: 'select', label: 'Sort', options: ['newest', 'oldest'] },
          repos: { type: 'string[]', label: 'Repos' },
          drafts: { type: 'boolean', label: 'Drafts' },
        },
      }),
    });
    const inst = await a.instance(c.id, pane.id);
    const patch = (props: object) => a.call('PATCH', `/v1/instances/${inst.id}`, { props });
    const cases: [object, string][] = [
      [{ drafts: 'yes' }, 'props.drafts'],
      [{ sort: 'random' }, 'props.sort'],
      [{ refresh: 14 }, 'props.refresh'],
      [{ refresh: 3601 }, 'props.refresh'],
      [{ repos: ['a/b', 7] }, 'props.repos.1'],
      [{ unknown: 1 }, 'props.unknown'],
    ];
    for (const [props, path] of cases) {
      const res = await patch(props);
      expect(res.statusCode, JSON.stringify(props)).toBe(422);
      expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', errors: [{ path }] });
    }
    const valid = { refresh: 60, sort: 'oldest', repos: ['a/b'], drafts: true };
    expect(InstanceSummarySchema.parse(expectStatus(await patch(valid), 200)).props).toEqual(valid);
    const canvas = CanvasDetailSchema.parse(
      expectStatus(await a.call('GET', `/v1/canvases/${c.id}`), 200),
    );
    expect(canvas.instances[0]?.props).toEqual(valid);
  });

  it('TC-IN-005 bindings: unknown slot 422, own secret bound, null unbinds', async () => {
    const a = await actor(t, 'in5');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);
    const secret = await a.secret();
    const put = (slots: object) => a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots });
    const unknown = await put({ OTHER: secret });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json()).toMatchObject({ errors: [{ path: 'slots.OTHER' }] });
    expect(BindingsResponseSchema.parse(expectStatus(await put({ TOKEN: secret }), 200))).toEqual({
      slots: { TOKEN: secret },
    });
    const canvas = CanvasDetailSchema.parse(
      expectStatus(await a.call('GET', `/v1/canvases/${c.id}`), 200),
    );
    expect(canvas.instances[0]?.bindings).toEqual({ TOKEN: secret });
    expect(expectStatus(await put({ TOKEN: null }), 200)).toEqual({ slots: {} });
    expect(await countRows(t, 'instance_secret_bindings', 'instance_id = $1', [inst.id])).toBe(0);
  });

  it('TC-IN-007 deleting an instance removes its bindings and storage', async () => {
    const a = await actor(t, 'in7');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);
    const secret = await a.secret();
    expectStatus(
      await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expectStatus(await a.call('PUT', `/v1/instances/${inst.id}/storage/k`, { value: [1] }), 204);
    expectStatus(await a.call('DELETE', `/v1/instances/${inst.id}`), 204);
    expect(await countRows(t, 'instance_secret_bindings', 'instance_id = $1', [inst.id])).toBe(0);
    expect(await countRows(t, 'instance_storage', 'instance_id = $1', [inst.id])).toBe(0);
    expect(await countRows(t, 'secrets', 'id = $1', [secret])).toBe(1);
    expect(code(await a.call('DELETE', `/v1/instances/${inst.id}`))).toBe('NOT_FOUND');
  });

  it('TC-IN-008 an unbound required slot is absent from boundSlots and marked required', async () => {
    const a = await actor(t, 'in8');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);
    const runtime = InstanceRuntimeSchema.parse(
      expectStatus(await a.call('GET', `/v1/instances/${inst.id}/runtime`), 200),
    );
    expect(runtime.boundSlots).toEqual([]);
    expect(runtime.manifest.secrets['TOKEN']?.required).toBe(true);
  });
});
