// TEST-PLAN §3 (GL): the Gallery (FR-13) against real Postgres. Using a Gallery pane copies it as
// a locked version 1, optionally placed on a canvas with its settings and secrets, and nothing is
// left behind when that fails.
import { galleryIndex, galleryPane } from '@dotpane/gallery';
import {
  GalleryEntrySchema,
  InstanceRuntimeSchema,
  PaneDetailSchema,
  PaneSummarySchema,
  UseGalleryPaneResponseSchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, countRows, expectStatus } from '../testing/resources.ts';

let t: TestApi;
let small: TestApi;
beforeAll(async () => {
  [t, small] = await Promise.all([
    createTestApi(),
    createTestApi({ env: { LIMIT_PANES: '2', LIMIT_INSTANCES_PER_CANVAS: '1' } }),
  ]);
});
afterAll(async () => {
  await Promise.all([t.close(), small.close()]);
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
const use = (a: Actor, slug: string, body: Record<string, unknown>) =>
  a.call('POST', `/v1/gallery/${slug}/use`, { name: 'From the gallery', canvasId: null, ...body });
const panesOf = (api: TestApi, a: Actor) => countRows(api, 'panes', 'user_id = $1', [a.userId]);

describe('the Gallery (FR-13)', () => {
  it('TC-GL-003 lists every Gallery pane with what it needs, and never its code', async () => {
    const a = await actor(t, 'gl3');
    const res = await a.call('GET', '/v1/gallery');
    const list = z.array(GalleryEntrySchema).parse(expectStatus(res, 200));
    expect(list.length).toBeGreaterThanOrEqual(11);
    const table = list.find((e) => e.slug === 'sortable-table');
    expect(table).toMatchObject({
      name: 'Sortable table',
      tags: expect.arrayContaining(['github']) as unknown,
      refresh: 'Every minute',
      manifest: { network: ['api.github.com'], secrets: { GITHUB_TOKEN: { required: true } } },
    });
    // The four files are not in the answer, whole or in part (FR-13.5).
    for (const entry of list) {
      const files = galleryPane(entry.slug)?.files;
      expect(files, entry.slug).toBeDefined();
      for (const snippet of [files?.js.slice(0, 80), files?.css.slice(0, 40)])
        expect(res.body, entry.slug).not.toContain(snippet);
    }
    expect(res.body).not.toContain('dash.refresh(');

    const one = GalleryEntrySchema.parse(
      expectStatus(await a.call('GET', '/v1/gallery/clock'), 200),
    );
    expect(one.name).toBe('Clock');
    // Without a subscription a Max pane is listed but not available (FR-13.7).
    expect(list.find((e) => e.slug === 'clock-max')).toMatchObject({
      plan: 'max',
      extends: 'clock',
      available: false,
    });
    expect(one).toMatchObject({ plan: 'pro', available: true });
    expect(one.extendedBy).toContain('clock-max');
    expect(code(await use(a, 'clock-max', {}))).toBe('FORBIDDEN');
    expect(code(await a.call('GET', '/v1/gallery/no-such-pane'))).toBe('NOT_FOUND');
    expect((await t.request('GET', '/v1/gallery')).statusCode).toBe(401);
    expect((await t.request('POST', '/v1/gallery/clock/use', { body: {} })).statusCode).toBe(401);
  });

  it("TC-GL-022 the site's examples to adapt are not in the app's Gallery (LR-89)", async () => {
    const a = await actor(t, 'gl22');
    const examples = galleryIndex().filter((p) => p.example === true);
    expect(examples.map((p) => p.slug).sort()).toEqual([
      'deploy-log',
      'deploy-log-max',
      'live-requests-chart',
      'live-requests-chart-max',
    ]);
    const list = z
      .array(GalleryEntrySchema)
      .parse(expectStatus(await a.call('GET', '/v1/gallery'), 200));
    for (const p of examples) {
      expect(
        list.some((e) => e.slug === p.slug),
        p.slug,
      ).toBe(false);
      expect((await a.call('GET', `/v1/gallery/${p.slug}`)).statusCode, p.slug).toBe(404);
      expect((await use(a, p.slug, {})).statusCode, p.slug).toBe(404);
    }
    // None of the app's panes calls an example address.
    for (const e of list)
      expect(
        e.manifest.network.some((h) => h.endsWith('example.com')),
        e.slug,
      ).toBe(false);
  });

  it('TC-GL-004 using a pane without a canvas adds a locked copy to My panes', async () => {
    const a = await actor(t, 'gl4');
    const out = UseGalleryPaneResponseSchema.parse(
      expectStatus(await use(a, 'clock', { name: 'My clock' }), 201),
    );
    expect(out.instanceId).toBeNull();
    const list = z
      .array(PaneSummarySchema)
      .parse(expectStatus(await a.call('GET', '/v1/panes'), 200));
    expect(list).toEqual([
      expect.objectContaining({
        id: out.paneId,
        name: 'My clock',
        gallerySlug: 'clock',
        locked: true,
        latestVersionNumber: 1,
        usedOnCanvases: 0,
      }),
    ]);
    const detail = PaneDetailSchema.parse(
      expectStatus(await a.call('GET', `/v1/panes/${out.paneId}`), 200),
    );
    expect(detail).toMatchObject({ locked: true, gallerySlug: 'clock', draft: null });
    expect(detail.versions.map((v) => v.number)).toEqual([1]);
  });

  it('TC-GL-005 using a pane on a canvas places it with its settings and secret, and it runs', async () => {
    const a = await actor(t, 'gl5');
    const canvas = await a.canvas();
    const secret = await a.secret('GITHUB');
    const out = UseGalleryPaneResponseSchema.parse(
      expectStatus(
        await use(a, 'sortable-table', {
          canvasId: canvas.id,
          props: { repo: 'acme/web' },
          slots: { GITHUB_TOKEN: secret },
        }),
        201,
      ),
    );
    expect(out.instanceId).not.toBeNull();
    const runtime = InstanceRuntimeSchema.parse(
      expectStatus(await a.call('GET', `/v1/instances/${String(out.instanceId)}/runtime`), 200),
    );
    const files = galleryPane('sortable-table')?.files;
    expect(runtime).toMatchObject({
      versionNumber: 1,
      html: files?.html,
      css: files?.css,
      js: files?.js,
      props: { repo: 'acme/web', workflow: 'deploy.yml' },
      boundSlots: ['GITHUB_TOKEN'],
    });
    const detail = PaneDetailSchema.parse(
      expectStatus(await a.call('GET', `/v1/panes/${out.paneId}`), 200),
    );
    expect(detail.usages).toEqual([{ canvasId: canvas.id, canvasName: 'Canvas' }]);
  });

  it("TC-GL-006 a locked copy's code can't be read or changed through the editor's routes", async () => {
    const a = await actor(t, 'gl6');
    const secret = await a.secret();
    const { paneId } = UseGalleryPaneResponseSchema.parse(
      expectStatus(await use(a, 'stripe-balance', {}), 201),
    );
    const refused = [
      await a.call('PUT', `/v1/panes/${paneId}/draft`, {
        html: '',
        css: '',
        js: '',
        manifest: '{}',
      }),
      await a.call('POST', `/v1/panes/${paneId}/versions`),
      await a.call('GET', `/v1/panes/${paneId}/versions/1`),
      await a.call('PUT', `/v1/panes/${paneId}/preview-bindings`, {
        slots: { STRIPE_KEY: secret },
      }),
    ];
    for (const res of refused) {
      expect(res.statusCode, res.body).toBe(403);
      expect(code(res)).toBe('FORBIDDEN');
      expect(res.body).not.toContain('api.stripe.com/v1/balance');
    }
    // Still the user's pane: it can be renamed and deleted.
    expect(
      PaneDetailSchema.parse(
        expectStatus(await a.call('PATCH', `/v1/panes/${paneId}`, { name: 'Balance' }), 200),
      ).name,
    ).toBe('Balance');
    expectStatus(await a.call('DELETE', `/v1/panes/${paneId}`), 204);
  });

  it('TC-GL-007 bad settings, unknown slots and resources of another user change nothing', async () => {
    const a = await actor(t, 'gl7');
    const b = await actor(t, 'gl7b');
    const canvas = await a.canvas();
    const theirs = await b.canvas();
    const theirSecret = await b.secret();
    const cases: [Record<string, unknown>, number, string][] = [
      [{ canvasId: canvas.id, props: { repo: 42 } }, 422, 'VALIDATION_FAILED'],
      [{ canvasId: canvas.id, props: { nope: 'x' } }, 422, 'VALIDATION_FAILED'],
      [{ canvasId: canvas.id, slots: { OTHER: theirSecret } }, 422, 'VALIDATION_FAILED'],
      [{ props: { repo: 'acme/web' } }, 422, 'VALIDATION_FAILED'],
      [{ canvasId: theirs.id }, 404, 'NOT_FOUND'],
      [{ canvasId: canvas.id, slots: { GITHUB_TOKEN: theirSecret } }, 404, 'NOT_FOUND'],
      [{ name: '' }, 400, 'VALIDATION_FAILED'],
    ];
    for (const [body, status, problem] of cases) {
      const res = await use(a, 'sortable-table', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(status);
      expect(code(res)).toBe(problem);
    }
    expect(await panesOf(t, a)).toBe(0);
    expect(await countRows(t, 'instances', 'canvas_id = $1', [theirs.id])).toBe(0);
  });

  it('TC-GL-008 limits apply, and a copy that cannot be placed is not kept', async () => {
    // LIMIT_PANES=2, LIMIT_INSTANCES_PER_CANVAS=1.
    const a = await actor(small, 'gl8');
    const canvas = await a.canvas();
    expectStatus(await use(a, 'clock', { canvasId: canvas.id }), 201);
    // The canvas is full: the copy is made, can't be placed, and is removed again.
    const full = await use(a, 'pixel-pad', { canvasId: canvas.id });
    expect(full.statusCode).toBe(409);
    expect(code(full)).toBe('LIMIT_REACHED');
    expect(await panesOf(small, a)).toBe(1);
    expect(
      await countRows(
        small,
        'pane_versions',
        'pane_id in (select id from panes where user_id = $1)',
        [a.userId],
      ),
    ).toBe(1);
    // The pane limit is checked before anything is written.
    expectStatus(await use(a, 'pixel-pad', {}), 201);
    const over = await use(a, 'pocket-synth', {});
    expect(over.statusCode).toBe(409);
    expect(code(over)).toBe('LIMIT_REACHED');
    expect(await panesOf(small, a)).toBe(2);
  });
});
