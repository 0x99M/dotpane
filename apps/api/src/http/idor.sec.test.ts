// TEST-PLAN §3.6 (IDOR, SEC-11): generated over the live route table, so every new route with an
// id or key parameter is swept automatically, and fails here until it has a valid body below.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { base64, pngOf } from '../testing/pictures.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, expectStatus } from '../testing/resources.ts';

let t: TestApi;
let A: Actor;
let B: Actor;
/** A's resources (the targets) and B's own ones (used in B's otherwise valid bodies). */
let a: {
  canvas: string;
  pane: string;
  instance: string;
  secret: string;
  token: string;
  grant: string;
  listing: string;
  key: string;
  group: string;
  share: string;
  layoutVersion: number;
};
let b: {
  canvas: string;
  pane: string;
  instance: string;
  secret: string;
  token: string;
  grant: string;
  listing: string;
  key: string;
  group: string;
  share: string;
};

beforeAll(async () => {
  t = await createTestApi({ env: { LIMIT_STORAGE_WRITES_PER_MINUTE: '1000' } });
  // Ultra, so the Seller studio's routes (FR-15) reach their ownership checks.
  A = await actor(t, 'idor-a', { plan: 'ultra' });
  B = await actor(t, 'idor-b', { plan: 'ultra' });
  const world = async (who: Actor) => {
    const canvas = (await who.canvas()).id;
    const pane = (await who.pane()).id;
    const instance = (await who.instance(canvas, pane)).id;
    const secret = await who.secret();
    // A read-only link (FR-17) for B's sweep to try to change, replace or end.
    expectStatus(await who.call('POST', `/v1/canvases/${canvas}/share`, { blur: true }), 201);
    // A group and a share with people (FR-20), for the same.
    const group = expectStatus<{ id: string }>(
      await who.call('POST', '/v1/groups', { name: 'Team', emails: ['team@example.com'] }),
      201,
    ).id;
    expectStatus(
      await who.call('PUT', `/v1/canvases/${canvas}/people`, {
        keys: 'viewer',
        emails: ['person@example.com'],
        groupIds: [group],
      }),
      200,
    );
    const people = await t.database.pool.query<{ id: string }>(
      'select id from people_shares where canvas_id = $1',
      [canvas],
    );
    expectStatus(
      await who.call('PUT', `/v1/instances/${instance}/bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expectStatus(
      await who.call('PUT', `/v1/panes/${pane}/preview-bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    expectStatus(
      await who.call('PUT', `/v1/instances/${instance}/storage/counter`, { value: { n: 1 } }),
      204,
    );
    // An MCP access token (FR-14), inserted directly: making one needs Max, which this app
    // (no payments configured) can't give; revoking is what the sweep tries.
    const token = await t.database.pool.query<{ id: string }>(
      "insert into access_tokens (user_id, name, token_hash, prefix, scope, expires_at) values ($1, 'Agent', $2, 'dp_mcp_xxxxx', 'build', now() + interval '30 days') returning id",
      [who.userId, who.userId.replaceAll('-', '').padEnd(64, '0')],
    );
    // An OAuth connection (FR-14.6): a client and a grant, inserted directly for the same reason.
    const clientId = `dpc_${who.userId.replaceAll('-', '').slice(0, 22)}`;
    await t.database.pool.query(
      "insert into oauth_clients (id, name, redirect_uris) values ($1, 'Agent app', '[\"https://agent.example/cb\"]')",
      [clientId],
    );
    const grant = await t.database.pool.query<{ id: string }>(
      "insert into oauth_grants (user_id, client_id, scope, resource, expires_at) values ($1, $2, 'build', 'https://app.test/api/v1/mcp', now() + interval '30 days') returning id",
      [who.userId, clientId],
    );
    // A listing and a key in the Seller studio (FR-15).
    expectStatus(
      await who.call('PUT', '/v1/studio/profile', {
        handle: `idor-${who.userId.slice(-8)}`,
        displayName: 'Seller',
        bio: '',
        storeUrl: null,
      }),
      200,
    );
    const listing = expectStatus<{ id: string }>(
      await who.call('POST', '/v1/studio/listings', {
        paneId: pane,
        name: 'Listing',
        summary: '',
        description: '',
        tags: [],
        access: 'key',
        license: 'personal',
        licenseText: '',
        buyUrl: null,
        gumroadProductId: null,
        lemonSqueezyProductId: null,
      }),
      201,
    ).id;
    expectStatus(
      await who.call('POST', '/v1/studio/keys', {
        listingIds: [listing],
        count: 1,
        maxAccounts: 1,
        expiresInDays: null,
      }),
      201,
    );
    const key = expectStatus<{ id: string }[]>(await who.call('GET', '/v1/studio/keys'), 200)[0]
      ?.id;
    return {
      canvas,
      pane,
      instance,
      secret,
      token: token.rows[0]?.id ?? '',
      grant: grant.rows[0]?.id ?? '',
      listing,
      key: key ?? '',
      group,
      share: people.rows[0]?.id ?? '',
    };
  };
  const aw = await world(A);
  b = await world(B);
  const canvas = expectStatus<{ layoutVersion: number }>(
    await A.call('GET', `/v1/canvases/${aw.canvas}`),
    200,
  );
  a = { ...aw, layoutVersion: canvas.layoutVersion };
});
afterAll(async () => {
  await t.close();
});

const RANDOM = '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b';

/** A valid request body for each state-changing route with a parameter (as B would send it). */
function bodyFor(route: string): unknown {
  const bodies: Record<string, unknown> = {
    'PATCH /v1/canvases/:id': { name: 'pwned', columns: 6 },
    'PUT /v1/canvases/:id/layout': {
      layoutVersion: a.layoutVersion,
      items: [{ instanceId: a.instance, x: 6, y: 6, w: 2, h: 2 }],
    },
    'POST /v1/canvases/:id/instances': { paneId: b.pane },
    'POST /v1/canvases/:id/share': { blur: false },
    'PATCH /v1/canvases/:id/share': { blur: false },
    'PATCH /v1/panes/:id': { name: 'pwned' },
    'PUT /v1/panes/:id/draft': { html: 'pwned', css: '', js: '', manifest: '{}' },
    'PUT /v1/panes/:id/preview-bindings': { slots: { TOKEN: b.secret } },
    'PUT /v1/panes/:id/write-hosts': { hosts: [] },
    'PATCH /v1/instances/:id': { props: {} },
    'PUT /v1/instances/:id/bindings': { slots: { TOKEN: b.secret } },
    'POST /v1/instances/:id/update': { version: 1 },
    'PUT /v1/instances/:id/storage/:key': { value: 'pwned' },
    'PATCH /v1/secrets/:id': { value: 'pwned-value', allowedHosts: ['evil.dotpane.com'] },
    'PATCH /v1/studio/listings/:id': { name: 'pwned' },
    'POST /v1/studio/listings/:id/publish': { notes: 'pwned' },
    'PUT /v1/studio/listings/:id/pictures/:kind': { data: base64(pngOf(400, 300)) },
    'PATCH /v1/groups/:id': { name: 'pwned', emails: ['b@example.com'] },
    'PUT /v1/canvases/:id/people': { keys: 'owner', emails: ['b@example.com'], groupIds: [] },
    'PUT /v1/canvases/:id/share/keys': { keys: 'owner' },
    'PUT /v1/canvases/:id/view': { opens: 'off', panes: { [a.instance]: false } },
    'PUT /v1/shared/:id/keys': { keys: [], hosts: [] },
    'POST /v1/shared/:id/proxy': {
      instanceId: a.instance,
      request: { method: 'GET', url: 'https://example.com/', headers: [], body: null },
    },
  };
  if (Object.hasOwn(bodies, route)) return bodies[route];
  const [method = ''] = route.split(' ');
  if (
    ['GET', 'DELETE'].includes(method) ||
    [
      'POST /v1/panes/:id/versions',
      'POST /v1/panes/:id/keep',
      'POST /v1/studio/keys/:id/revoke',
      'POST /v1/market/copies/:id/update',
      'POST /v1/shared/:id/leave',
    ].includes(route)
  )
    return undefined;
  throw new Error(`TC-IDOR-001: add a valid body for "${route}"`);
}

/** Fills a route's parameters with the given owner's ids. */
function urlFor(
  url: string,
  ids: {
    canvas: string;
    pane: string;
    instance: string;
    secret: string;
    token: string;
    grant: string;
    listing: string;
    key: string;
    group: string;
    share: string;
  },
): string {
  const targets: [string, string][] = [
    ['/v1/canvases/:id', ids.canvas],
    ['/v1/panes/:id', ids.pane],
    ['/v1/instances/:id', ids.instance],
    ['/v1/secrets/:id', ids.secret],
    ['/v1/tokens/:id', ids.token],
    ['/v1/oauth/grants/:id', ids.grant],
    ['/v1/studio/listings/:id', ids.listing],
    ['/v1/studio/keys/:id', ids.key],
    // A buyer's copy is one of their panes.
    ['/v1/market/copies/:id', ids.pane],
    ['/v1/groups/:id', ids.group],
    // A canvas A shares with people B isn't one of (FR-20.4).
    ['/v1/shared/:id', ids.share],
  ];
  const id = targets.find(([prefix]) => url.startsWith(prefix))?.[1];
  if (id === undefined) throw new Error(`TC-IDOR-001: no target resource for "${url}"`);
  return url
    .replace(':id', id)
    .replace(':instanceId', ids.instance)
    .replace(':number', '1')
    .replace(':kind', 'usual')
    .replace(':key', 'counter');
}

function parameterRoutes(): string[] {
  return [
    ...new Set(
      t.api.routes
        // A Gallery slug names a pane every user may use, not a user's resource; the ids in a
        // Gallery "use" body are TC-IDOR-007's. A Marketplace listing or seller is public
        // (FR-15.2): anyone may read it, add it or report it (TC-MK-*).
        .filter((r) => r.method !== 'HEAD' && r.url.includes(':'))
        .filter((r) => !r.url.startsWith('/v1/gallery/'))
        .filter(
          (r) =>
            !r.url.startsWith('/v1/market/listings/') && !r.url.startsWith('/v1/market/sellers/'),
        )
        // A read-only link's routes take its token, not a user's id: anyone with the token may
        // use them, and TC-SH-011…014 cover what they reach. The owner's routes for the link
        // (/v1/canvases/:id/share) are swept here like every canvas route.
        .filter((r) => !r.url.startsWith('/v1/shares/'))
        // A pane on the public canvas is public (FR-21.8): anyone may read it or report it, and
        // TC-WL-020…023 cover what is never shown. The owner's routes (/v1/wall/mine) take no id.
        .filter((r) => !r.url.startsWith('/v1/wall/panes/'))
        // A Gallery pane on a young wall is named by its slug, Dotpane's own and nobody's (OQ-161):
        // TC-WL-045 covers that only the chosen ones are served.
        .filter((r) => !r.url.startsWith('/v1/wall/gallery/'))
        // The operator desk (SEC-36) is nobody's resource: it answers 404 to every user who is
        // not an operator with the desk open, whatever the id (TC-DK-004…006 cover it).
        .filter((r) => !r.url.startsWith('/v1/desk/'))
        .map((r) => `${r.method} ${r.url}`),
    ),
  ].sort();
}

/** Everything A owns, for a before/after comparison. */
async function snapshotOfA(): Promise<string> {
  const q = async (text: string) =>
    JSON.stringify((await t.database.pool.query(text, [A.userId])).rows);
  return [
    await q('select * from users where id = $1'),
    await q('select * from canvases where user_id = $1 order by id'),
    await q('select * from canvas_shares where user_id = $1 order by id'),
    await q('select * from share_groups where user_id = $1 order by id'),
    await q(
      'select m.* from share_group_members m join share_groups g on g.id = m.group_id where g.user_id = $1 order by 1, 2',
    ),
    await q('select * from people_shares where user_id = $1 order by id'),
    await q(
      'select e.* from people_share_emails e join people_shares p on p.id = e.share_id where p.user_id = $1 order by 1, 2',
    ),
    await q(
      'select g.* from people_share_groups g join people_shares p on p.id = g.share_id where p.user_id = $1 order by 1, 2',
    ),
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
    await q('select * from access_tokens where user_id = $1 order by id'),
    await q('select * from oauth_grants where user_id = $1 order by id'),
    await q('select * from listings where seller_id = $1 order by id'),
    await q('select * from license_keys where seller_id = $1 order by id'),
  ].join('\n');
}

const withoutRequestId = (body: string) => {
  const parsed = JSON.parse(body) as Record<string, unknown>;
  delete parsed['requestId'];
  return parsed;
};

describe('cross-user isolation (SEC-11)', () => {
  it("TC-IDOR-001 every route with an id: user B gets 404 for A's resource and A is unchanged", async () => {
    const routes = parameterRoutes();
    expect(routes.length).toBeGreaterThanOrEqual(22);
    const before = await snapshotOfA();
    for (const route of routes) {
      const [method = '', url = ''] = route.split(' ');
      const res = await B.call(method, urlFor(url, a), bodyFor(route));
      expect(res.statusCode, `${route}: ${res.body}`).toBe(404);
      expect(res.json(), route).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    }
    expect(await snapshotOfA()).toBe(before);
  });

  it("TC-IDOR-003 A's id and a random id give identical responses (no existence oracle)", async () => {
    const random = {
      canvas: RANDOM,
      pane: RANDOM,
      instance: RANDOM,
      secret: RANDOM,
      token: RANDOM,
      grant: RANDOM,
      listing: RANDOM,
      key: RANDOM,
      group: RANDOM,
      share: RANDOM,
    };
    for (const route of parameterRoutes()) {
      const [method = '', url = ''] = route.split(' ');
      const body = bodyFor(route);
      const owned = await B.call(method, urlFor(url, a), body);
      const missing = await B.call(method, urlFor(url, random), body);
      expect(owned.statusCode, route).toBe(missing.statusCode);
      expect(withoutRequestId(owned.body), route).toEqual(withoutRequestId(missing.body));
    }
  });

  it("TC-IDOR-004 A cannot bind B's secret, on an instance or in the preview", async () => {
    const instance = await A.call('PUT', `/v1/instances/${a.instance}/bindings`, {
      slots: { TOKEN: b.secret },
    });
    expect(instance.statusCode).toBe(404);
    const preview = await A.call('PUT', `/v1/panes/${a.pane}/preview-bindings`, {
      slots: { TOKEN: b.secret },
    });
    expect(preview.statusCode).toBe(404);
    const rows = await t.database.pool.query(
      `select 'instance' as kind, secret_id from instance_secret_bindings where instance_id = $1
       union all select 'preview', secret_id from preview_bindings where pane_id = $2`,
      [a.instance, a.pane],
    );
    expect(rows.rows).toEqual([
      { kind: 'instance', secret_id: a.secret },
      { kind: 'preview', secret_id: a.secret },
    ]);
  });

  it("TC-IDOR-007 using a Gallery pane with A's canvas or A's secret is 404 and adds nothing", async () => {
    const before = await snapshotOfA();
    const panesOfB = async () =>
      (await t.database.pool.query('select id from panes where user_id = $1', [B.userId])).rowCount;
    const countBefore = await panesOfB();
    for (const [slug, body] of [
      ['clock', { canvasId: a.canvas }],
      ['sortable-table', { canvasId: b.canvas, slots: { GITHUB_TOKEN: a.secret } }],
    ] as const) {
      const res = await B.call('POST', `/v1/gallery/${slug}/use`, { name: 'Mine', ...body });
      expect(res.statusCode, res.body).toBe(404);
      expect(res.json()).toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(await panesOfB()).toBe(countBefore);
    expect(await snapshotOfA()).toBe(before);
  });

  it("TC-IDOR-005 a layout naming B's instance is refused and changes neither canvas", async () => {
    const geometry = async (who: Actor, canvas: string) => {
      const d = expectStatus<{ layoutVersion: number; instances: object[] }>(
        await who.call('GET', `/v1/canvases/${canvas}`),
        200,
      );
      return [d.layoutVersion, d.instances];
    };
    const beforeA = await geometry(A, a.canvas);
    const beforeB = await geometry(B, b.canvas);
    for (const items of [
      [{ instanceId: b.instance, x: 0, y: 0, w: 2, h: 2 }],
      [
        { instanceId: a.instance, x: 0, y: 0, w: 2, h: 2 },
        { instanceId: b.instance, x: 4, y: 4, w: 2, h: 2 },
      ],
    ]) {
      const res = await A.call('PUT', `/v1/canvases/${a.canvas}/layout`, {
        layoutVersion: a.layoutVersion,
        items,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'LAYOUT_CONFLICT' });
    }
    expect(await geometry(A, a.canvas)).toEqual(beforeA);
    expect(await geometry(B, b.canvas)).toEqual(beforeB);
  });

  it("TC-IDOR-006 A cannot place B's pane", async () => {
    const res = await A.call('POST', `/v1/canvases/${a.canvas}/instances`, { paneId: b.pane });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'NOT_FOUND' });
  });
});
