// TC-IDOR-002 (SEC-11): every repository function, given user B's id and user A's resource ids,
// behaves exactly as for a missing id, and A's data is unchanged afterwards.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Repositories, createRepositories } from './repositories/index.ts';
import { createTestDatabase, createUser, createWorld, type TestDatabase } from './testing/index.ts';

let t: TestDatabase;
let r: Repositories;
let A: string;
let B: string;
let w: Awaited<ReturnType<typeof createWorld>>;
let accessTokenOfA: { id: string };
let oauthGrantOfA = '';

beforeAll(async () => {
  t = await createTestDatabase();
  r = createRepositories(t.db);
  A = await createUser(t.db);
  B = await createUser(t.db);
  w = await createWorld(t.db, A);
  // A proxy call of A's, for proxyLogs.recent to (not) leak.
  await r.proxyLogs.insert({
    userId: A,
    paneId: w.pane.id,
    method: 'GET',
    host: 'a.example.com',
    urlTemplate: 'https://a.example.com/private',
    durationMs: 1,
  });
  // An MCP access token of A's, and a call made with it (FR-14), for accessTokens.* to (not) leak.
  accessTokenOfA = await r.accessTokens.create(
    A,
    {
      name: 'A agent',
      tokenHash: 'a'.repeat(64),
      prefix: 'dp_mcp_aaaaa',
      scope: 'build',
      expiresAt: new Date(Date.now() + 86_400_000),
    },
    { limit: 10, now: new Date() },
  );
  await t.pool.query(
    'insert into audit_log (user_id, action, target_type, target_id, meta) values ($1, \'mcp.call\', \'access_token\', $2, \'{"tool":"list_panes","ok":true}\')',
    [A, accessTokenOfA.id],
  );
  // An OAuth connection of A's (FR-14.6).
  await t.pool.query(
    "insert into oauth_clients (id, name, redirect_uris) values ('dpc_idor_a', 'A app', '[\"https://a.example/cb\"]')",
  );
  oauthGrantOfA =
    (
      await t.pool.query<{ id: string }>(
        "insert into oauth_grants (user_id, client_id, scope, resource, expires_at) values ($1, 'dpc_idor_a', 'read', 'https://app.test/api/v1/mcp', now() + interval '1 day') returning id",
        [A],
      )
    ).rows[0]?.id ?? '';
});
afterAll(async () => {
  await t.destroy();
});

/** Everything A owns, for a before/after comparison. */
async function snapshotOfA(): Promise<string> {
  const q = async (text: string) => JSON.stringify((await t.pool.query(text, [A])).rows);
  return [
    await q('select * from users where id = $1'),
    await q('select * from canvases where user_id = $1 order by id'),
    await q('select * from panes where user_id = $1 order by id'),
    await q(
      'select v.* from pane_versions v join panes p on p.id = v.pane_id where p.user_id = $1 order by v.id',
    ),
    await q(
      'select i.* from instances i join canvases c on c.id = i.canvas_id where c.user_id = $1 order by i.id',
    ),
    await q('select * from secrets where user_id = $1 order by id'),
    await q(
      'select b.* from instance_secret_bindings b join secrets s on s.id = b.secret_id where s.user_id = $1 order by 1, 2',
    ),
    await q(
      'select b.* from preview_bindings b join secrets s on s.id = b.secret_id where s.user_id = $1 order by 1, 2',
    ),
    await q(
      'select s.* from instance_storage s join instances i on i.id = s.instance_id join canvases c on c.id = i.canvas_id where c.user_id = $1 order by 1, 2',
    ),
    await q('select * from proxy_logs where user_id = $1 order by id'),
    await q('select * from access_tokens where user_id = $1 order by id'),
    await q('select * from oauth_grants where user_id = $1 order by id'),
    await q('select * from audit_log where user_id = $1 order by id'),
  ].join('\n');
}

const notFound = [undefined, false, null, 0, []];
type Case = () => Promise<unknown>;

