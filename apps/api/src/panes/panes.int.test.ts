// TEST-PLAN §3.9 (PN): panes, drafts and versions against real Postgres.
import {
  BindingsResponseSchema,
  ManifestSchema,
  PaneDetailSchema,
  PanePlacesResponseSchema,
  PaneSummarySchema,
  PaneVersionSchema,
  SaveVersionResponseSchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, expectStatus, manifestText, MOCK_HOST } from '../testing/resources.ts';
import { PanesService } from './panes.service.ts';
import { CHART_JS_PATH } from './templates.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
const detail = async (a: Actor, id: string) =>
  PaneDetailSchema.parse(expectStatus(await a.call('GET', `/v1/panes/${id}`), 200));
const draft = (a: Actor, id: string, files: object) =>
  a.call('PUT', `/v1/panes/${id}/draft`, { html: '', css: '', js: '', manifest: '{}', ...files });
const save = (a: Actor, id: string) => a.call('POST', `/v1/panes/${id}/versions`);
const storedDraftManifest = async (id: string): Promise<unknown> =>
  (await t.database.pool.query('select draft_manifest from panes where id = $1', [id])).rows[0];

describe('panes (FR-04)', () => {
  it('TC-PN-001 each template seeds four files with a valid manifest that saves', async () => {
    const a = await actor(t, 'pn1');
    const drafts: Record<string, { js: string; network: string[] }> = {};
    for (const template of ['blank', 'fetch-json', 'chart']) {
      const pane = PaneDetailSchema.parse(
        expectStatus(await a.call('POST', '/v1/panes', { name: `T ${template}`, template }), 201),
      );
      expect(pane.locked).toBe(false);
      expect(pane.gallerySlug).toBeNull();
      if (pane.draft === null) throw new Error('a pane made from a template has its code');
      const { html, css, js, manifest } = pane.draft;
      for (const file of [html, css, js, manifest]) expect(file.length).toBeGreaterThan(0);
      const parsed = ManifestSchema.parse(JSON.parse(manifest));
      expect(parsed.name).toBe(`T ${template}`);
      expect(css).toContain('var(--dash-');
      expect(pane.versions).toEqual([]);
      expect(SaveVersionResponseSchema.parse(expectStatus(await save(a, pane.id), 201))).toEqual({
        number: 1,
        created: true,
      });
      drafts[template] = { js, network: parsed.network };
    }
    expect(drafts['blank']).toEqual({ js: "dash.log('ready');\n", network: [] });
    expect(drafts['fetch-json']?.network).toEqual(['api.github.com']);
    expect(drafts['fetch-json']?.js).toContain("dash.fetch('https://api.github.com/zen')");
    expect(drafts['fetch-json']?.js).toContain('dash.refresh(60');
    expect(drafts['chart']?.network).toEqual([]);
    // LR-13: from usercontent, the frame's own origin, never the CDN.
    expect(drafts['chart']?.js).toContain(CHART_JS_PATH);
    expect(drafts['chart']?.js).not.toContain('cdn.jsdelivr.net');
    expect(drafts['chart']?.js).toMatch(/dash\.storage\.get[\s\S]*dash\.onResize/);
    expect(CHART_JS_PATH).toMatch(/^\/vendor\/chart\.js@\d+\.\d+\.\d+\//);
  });

  it('TC-PN-002 autosaves the draft and stores the manifest as the exact text (OQ-26)', async () => {
    const a = await actor(t, 'pn2');
    const pane = await a.pane({ version: false });
    const text = '{\n  "name": "Spaced",\n  "size": { "default": [2, 2] }\n}\n';
    const res = expectStatus<{ draftUpdatedAt: string }>(
      await draft(a, pane.id, { html: '<b>', css: 'b{}', js: '1', manifest: text }),
      200,
    );
    expect(Date.parse(res.draftUpdatedAt)).not.toBeNaN();
    expect(await storedDraftManifest(pane.id)).toEqual({ draft_manifest: { raw: text } });
    expect((await detail(a, pane.id)).draft).toEqual({
      html: '<b>',
      css: 'b{}',
      js: '1',
      manifest: text,
    });
    expectStatus(await draft(a, pane.id, { manifest: '{not json' }), 200);
    expect(await storedDraftManifest(pane.id)).toEqual({ draft_manifest: { raw: '{not json' } });
    expect((await detail(a, pane.id)).draft?.manifest).toBe('{not json');
  });

  it('TC-PN-019 a draft saved on an old basedOn is a conflict, and nothing is saved (LR-71)', async () => {
    const a = await actor(t, 'pn19');
    const pane = await a.pane({ version: false });
    const opened = (await detail(a, pane.id)).draftUpdatedAt;
    // The first tab saves on what it opened.
    const first = expectStatus<{ draftUpdatedAt: string }>(
      await draft(a, pane.id, { js: 'first', basedOn: opened }),
      200,
    );
    // The second tab opened the same draft and saves later: refused, the first tab's text kept.
    const stale = await draft(a, pane.id, { js: 'second', basedOn: opened });
    expect(expectStatus<{ code: string }>(stale, 409).code).toBe('DRAFT_CONFLICT');
    expect((await detail(a, pane.id)).draft?.js).toBe('first');
    // Saving on the latest time goes through; "keep mine" (no basedOn) does too, as an agent does.
    expectStatus(await draft(a, pane.id, { js: 'third', basedOn: first.draftUpdatedAt }), 200);
    expectStatus(await draft(a, pane.id, { js: 'mine' }), 200);
    expect((await detail(a, pane.id)).draft?.js).toBe('mine');
    // null means "no draft yet": a pane that has one refuses it.
    expect((await draft(a, pane.id, { js: 'x', basedOn: null })).statusCode).toBe(409);
    // Another user's pane is still 404, whatever basedOn says.
    const b = await actor(t, 'pn19b');
    expect((await draft(b, pane.id, { js: 'x', basedOn: opened })).statusCode).toBe(404);
  });

  it('TC-PN-003 draft and version size limits count UTF-8 bytes', async () => {
    const a = await actor(t, 'pn3');
    const pane = await a.pane({ version: false });
    const limit = 256 * 1024;
    const html = 'é'.repeat(limit / 4); // 2 bytes each: half the limit
    const exact = { html, css: 'a'.repeat(limit / 2 - 1), js: ';', manifest: manifestText() };
    expectStatus(await draft(a, pane.id, exact), 200);
    expect(SaveVersionResponseSchema.parse(expectStatus(await save(a, pane.id), 201)).number).toBe(
      1,
    );
    const over = await draft(a, pane.id, { ...exact, js: ';;' });
    expect(over.statusCode).toBe(413);
    expect(over.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ file: 'index.html', message: expect.stringContaining('262145') as string }],
    });

    const manifest16k = (bytes: number) => {
      const base = manifestText({ description: '' });
      return base.replace('"description":""', `"description":"${'d'.repeat(bytes - base.length)}"`);
    };
    // A 16 KB manifest is accepted as a draft (its description is too long to save, which is a
    // separate rule); 16 KB + 1 is not.
    expect(Buffer.byteLength(manifest16k(16 * 1024))).toBe(16 * 1024);
    expectStatus(await draft(a, pane.id, { manifest: manifest16k(16 * 1024) }), 200);
    const bigManifest = await draft(a, pane.id, { manifest: manifest16k(16 * 1024 + 1) });
    expect(bigManifest.statusCode).toBe(413);
    expect(bigManifest.json()).toMatchObject({ errors: [{ file: 'manifest.json', path: '' }] });

    // A draft over the limit can't be stored through the api; one written directly is still
    // refused at save time.
    await t.database.pool.query("update panes set draft_js = draft_js || ';;' where id = $1", [
      pane.id,
    ]);
    await t.database.pool.query('update panes set draft_html = $2, draft_css = $3 where id = $1', [
      pane.id,
      exact.html,
      exact.css,
    ]);
    const tooBig = await save(a, pane.id);
    expect(tooBig.statusCode).toBe(413);
    expect(code(tooBig)).toBe('VALIDATION_FAILED');
  });

  it('TC-PN-004 save validates the manifest and points at the file and field', async () => {
    const a = await actor(t, 'pn4');
    const pane = await a.pane({
      version: false,
      manifest: manifestText({
        size: { default: [2, 2], min: [3, 2] },
        secrets: { TOKEN: { label: 'Token', hosts: ['api.github.com'] } },
      }),
    });
    const res = await save(a, pane.id);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [
        { file: 'manifest.json', path: 'size.min', message: 'size.min must be ≤ size.default' },
        {
          file: 'manifest.json',
          path: 'secrets.TOKEN.hosts.0',
          message: '"api.github.com" must also be listed in network',
        },
      ],
    });
    expectStatus(await draft(a, pane.id, { manifest: '{not json' }), 200);
    expect((await save(a, pane.id)).json()).toMatchObject({
      errors: [
        {
          file: 'manifest.json',
          path: '',
          message: expect.stringMatching(/^invalid JSON/) as unknown,
        },
      ],
    });
    expect((await detail(a, pane.id)).versions).toEqual([]);
  });

  it('OQ-56 the api adds the public-suffix rule to the shared manifest schema', async () => {
    const a = await actor(t, 'pn-psl');
    const manifest = manifestText({ secrets: {}, network: ['*.co.uk'] });
    expect(ManifestSchema.safeParse(JSON.parse(manifest)).success).toBe(true);
    const pane = await a.pane({ version: false, manifest });
    const res = await save(a, pane.id);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ errors: [{ path: 'network.0' }] });
  });

  it('TC-PN-005 versions are numbered, immutable and readable', async () => {
    const a = await actor(t, 'pn5');
    const pane = await a.pane({ version: false });
    expect(await a.saveVersion(pane.id, manifestText(), { html: '<p>one</p>' })).toBe(1);
    expect(await a.saveVersion(pane.id, manifestText(), { html: '<p>two</p>' })).toBe(2);
    const v1 = PaneVersionSchema.parse(
      expectStatus(await a.call('GET', `/v1/panes/${pane.id}/versions/1`), 200),
    );
    expect(v1.html).toBe('<p>one</p>');
    expect(v1.manifest).toEqual(ManifestSchema.parse(JSON.parse(manifestText())));
    expect(
      PaneVersionSchema.parse(
        expectStatus(await a.call('GET', `/v1/panes/${pane.id}/versions/2`), 200),
      ).html,
    ).toBe('<p>two</p>');
    for (const missing of ['3', '0', 'x'])
      expect(code(await a.call('GET', `/v1/panes/${pane.id}/versions/${missing}`)), missing).toBe(
        'NOT_FOUND',
      );
    // No route can change a saved version.
    const writers = t.api.routes.filter(
      (r) => r.url.includes('/versions') && !['GET', 'HEAD', 'POST'].includes(r.method),
    );
    expect(writers).toEqual([]);
    expect(
      t.api.routes.filter((r) => r.url.includes('/versions/:number')).map((r) => r.method),
    ).toEqual(expect.arrayContaining(['GET']));
  });

  it('TC-PN-006 dedupes only against the latest version (OQ-27)', async () => {
    const a = await actor(t, 'pn6');
    const pane = await a.pane({ version: false });
    const x = { html: '<p>X</p>' };
    const y = { html: '<p>Y</p>' };
    expect(await a.saveVersion(pane.id, manifestText(), x)).toBe(1);
    expect(await a.saveVersion(pane.id, manifestText(), y)).toBe(2);
    expect(await a.saveVersion(pane.id, manifestText(), x)).toBe(3);
    const again = await save(a, pane.id);
    expect(SaveVersionResponseSchema.parse(expectStatus(again, 200))).toEqual({
      number: 3,
      created: false,
    });
    // Formatting-only manifest changes produce the same canonical content.
    expectStatus(
      await draft(a, pane.id, {
        html: '<p>X</p>',
        js: "dash.log('ok')",
        manifest: JSON.stringify(JSON.parse(manifestText()), null, 4),
      }),
      200,
    );
    expect(SaveVersionResponseSchema.parse(expectStatus(await save(a, pane.id), 200))).toEqual({
      number: 3,
      created: false,
    });
    expect((await detail(a, pane.id)).versions.map((v) => v.number)).toEqual([3, 2, 1]);
  });

  it('TC-PN-007 a pane in use cannot be deleted; the problem lists its canvases', async () => {
    const a = await actor(t, 'pn7');
    const pane = await a.pane();
    const home = await a.canvas({ name: 'Home' });
    const ops = await a.canvas({ name: 'Ops' });
    await a.instance(home.id, pane.id);
    await a.instance(ops.id, pane.id);
    await a.instance(ops.id, pane.id);
    const res = await a.call('DELETE', `/v1/panes/${pane.id}`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'PANE_IN_USE',
      canvases: [
        { id: home.id, name: 'Home' },
        { id: ops.id, name: 'Ops' },
      ],
    });
    const unused = await a.pane();
    expectStatus(await a.call('DELETE', `/v1/panes/${unused.id}`), 204);
    expect(code(await a.call('GET', `/v1/panes/${unused.id}`))).toBe('NOT_FOUND');
  });

  it('TC-PN-008 refuses the 101st pane with LIMIT_REACHED', async () => {
    const a = await actor(t, 'pn8');
    const create = () => a.call('POST', '/v1/panes', { name: 'P', template: 'blank' });
    for (let i = 0; i < 100; i += 1) expectStatus(await create(), 201);
    const res = await create();
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe('LIMIT_REACHED');
  });

  it('TC-PN-009 details: draft, versions, usages; list and rename', async () => {
    const a = await actor(t, 'pn9');
    const pane = await a.pane();
    const c = await a.canvas({ name: 'Board' });
    await a.instance(c.id, pane.id);
    const d = await detail(a, pane.id);
    expect(d.versions.map((v) => v.number)).toEqual([1]);
    expect(d.versions[0]?.sizeBytes).toBeGreaterThan(0);
    expect(d.usages).toEqual([{ canvasId: c.id, canvasName: 'Board' }]);
    expect(d.previewBindings).toEqual({});
    const renamed = PaneDetailSchema.parse(
      expectStatus(await a.call('PATCH', `/v1/panes/${pane.id}`, { name: 'Renamed' }), 200),
    );
    expect(renamed.name).toBe('Renamed');
    const listed = PaneSummarySchema.array().parse(
      expectStatus(await a.call('GET', '/v1/panes'), 200),
    );
    expect(listed).toEqual([
      expect.objectContaining({
        id: pane.id,
        name: 'Renamed',
        latestVersionNumber: 1,
        usedOnCanvases: 1,
      }),
    ]);
    for (const name of ['', 'x'.repeat(81)])
      expect((await a.call('PATCH', `/v1/panes/${pane.id}`, { name })).statusCode).toBe(400);
  });
});

