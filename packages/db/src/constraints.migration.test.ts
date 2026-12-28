// TC-DB-004: Postgres itself enforces the TDD §4 constraints and ownership cascades.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTestDatabase,
  createUser,
  createWorld,
  pgCode,
  type TestDatabase,
} from './testing/index.ts';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.destroy();
});

async function sqlError(text: string, values: unknown[] = []): Promise<string | undefined> {
  try {
    await t.pool.query(text, values);
    return undefined;
  } catch (e) {
    return pgCode(e);
  }
}

const CHECK = '23514';
const UNIQUE = '23505';
const RESTRICT = '23001'; // ON DELETE RESTRICT raises restrict_violation, not foreign_key_violation

describe('TC-DB-004 constraints and cascades', () => {
  it('TC-DB-004 rejects rows that break each check constraint', async () => {
    const u = await createUser(t.db);
    const world = await createWorld(t.db, u);
    const cases: [string, string, unknown[]][] = [
      [
        'canvas name empty',
        "insert into canvases (user_id, name, position) values ($1, '', 0)",
        [u],
      ],
      [
        'canvas name 61',
        'insert into canvases (user_id, name, position) values ($1, $2, 0)',
        [u, 'x'.repeat(61)],
      ],
      [
        'columns 5',
        "insert into canvases (user_id, name, position, columns) values ($1, 'c', 0, 5)",
        [u],
      ],
      [
        'columns 25',
        "insert into canvases (user_id, name, position, columns) values ($1, 'c', 0, 25)",
        [u],
      ],
      [
        'cell height 39',
        "insert into canvases (user_id, name, position, cell_height) values ($1, 'c', 0, 39)",
        [u],
      ],
      [
        'cell height 121',
        "insert into canvases (user_id, name, position, cell_height) values ($1, 'c', 0, 121)",
        [u],
      ],
      [
        'pane name 81',
        "insert into panes (user_id, name, draft_manifest) values ($1, $2, '{}')",
        [u, 'x'.repeat(81)],
      ],
      [
        'secret name lowercase',
        "insert into secrets (user_id, name, iv, ciphertext, auth_tag, hint, allowed_hosts) values ($1, 'token', '\\x00', '\\x00', '\\x00', 'h', '{a.b}')",
        [u],
      ],
      [
        'allowed hosts empty',
        "insert into secrets (user_id, name, iv, ciphertext, auth_tag, hint, allowed_hosts) values ($1, 'A', '\\x00', '\\x00', '\\x00', 'h', '{}')",
        [u],
      ],
      [
        'allowed hosts 11',
        "insert into secrets (user_id, name, iv, ciphertext, auth_tag, hint, allowed_hosts) values ($1, 'B', '\\x00', '\\x00', '\\x00', 'h', $2)",
        [u, Array.from({ length: 11 }, (_, i) => `h${i}.io`)],
      ],
      ['instance x < -10000', 'update instances set x = -10001 where id = $1', [world.instance.id]],
      ['instance y > 10000', 'update instances set y = 10001 where id = $1', [world.instance.id]],
      ['instance w 0', 'update instances set w = 0 where id = $1', [world.instance.id]],
      ['canvas kind', "update canvases set kind = 'grid' where id = $1", [world.canvas.id]],
      [
        'canvas sections not a list',
        `update canvases set sections = '{}'::jsonb where id = $1`,
        [world.canvas.id],
      ],
      [
        'storage key empty',
        "insert into instance_storage (instance_id, key, value, size_bytes) values ($1, '', '1', 1)",
        [world.instance.id],
      ],
      [
        'storage key 129',
        "insert into instance_storage (instance_id, key, value, size_bytes) values ($1, $2, '1', 1)",
        [world.instance.id, 'k'.repeat(129)],
      ],
      [
        'version number 0',
        "insert into pane_versions (pane_id, number, html, css, js, manifest, content_hash, size_bytes) values ($1, 0, '', '', '', '{}', 'h', 0)",
        [world.pane.id],
      ],
      ['email uppercase', "insert into users (email) values ('Upper@e2e.dotpane.test')", []],
      // LR-69: lengths the api checks, held by the database too.
      ['user name 101', 'update users set name = $2 where id = $1', [u, 'n'.repeat(101)]],
      [
        'canvas sections 51',
        "update canvases set sections = (select jsonb_agg('{}'::jsonb) from generate_series(1, 51)) where id = $1",
        [world.canvas.id],
      ],
      [
        'canvas sections over 20,000 characters',
        'update canvases set sections = jsonb_build_array($2::text) where id = $1',
        [world.canvas.id, 's'.repeat(20_000)],
      ],
      [
        'oauth redirect uris empty',
        "insert into oauth_clients (id, name, redirect_uris) values ('dpc_a', 'A', '[]')",
        [],
      ],
      [
        'oauth redirect uris 6',
        'insert into oauth_clients (id, name, redirect_uris) values (\'dpc_b\', \'B\', \'["https://a.example.com/","https://a.example.com/","https://a.example.com/","https://a.example.com/","https://a.example.com/","https://a.example.com/"]\')',
        [],
      ],
      [
        'oauth redirect uris not a list',
        "insert into oauth_clients (id, name, redirect_uris) values ('dpc_c', 'C', '{}')",
        [],
      ],
      [
        'oauth redirect uris over 20,100 characters',
        "insert into oauth_clients (id, name, redirect_uris) values ('dpc_d', 'D', jsonb_build_array($1::text))",
        ['https://a.example.com/' + 'p'.repeat(20_100)],
      ],
      // LR-36: invitees ever counted.
      ['referrals counted below 0', 'update users set referrals_counted = -1 where id = $1', [u]],
      // LR-35: a free month's payment dates are saved together, and move the payment later.
      [
        'reward bill_from without bill_to',
        'insert into referral_rewards (inviter_id, bill_from) values ($1, now())',
        [u],
      ],
      [
        'reward bill_to not after bill_from',
        "insert into referral_rewards (inviter_id, bill_from, bill_to) values ($1, now(), now() - interval '1 day')",
        [u],
      ],
    ];
    for (const [label, text, values] of cases)
      expect(await sqlError(text, values), label).toBe(CHECK);
  });

  it('TC-DB-004 enforces uniqueness', async () => {
    const u = await createUser(t.db, 'dupe@e2e.dotpane.test');
    const world = await createWorld(t.db, u);
    expect(await sqlError("insert into users (email) values ('dupe@e2e.dotpane.test')")).toBe(
      UNIQUE,
    );
    expect(
      await sqlError(
        "insert into secrets (user_id, name, iv, ciphertext, auth_tag, hint, allowed_hosts) values ($1, 'TOKEN', '\\x00', '\\x00', '\\x00', 'h', '{a.io}')",
        [u],
      ),
    ).toBe(UNIQUE);
    expect(
      await sqlError(
        "insert into pane_versions (pane_id, number, html, css, js, manifest, content_hash, size_bytes) values ($1, 1, '', '', '', '{}', 'h', 0)",
        [world.pane.id],
      ),
    ).toBe(UNIQUE);
  });

  it('TC-DB-004 deleting a user cascades to everything they own', async () => {
    const u = await createUser(t.db);
    const other = await createUser(t.db);
    await createWorld(t.db, u);
    await createWorld(t.db, other);
    const owned = `
      select (select count(*) from canvases where user_id = $1)
           + (select count(*) from panes where user_id = $1)
           + (select count(*) from secrets where user_id = $1)
           + (select count(*) from pane_versions v join panes p on p.id = v.pane_id where p.user_id = $1)
           + (select count(*) from instances i join canvases c on c.id = i.canvas_id where c.user_id = $1)
           + (select count(*) from instance_storage s join instances i on i.id = s.instance_id join canvases c on c.id = i.canvas_id where c.user_id = $1)
           + (select count(*) from instance_secret_bindings b join secrets s on s.id = b.secret_id where s.user_id = $1)
           + (select count(*) from preview_bindings b join secrets s on s.id = b.secret_id where s.user_id = $1) as n`;
    const count = async (id: string) =>
      Number((await t.pool.query<{ n: string }>(owned, [id])).rows[0]?.n);
    expect(await count(u)).toBe(8);
    await t.pool.query('delete from users where id = $1', [u]);
    expect(await count(u)).toBe(0);
    expect(await count(other)).toBe(8);
  });

  it('TC-DB-004 a pane used by an instance cannot be deleted (RESTRICT, FR-04.8)', async () => {
    const u = await createUser(t.db);
    const world = await createWorld(t.db, u);
    expect(await sqlError('delete from panes where id = $1', [world.pane.id])).toBe(RESTRICT);
  });
});
