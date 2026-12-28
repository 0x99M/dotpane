// LR-69: the reads that run most often, or over the largest tables, are served by an index and
// never sort or scan a whole table. Each repository call's own SQL is captured and EXPLAINed on a
// seeded database, with sequential scans priced out so the plan shows what the indexes allow.
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Db } from './client.ts';
import { createRepositories } from './repositories/index.ts';
import { sharesForViewer } from './repositories/sharing.ts';
import * as schema from './schema.ts';
import { createTestDatabase, createUser, type TestDatabase } from './testing/index.ts';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.destroy();
});

interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  Plans?: PlanNode[];
}

const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)];

/** Runs `call` on a Drizzle instance that records its SQL, then EXPLAINs statement `which`. */
async function planOf(call: (db: Db) => Promise<unknown>, which = 0): Promise<PlanNode[]> {
  const seen: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(t.pool, {
    schema,
    logger: { logQuery: (sql, params) => seen.push({ sql, params }) },
  });
  await call(db);
  const last = seen[which];
  if (last === undefined) throw new Error('no such query');
  const client = await t.pool.connect();
  try {
    await client.query('set enable_seqscan = off');
    const { rows } = await client.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
      `explain (format json) ${last.sql}`,
      last.params,
    );
    return flatten(rows[0]?.['QUERY PLAN'][0].Plan ?? { 'Node Type': 'none' });
  } finally {
    await client.query('reset enable_seqscan');
    client.release();
  }
}

describe('query plans (LR-69)', () => {
  it('TC-DB-010 the Usage page’s last calls come from the index in order, without a sort; the canvases shared with someone are found by their address', async () => {
    const user = await createUser(t.db);
    const other = await createUser(t.db);
    for (const id of [user, other])
      await t.pool.query(
        `insert into proxy_logs (user_id, method, host, url_template, duration_ms, created_at)
         select $1, 'GET', 'h.example.com', 'https://h.example.com/' || n, 1,
                now() - n * interval '1 minute'
         from generate_series(1, 3000) n`,
        [id],
      );
    // 300 canvases shared with three addresses each; the viewer is named on two, once through a
    // group.
    const viewer = `viewer-${user}@e2e.dotpane.test`;
    await t.pool.query(
      `with c as (
         insert into canvases (user_id, name, position)
         select $1, 'C' || n, n from generate_series(1, 300) n returning id
       ), s as (
         insert into people_shares (user_id, canvas_id) select $1, id from c returning id
       )
       insert into people_share_emails (share_id, email)
       select s.id, 'p' || k || '-' || md5(s.id::text) || '@e2e.dotpane.test'
       from s cross join generate_series(1, 3) k`,
      [other],
    );
    await t.pool.query(
      `insert into people_share_emails (share_id, email)
       select id, $2 from people_shares where user_id = $1 order by id limit 1`,
      [other, viewer],
    );
    await t.pool.query(
      `with g as (insert into share_groups (user_id, name) values ($1, 'G') returning id),
            m as (insert into share_group_members (group_id, email) select id, $2 from g)
       insert into people_share_groups (share_id, group_id)
       select (select id from people_shares where user_id = $1 order by id desc limit 1), id from g`,
      [other, viewer],
    );
    // And 300 more groups of three addresses, one on each share.
    await t.pool.query(
      `with g as (
         insert into share_groups (user_id, name)
         select $1, 'G' || n from generate_series(1, 300) n returning id
       ), m as (
         insert into share_group_members (group_id, email)
         select g.id, 'm' || k || '-' || md5(g.id::text) || '@e2e.dotpane.test'
         from g cross join generate_series(1, 3) k
       )
       insert into people_share_groups (share_id, group_id)
       select s.id, g.id
       from (select id, row_number() over (order by id) r from people_shares where user_id = $1) s
       join (select id, row_number() over (order by id) r from g) g using (r)`,
      [other],
    );
    await t.pool.query('analyze');

    const recent = await planOf((db) => createRepositories(db).proxyLogs.recent(user, 50));
    expect(recent.map((n) => n['Node Type'])).not.toContain('Sort');
    expect(recent.map((n) => n['Index Name'])).toContain('proxy_logs_user_created_idx');

    // The first of sharesForViewer's two queries: the people shares naming the address.
    const shared = await planOf((db) => sharesForViewer(db, { id: user, email: viewer }), 0);
    const indexes = shared.map((n) => n['Index Name']);
    expect(indexes).toContain('people_share_emails_email_idx');
    expect(indexes).toContain('share_group_members_email_idx');
    // And the shares are then fetched by id: not every share read and tested against the lookups.
    const shares = shared.filter((n) => n['Relation Name'] === 'people_shares');
    expect(shares).toHaveLength(1);
    expect(shares[0]?.['Index Cond']).toMatch(/^\(id = /u);
    expect(await sharesForViewer(t.db, { id: user, email: viewer })).toHaveLength(2);
  });
});
