// TC-IN-006 (FR-04.7, OQ-30, SEC-03): the runtime payload a frame receives. TC-IN-009 and
// TC-PN-016 (SEC-32): what that frame may load pictures from.
import {
  InstanceFrameRuntimeSchema,
  InstanceRuntimeSchema,
  PaneDetailSchema,
  PaneFrameDetailSchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, expectStatus, manifestText } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

describe('instance runtime payload', () => {
  it('TC-IN-006 serves the latest version, props reconciled with its manifest, slot names only', async () => {
    const a = await actor(t, 'in6');
    const c = await a.canvas();
    const pane = await a.pane({
      manifest: manifestText({
        props: {
          title: { type: 'string', label: 'Title', default: 'Hello' },
          limit: { type: 'number', label: 'Limit', default: 5, max: 10 },
        },
      }),
    });
    const inst = await a.instance(c.id, pane.id);
    const secret = await a.secret();
    expectStatus(
      await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expectStatus(
      await a.call('PATCH', `/v1/instances/${inst.id}`, { props: { title: 'Mine', limit: 9 } }),
      200,
    );

    // v2 renames `title` to `heading` and lowers `limit`'s max below the stored value.
    await a.saveVersion(
      pane.id,
      manifestText({
        props: {
          heading: { type: 'string', label: 'Heading', default: 'H' },
          limit: { type: 'number', label: 'Limit', default: 5, max: 8 },
        },
      }),
      { html: '<p>v2</p>' },
    );
    const res = await a.call('GET', `/v1/instances/${inst.id}/runtime`);
    const runtime = InstanceRuntimeSchema.parse(expectStatus(res, 200));
    expect(runtime).toMatchObject({
      versionNumber: 2,
      html: '<p>v2</p>',
      props: { heading: 'H', limit: 5 },
      boundSlots: ['TOKEN'],
    });
    expect(Object.keys(runtime.manifest.props).sort()).toEqual(['heading', 'limit']);
    // SEC-03: no secret value, ciphertext or hint anywhere in the payload.
    expect(res.body).not.toContain(TEST_SECRET);
    expect(res.body).not.toContain(secret);
    expect(res.body).not.toMatch(/ciphertext|auth_?tag|dp_t…/i);
    // The stored row is untouched until the user edits props (OQ-30).
    const stored = await t.database.pool.query('select props from instances where id = $1', [
      inst.id,
    ]);
    expect(stored.rows[0]).toEqual({ props: { title: 'Mine', limit: 9 } });
  });

  it('serves a pinned version when one is set (data model support, FR-04.7)', async () => {
    const a = await actor(t, 'pin');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);
    await a.saveVersion(pane.id, manifestText(), { html: '<p>v2</p>' });
    await t.database.pool.query('update instances set pinned_version_number = 1 where id = $1', [
      inst.id,
    ]);
    const runtime = InstanceRuntimeSchema.parse(
      expectStatus(await a.call('GET', `/v1/instances/${inst.id}/runtime`), 200),
    );
    expect(runtime.versionNumber).toBe(1);
    expect(runtime.html).toBe('<p>fixture</p>');
    expect(runtime.boundSlots).toEqual([]);
  });

  it('bindings for slots a newer version dropped stay stored but are not reported (OQ-30)', async () => {
    const a = await actor(t, 'inert');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);
    const secret = await a.secret();
    expectStatus(
      await a.call('PUT', `/v1/instances/${inst.id}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    await a.saveVersion(pane.id, manifestText({ secrets: {} }));
    const runtime = InstanceRuntimeSchema.parse(
      expectStatus(await a.call('GET', `/v1/instances/${inst.id}/runtime`), 200),
    );
    expect(runtime.boundSlots).toEqual([]);
    const rows = await t.database.pool.query(
      'select slot from instance_secret_bindings where instance_id = $1',
      [inst.id],
    );
    expect(rows.rows).toEqual([{ slot: 'TOKEN' }]);
  });
});

describe('what a pane’s frame may load pictures from (SEC-32)', () => {
  const frameRuntime = async (a: Actor, instanceId: string) =>
    InstanceFrameRuntimeSchema.parse(
      expectStatus(await a.call('GET', `/v1/instances/${instanceId}/runtime?frame=1`), 200),
    );

  it('TC-IN-009 the runtime says it only when asked: any https address for the user’s own pane', async () => {
    const a = await actor(t, 'pic-own');
    const c = await a.canvas();
    const pane = await a.pane();
    const inst = await a.instance(c.id, pane.id);

    // The web app from before this rule asks without `frame` and gets the shape it knows.
    const plain = expectStatus(await a.call('GET', `/v1/instances/${inst.id}/runtime`), 200);
    expect(Object.keys(plain)).not.toContain('pictures');
    InstanceRuntimeSchema.parse(plain);

    expect((await frameRuntime(a, inst.id)).pictures).toBe('any');
    const detail = PaneFrameDetailSchema.parse(
      expectStatus(await a.call('GET', `/v1/panes/${pane.id}?frame=1`), 200),
    );
    expect(detail.pictures).toBe('any');
    PaneDetailSchema.parse(expectStatus(await a.call('GET', `/v1/panes/${pane.id}`), 200));

    // Nothing else is accepted in the query.
    for (const query of ['frame=2', 'frame=', 'frame=1&frame=1', 'pictures=any', 'x=1']) {
      for (const url of [`/v1/instances/${inst.id}/runtime`, `/v1/panes/${pane.id}`]) {
        const res = await a.call('GET', `${url}?${query}`);
        expect(res.statusCode, `${url}?${query}`).toBe(400);
      }
    }
  });

  it('TC-PN-016 a pane that came from a file loads pictures only from its declared hosts, whatever the file says', async () => {
    const a = await actor(t, 'pic-file', { plan: 'max' });
    const manifest = manifestText();
    const file = (panes: Record<string, unknown>[]) => ({
      format: 'dotpane.panes',
      version: 1,
      exportedAt: new Date(0).toISOString(),
      panes,
    });
    const pane = (over: Record<string, unknown> = {}) => ({
      name: 'From a file',
      gallerySlug: null,
      html: '<img id="p">',
      css: '',
      js: "dash.log('ok')",
      manifest,
      ...over,
    });
    // One plain pane, and one that names a Gallery pane: a file can say anything about itself.
    const imported = expectStatus<{ panes: { id: string; versioned: boolean }[] }>(
      await a.call('POST', '/v1/panes/import', file([pane(), pane({ gallerySlug: 'weather' })])),
      201,
    );
    expect(imported.panes.map((p) => p.versioned)).toEqual([true, true]);
    const c = await a.canvas();
    for (const p of imported.panes) {
      const inst = await a.instance(c.id, p.id);
      expect((await frameRuntime(a, inst.id)).pictures, p.id).toBe('declared');
      const detail = PaneFrameDetailSchema.parse(
        expectStatus(await a.call('GET', `/v1/panes/${p.id}?frame=1`), 200),
      );
      expect(detail.pictures, p.id).toBe('declared');
    }
    // It stays so after the user edits it and saves a version: the file's origin is not undone.
    const first = imported.panes[0]?.id ?? '';
    await a.saveVersion(first, manifest);
    const again = await a.instance(c.id, first);
    expect((await frameRuntime(a, again.id)).pictures).toBe('declared');
    // And through a file again: an export of it, imported, is still a file's pane.
    const exported = expectStatus<{ panes: Record<string, unknown>[] }>(
      await a.call('POST', '/v1/panes/export', { paneIds: [first] }),
      200,
    );
    const second = expectStatus<{ panes: { id: string }[] }>(
      await a.call('POST', '/v1/panes/import', exported),
      201,
    );
    const inst = await a.instance(c.id, second.panes[0]?.id ?? '');
    expect((await frameRuntime(a, inst.id)).pictures).toBe('declared');

    // A pane the user made themselves, on the same account, is not affected.
    const own = await a.pane({ manifest });
    const ownInst = await a.instance(c.id, own.id);
    expect((await frameRuntime(a, ownInst.id)).pictures).toBe('any');
  });
});