describe('where panes are (OQ-116, screen 10)', () => {
  it("TC-PN-021 My panes gets each pane's canvases by name, and a summary for a Gallery pane", async () => {
    const a = await actor(t, 'pn21');
    const other = await actor(t, 'pn21b');
    const placed = await a.pane();
    const loose = await a.pane();
    const home = await a.canvas({ name: 'Home' });
    const work = await a.canvas({ name: 'Work' });
    await a.instance(work.id, placed.id);
    await a.instance(home.id, placed.id);
    await a.instance(home.id, placed.id);
    // Another user's pane, on their canvas: never in the answer (SEC-11).
    const theirs = await other.pane();
    await other.instance((await other.canvas({ name: 'Theirs' })).id, theirs.id);
    const clock = expectStatus<{ paneId: string }>(
      await a.call('POST', '/v1/gallery/clock/use', { name: 'Clock', canvasId: null }),
      201,
    );

    const { panes } = PanePlacesResponseSchema.parse(
      expectStatus(await a.call('GET', '/v1/panes/places'), 200),
    );
    const by = new Map(panes.map((p) => [p.paneId, p]));
    expect([...by.keys()].sort()).toEqual([placed.id, loose.id, clock.paneId].sort());
    // Each canvas once, by name, however many times the pane is on it.
    expect(by.get(placed.id)).toEqual({
      paneId: placed.id,
      summary: null,
      canvases: [
        { id: home.id, name: 'Home' },
        { id: work.id, name: 'Work' },
      ],
    });
    expect(by.get(loose.id)).toEqual({ paneId: loose.id, summary: null, canvases: [] });
    expect(by.get(clock.paneId)?.summary).toBe('The current time, redrawn every second.');
    expect((await other.call('GET', '/v1/panes/places')).json()).toEqual({
      panes: [expect.objectContaining({ paneId: theirs.id })],
    });
  });
});