/** One case per repository function: B acting on A's resources. */
function cases(): Record<string, Case> {
  return {
    'users.get': () => r.users.get(B).then((u) => (u?.id === A ? 'LEAK' : undefined)),
    'users.setDataKeyIfAbsent': async () => {
      await r.users.setDataKeyIfAbsent(B, 'b-wrapped', 'b-kid');
      return undefined; // only B's own row may change; the snapshot proves A's didn't
    },
    'users.setLastCanvas': () => r.users.setLastCanvas(B, w.canvas.id),
    'canvases.list': () => r.canvases.list(B),
    'canvases.get': () => r.canvases.get(B, w.canvas.id),
    'canvases.count': () => r.canvases.count(B),
    'canvases.create': async () => {
      await r.canvases.create(B, { name: 'B own' });
      return undefined;
    },
    'canvases.update': () => r.canvases.update(B, w.canvas.id, { name: 'pwned' }),
    'canvases.view': () => r.canvases.view(B, w.canvas.id),
    'canvases.setView': () =>
      r.canvases.setView(B, w.canvas.id, { opens: 'off', panes: { [w.instance.id]: false } }),
    'canvases.move': () => r.canvases.move(B, w.canvas.id, 5),
    'canvases.remove': () => r.canvases.remove(B, w.canvas.id),
    'panes.list': () => r.panes.list(B),
    'panes.get': () => r.panes.get(B, w.pane.id),
    'panes.count': () => r.panes.count(B),
    'panes.create': async () => {
      await r.panes.create(B, { name: 'B own', html: '', css: '', js: '', manifestText: '{}' });
      return undefined;
    },
    'panes.getMany': () => r.panes.getMany(B, [w.pane.id]),
    'panes.createMany': async () => {
      await r.panes.createMany(
        B,
        [
          {
            name: 'B import',
            html: '',
            css: '',
            js: '',
            manifestText: '{}',
            gallerySlug: null,
            version: null,
          },
        ],
        { limit: 100 },
      );
      return undefined; // only B's own panes may be added; the snapshot proves A's didn't change
    },
    'panes.rename': () => r.panes.rename(B, w.pane.id, 'pwned'),
    // false, as for a missing pane, whether or not A's placements have keys connected.
    'panes.hasBoundKeys': () => r.panes.hasBoundKeys(B, w.pane.id),
    'panes.markImported': () => r.panes.markImported(B, w.pane.id),
    // LR-64: B can't let A's pane change things anywhere.
    'panes.setWriteHosts': () => r.panes.setWriteHosts(B, w.pane.id, ['evil.example.com']),
    // LR-59: B can't clear A's preview keys; the snapshot proves A's rows didn't change.
    'panes.clearPreviewBindings': () => r.panes.clearPreviewBindings(B, w.pane.id),
    'accessTokens.list': () => r.accessTokens.list(B, new Date()),
    'accessTokens.create': async () => {
      await r.accessTokens.create(
        B,
        {
          name: 'B agent',
          tokenHash: 'b'.repeat(64),
          prefix: 'dp_mcp_bbbbb',
          scope: 'read',
          expiresAt: new Date(Date.now() + 86_400_000),
        },
        { limit: 10, now: new Date() },
      );
      return undefined; // only B's own token may be added; the snapshot proves A's didn't change
    },
    'accessTokens.remove': () => r.accessTokens.remove(B, accessTokenOfA.id),
    'accessTokens.activity': () => r.accessTokens.activity(B, 50),
    'oauthGrants.list': () => r.oauthGrants.list(B, new Date()),
    'oauthGrants.remove': () => r.oauthGrants.remove(B, oauthGrantOfA),
    'panes.saveDraft': () =>
      r.panes.saveDraft(B, w.pane.id, { html: 'x', css: '', js: '', manifestText: '{}' }),
    'panes.usages': () => r.panes.usages(B, w.pane.id),
    'panes.places': () => r.panes.places(B),
    'panes.remove': () =>
      r.panes
        .remove(B, w.pane.id)
        .then((x) => (x.deleted || x.reason !== 'not_found' ? 'LEAK' : undefined)),
    'versions.list': () => r.versions.list(B, w.pane.id),
    'versions.get': () => r.versions.get(B, w.pane.id, 1),
    'versions.latest': () => r.versions.latest(B, w.pane.id),
    'versions.create': () =>
      r.versions.create(B, w.pane.id, {
        html: '',
        css: '',
        js: '',
        manifest: {},
        contentHash: 'x',
        sizeBytes: 0,
      }),
    'instances.listByCanvas': () => r.instances.listByCanvas(B, w.canvas.id),
    'instances.manifestsByCanvas': () => r.instances.manifestsByCanvas(B, w.canvas.id),
    'instances.get': () => r.instances.get(B, w.instance.id),
    'instances.countOnCanvas': () => r.instances.countOnCanvas(B, w.canvas.id),
    'instances.create': () =>
      r.instances.create(B, w.canvas.id, { paneId: w.pane.id, x: 0, y: 9, w: 1, h: 1 }),
    'instances.updateProps': () => r.instances.updateProps(B, w.instance.id, { pwned: true }),
    'instances.remove': () => r.instances.remove(B, w.instance.id),
    // LR-59: B can't move A's pins; false, as for a missing placement.
    'instances.followLatest': () => r.instances.followLatest(B, w.pane.id),
    'instances.acceptVersion': () => r.instances.acceptVersion(B, w.instance.id, 1),
    'instances.applyLayout': () =>
      r.instances
        .applyLayout(B, w.canvas.id, 1, [{ instanceId: w.instance.id, x: 5, y: 5, w: 1, h: 1 }])
        .then((x) => (x.status === 'not_found' ? undefined : 'LEAK')),
    'bindings.listForInstance': () => r.bindings.listForInstance(B, w.instance.id),
    'bindings.listForCanvas': () => r.bindings.listForCanvas(B, w.canvas.id),
    'bindings.setForInstance': () => r.bindings.setForInstance(B, w.instance.id, { TOKEN: null }),
    'bindings.listForPreview': () => r.bindings.listForPreview(B, w.pane.id),
    'bindings.setForPreview': () => r.bindings.setForPreview(B, w.pane.id, { TOKEN: null }),
    'secrets.list': () => r.secrets.list(B),
    'secrets.get': () => r.secrets.get(B, w.secret.id),
    'secrets.getMany': () => r.secrets.getMany(B, [w.secret.id]),
    'secrets.count': () => r.secrets.count(B),
    'secrets.create': async () => {
      // B creating a secret with A's secret id must fail (primary key) rather than touch A's row.
      await expect(
        r.secrets.create(B, {
          id: w.secret.id,
          name: 'X',
          iv: Buffer.alloc(12),
          ciphertext: Buffer.alloc(1),
          authTag: Buffer.alloc(16),
          hint: 'h',
          allowedHosts: ['a.io'],
        }),
      ).rejects.toThrow();
      return undefined;
    },
    'secrets.update': () => r.secrets.update(B, w.secret.id, { hint: 'pwned' }),
    'secrets.remove': () => r.secrets.remove(B, w.secret.id),
    'secrets.usages': () => r.secrets.usages(B, w.secret.id),
    'secrets.usagesByUser': () => r.secrets.usagesByUser(B),
    'secrets.touchLastUsed': () => r.secrets.touchLastUsed(B, [w.secret.id], new Date()),
    'storage.keys': () => r.storage.keys(B, w.instance.id),
    'storage.get': () => r.storage.get(B, w.instance.id, 'counter'),
    'storage.totals': () =>
      r.storage
        .totals(B, w.instance.id)
        .then((x) => (x.keys === 0 && x.bytes === 0 ? undefined : 'LEAK')),
    'storage.set': () => r.storage.set(B, w.instance.id, 'counter', { pwned: true }, 1),
    'storage.remove': () => r.storage.remove(B, w.instance.id, 'counter'),
    // Append-only and written under the caller's own id; it can't read or change A's rows.
    'proxyLogs.insert': async () => {
      await r.proxyLogs.insert({
        userId: B,
        method: 'GET',
        host: 'b.example.com',
        urlTemplate: 'https://b.example.com/',
        durationMs: 1,
      });
      return undefined;
    },
    // B's own calls only, and never A's pane name, even for a row that names A's pane id.
    'proxyLogs.recent': async () => {
      await r.proxyLogs.insert({
        userId: B,
        paneId: w.pane.id,
        method: 'GET',
        host: 'b.example.com',
        urlTemplate: 'https://b.example.com/',
        durationMs: 1,
      });
      const rows = await r.proxyLogs.recent(B, 50);
      return rows.every((row) => row.host === 'b.example.com' && row.paneName === null)
        ? undefined
        : 'LEAK';
    },
    // B's own calls only, counted under no name: A's pane is not B's, whatever a row says.
    'proxyLogs.byPane': async () => {
      const rows = await r.proxyLogs.byPane(B, new Date(0), 20);
      return rows.every((row) => row.paneId === null && row.paneName === null) ? undefined : 'LEAK';
    },
  };
}

describe('TC-IDOR-002 repository scoping (SEC-11)', () => {
  it('TC-IDOR-002 has a case for every repository function', () => {
    const exported = Object.entries(r)
      .flatMap(([repo, fns]) => Object.keys(fns).map((fn) => `${repo}.${fn}`))
      .sort();
    expect(Object.keys(cases()).sort()).toEqual(exported);
  });

  it('TC-IDOR-002 user B gets "not found" for every one of A\'s resources, and A is unchanged', async () => {
    const before = await snapshotOfA();
    for (const [name, run] of Object.entries(cases())) {
      const result = await run();
      expect(notFound, `${name} returned ${JSON.stringify(result)}`).toContainEqual(result);
    }
    expect(await snapshotOfA()).toBe(before);
  });
});
