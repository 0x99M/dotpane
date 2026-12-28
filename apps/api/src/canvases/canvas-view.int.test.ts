// TEST-PLAN §3.30 (EXT): extended views (FR-23) against real Postgres and Redis: the manifest's
// extended size as a canvas serves it, and a canvas's view settings for its owner.
import { CanvasViewSchema, InstanceRuntimeSchema } from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, expectStatus, manifestText } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

const view = async (a: Actor, canvasId: string) =>
  CanvasViewSchema.parse(expectStatus(await a.call('GET', `/v1/canvases/${canvasId}/view`), 200));
const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
/** A pane that calls nothing, with an extended size of 6 × 4. */
const extendedManifest = () =>
  manifestText({ size: { default: [2, 2], extended: [6, 4] }, secrets: {}, network: [] });

describe('extended views (FR-23)', () => {
  it('TC-EXT-004 a pane whose manifest names an extended size runs with it on a canvas (FR-23.1)', async () => {
    const a = await actor(t, 'ext4');
    const pane = await a.pane({ manifest: extendedManifest() });
    const canvas = await a.canvas();
    const placed = await a.instance(canvas.id, pane.id);
    const runtime = InstanceRuntimeSchema.parse(
      expectStatus(await a.call('GET', `/v1/instances/${placed.id}/runtime`), 200),
    );
    expect(runtime.manifest.size).toEqual({ default: [2, 2], extended: [6, 4] });
    // The extended size is a way of looking at the pane: it is placed at its own size.
    expect([placed.w, placed.h]).toEqual([2, 2]);
  });

  it('TC-EXT-005 a canvas opens extended views on hover until its owner says otherwise; a pane’s own switch is kept with it (FR-23.2, FR-23.3)', async () => {
    const a = await actor(t, 'ext5');
    const pane = await a.pane({ manifest: extendedManifest() });
    const canvas = await a.canvas();
    const [one, two] = [await a.instance(canvas.id, pane.id), await a.instance(canvas.id, pane.id)];
    expect(await view(a, canvas.id)).toEqual({ extended: { opens: 'hover', off: [] } });

    const put = (body: unknown) => a.call('PUT', `/v1/canvases/${canvas.id}/view`, body);
    expect(CanvasViewSchema.parse(expectStatus(await put({ opens: 'button' }), 200))).toEqual({
      extended: { opens: 'button', off: [] },
    });
    expectStatus(await put({ panes: { [one.id]: false, [two.id]: false } }), 200);
    expect((await view(a, canvas.id)).extended.off.sort()).toEqual([one.id, two.id].sort());
    // On again for one of them; the canvas's way of opening is not touched by it.
    expectStatus(await put({ panes: { [one.id]: true } }), 200);
    expect(await view(a, canvas.id)).toEqual({ extended: { opens: 'button', off: [two.id] } });
    expectStatus(await put({ opens: 'off' }), 200);
    expect((await view(a, canvas.id)).extended.opens).toBe('off');

    // Nothing to set, a way that doesn't exist, an unknown field: refused, nothing changed.
    for (const bad of [{}, { opens: 'click' }, { opens: 'hover', pinned: true }, { panes: [] }])
      expect(code(await put(bad)), JSON.stringify(bad)).toBe('VALIDATION_FAILED');
    expect(await view(a, canvas.id)).toEqual({ extended: { opens: 'off', off: [two.id] } });

    // A removed pane leaves the list with it.
    expectStatus(await a.call('DELETE', `/v1/instances/${two.id}`), 204);
    expect((await view(a, canvas.id)).extended.off).toEqual([]);
  });

  it('TC-EXT-006 the settings are the owner’s: another user reads and sets nothing, and a pane of another canvas is left alone (SEC-11)', async () => {
    const a = await actor(t, 'ext6a');
    const b = await actor(t, 'ext6b');
    const pane = await a.pane({ manifest: extendedManifest() });
    const [mine, other] = [await a.canvas(), await a.canvas({ name: 'Other' })];
    const elsewhere = await a.instance(other.id, pane.id);

    expect(code(await b.call('GET', `/v1/canvases/${mine.id}/view`))).toBe('NOT_FOUND');
    expect(code(await b.call('PUT', `/v1/canvases/${mine.id}/view`, { opens: 'off' }))).toBe(
      'NOT_FOUND',
    );
    expect(await view(a, mine.id)).toEqual({ extended: { opens: 'hover', off: [] } });

    // Naming a pane that stands on another canvas changes neither canvas.
    expectStatus(
      await a.call('PUT', `/v1/canvases/${mine.id}/view`, { panes: { [elsewhere.id]: false } }),
      200,
    );
    expect((await view(a, mine.id)).extended.off).toEqual([]);
    expect((await view(a, other.id)).extended.off).toEqual([]);
  });
});