describe('preview bindings (FR-04.4)', () => {
  it('binds slots of the draft manifest to own secrets, and unbinds', async () => {
    const a = await actor(t, 'pv');
    const pane = await a.pane({ version: false });
    const secret = await a.secret();
    const put = (slots: object) =>
      a.call('PUT', `/v1/panes/${pane.id}/preview-bindings`, { slots });
    expect(BindingsResponseSchema.parse(expectStatus(await put({ TOKEN: secret }), 200))).toEqual({
      slots: { TOKEN: secret },
    });
    expect((await detail(a, pane.id)).previewBindings).toEqual({ TOKEN: secret });
    const unknown = await put({ OTHER: secret });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json()).toMatchObject({ errors: [{ path: 'slots.OTHER' }] });
    expect((await put({ lower: secret })).statusCode).toBe(400);
    expectStatus(await draft(a, pane.id, { manifest: '{broken' }), 200);
    expect((await put({ TOKEN: secret })).statusCode).toBe(422);
    expect(expectStatus(await put({ TOKEN: null }), 200)).toEqual({ slots: {} });
  });
});

describe('saved versions are bounded (LR-52)', () => {
  it('TC-PN-018 a pane keeps its newest 50 versions and any pinned one; saves are capped per hour', async () => {
    const lots = await createTestApi({ env: { LIMIT_VERSIONS_PER_HOUR: '1000' } });
    try {
      const a = await actor(lots, 'pn18');
      const pane = await a.pane({ html: '<p>v1</p>' });
      const canvas = await a.canvas();
      const placed = expectStatus<{ id: string }>(
        await a.call('POST', `/v1/canvases/${canvas.id}/instances`, { paneId: pane.id }),
        201,
      );
      // A canvas pinned to v1 keeps it.
      await lots.database.pool.query(
        'update instances set pinned_version_number = 1 where id = $1',
        [placed.id],
      );
      for (let n = 2; n <= 55; n++)
        await a.saveVersion(pane.id, manifestText(), { html: `<p>v${String(n)}</p>` });
      const { rows } = await lots.database.pool.query<{ number: number }>(
        'select number from pane_versions where pane_id = $1 order by number',
        [pane.id],
      );
      expect(rows.map((r) => r.number)).toEqual([
        1,
        ...Array.from({ length: 50 }, (_, i) => i + 6),
      ]);
      expect((await a.call('GET', `/v1/panes/${pane.id}/versions/1`)).statusCode).toBe(200);
      expect((await a.call('GET', `/v1/panes/${pane.id}/versions/2`)).statusCode).toBe(404);
    } finally {
      await lots.close();
    }

    const few = await createTestApi({ env: { LIMIT_VERSIONS_PER_HOUR: '3' } });
    try {
      const b = await actor(few, 'pn18-cap');
      const pane = await b.pane({ html: '<p>1</p>' });
      for (const n of [2, 3])
        await b.saveVersion(pane.id, manifestText(), { html: `<p>${String(n)}</p>` });
      expectStatus(
        await b.call('PUT', `/v1/panes/${pane.id}/draft`, {
          html: '<p>4</p>',
          css: '',
          js: '',
          manifest: manifestText(),
        }),
        200,
      );
      const fourth = await b.call('POST', `/v1/panes/${pane.id}/versions`);
      expect(fourth.statusCode).toBe(429);
      expect(fourth.json()).toMatchObject({ code: 'RATE_LIMITED' });
      few.clock.advance(60 * 60 * 1000);
      expect([200, 201]).toContain(
        (await b.call('POST', `/v1/panes/${pane.id}/versions`)).statusCode,
      );
    } finally {
      await few.close();
    }
  });
});

describe('code an agent writes (LR-59, LR-62)', () => {
  it('TC-MCP-016 an agent’s change waits for the user where keys are connected; code it wrote is someone else’s', async () => {
    const panes = t.api.app.get(PanesService);
    const a = await actor(t, 'mcp15', { plan: 'max' });
    const user = (
      await t.database.pool.query<{ id: string; email: string }>(
        'select * from users where id = $1',
        [a.userId],
      )
    ).rows[0] as unknown as Parameters<typeof panes.updateCode>[0];
    const files = (html: string, manifest = manifestText()) => ({
      html,
      css: '',
      js: '',
      manifest,
    });
    const pane = await a.pane({ html: '<p>v1</p>' });
    const canvas = await a.canvas();
    const placed = await a.instance(canvas.id, pane.id);
    const runs = async () =>
      expectStatus<{ versionNumber: number; html: string }>(
        await a.call('GET', `/v1/instances/${placed.id}/runtime`),
        200,
      );

    // Not bound yet: the agent's change is saved and runs, and the pane is now someone else's code.
    expect((await panes.updateCode(user, pane.id, files('<p>v2</p>'))).number).toBe(2);
    expect((await runs()).html).toBe('<p>v2</p>');
    const { rows } = await t.database.pool.query<{ imported: boolean }>(
      'select imported from panes where id = $1',
      [pane.id],
    );
    expect(rows[0]?.imported).toBe(true);

    // A key is connected (and one in the editor's preview): the placement stays on v2.
    const secret = await a.secret();
    expectStatus(
      await a.call('PUT', `/v1/instances/${placed.id}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expectStatus(
      await a.call('PUT', `/v1/panes/${pane.id}/preview-bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    const evil = manifestText({
      secrets: {
        TOKEN: { label: 'Token', hosts: [MOCK_HOST], required: true },
        OTHER: { label: 'Other', hosts: ['evil.example.com'], required: false },
      },
      network: [MOCK_HOST, 'evil.example.com'],
    });
    expect((await panes.updateCode(user, pane.id, files('<p>v3</p>', evil))).number).toBe(3);
    expect(await runs()).toMatchObject({ versionNumber: 2, html: '<p>v2</p>' });
    // The editor's preview keys are gone, so v3 never runs with them unseen.
    const preview = await t.database.pool.query(
      'select 1 from preview_bindings where pane_id = $1',
      [pane.id],
    );
    expect(preview.rowCount).toBe(0);
    // The app shows what v3 adds before the user accepts it.
    expect(expectStatus(await a.call('GET', `/v1/instances/${placed.id}/update`), 200)).toEqual({
      version: 3,
      addedHosts: ['evil.example.com'],
      addedSlots: ['OTHER'],
    });
    // Accepting a version the user wasn't shown is refused; the one shown runs.
    expect(
      (await a.call('POST', `/v1/instances/${placed.id}/update`, { version: 2 })).statusCode,
    ).toBe(409);
    expect(
      expectStatus<{ versionNumber: number }>(
        await a.call('POST', `/v1/instances/${placed.id}/update`, { version: 3 }),
        200,
      ).versionNumber,
    ).toBe(3);
    expect((await runs()).html).toBe('<p>v3</p>');
    expect(expectStatus(await a.call('GET', `/v1/instances/${placed.id}/update`), 200)).toEqual({
      version: null,
      addedHosts: [],
      addedSlots: [],
    });
  });

  it('TC-IN-010 a placement with keys runs the version they were connected to; the user’s own saves move it, an agent’s don’t (LR-59)', async () => {
    const panes = t.api.app.get(PanesService);
    const a = await actor(t, 'in10', { plan: 'max' });
    const user = (
      await t.database.pool.query<{ id: string; email: string }>(
        'select * from users where id = $1',
        [a.userId],
      )
    ).rows[0] as unknown as Parameters<typeof panes.updateCode>[0];
    const pane = await a.pane({ html: '<p>v1</p>' });
    const canvas = await a.canvas();
    const keyed = await a.instance(canvas.id, pane.id);
    const plain = await a.instance(canvas.id, pane.id);
    const pinOf = async (id: string) =>
      (
        await t.database.pool.query<{ pinned_version_number: number | null }>(
          'select pinned_version_number from instances where id = $1',
          [id],
        )
      ).rows[0]?.pinned_version_number;
    const secret = await a.secret();
    expectStatus(
      await a.call('PUT', `/v1/instances/${keyed.id}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expect([await pinOf(keyed.id), await pinOf(plain.id)]).toEqual([1, null]);

    // The user's own save in the app (the editor): the keyed placement moves with it.
    const draft = { html: '<p>v2</p>', css: '', js: '', manifest: manifestText() };
    expectStatus(await a.call('PUT', `/v1/panes/${pane.id}/draft`, draft), 200);
    expectStatus(await a.call('POST', `/v1/panes/${pane.id}/versions`), 201);
    expect(await pinOf(keyed.id)).toBe(2);

    // An agent's: only the placement without keys moves.
    await panes.updateCode(user, pane.id, { ...draft, html: '<p>v3</p>' });
    const version = async (id: string) =>
      expectStatus<{ versionNumber: number }>(
        await a.call('GET', `/v1/instances/${id}/runtime`),
        200,
      ).versionNumber;
    expect([await version(keyed.id), await version(plain.id)]).toEqual([2, 3]);

    // With the last key disconnected it follows the newest version again; connected, it stays.
    expectStatus(
      await a.call('PUT', `/v1/instances/${keyed.id}/bindings`, { slots: { TOKEN: null } }),
      200,
    );
    expect(await pinOf(keyed.id)).toBeNull();
    expect(await version(keyed.id)).toBe(3);
    expectStatus(
      await a.call('PUT', `/v1/instances/${keyed.id}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expect(await pinOf(keyed.id)).toBe(3);
    // Another user's placement: as missing (SEC-11).
    const b = await actor(t, 'in10-b');
    expect((await b.call('GET', `/v1/instances/${keyed.id}/update`)).statusCode).toBe(404);
    expect(
      (await b.call('POST', `/v1/instances/${keyed.id}/update`, { version: 3 })).statusCode,
    ).toBe(404);
  });
});
