// LR-32: every foreign key has an index that starts with its columns, so a delete of the row it
// points at never reads a whole table, once per row, inside one transaction.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from './testing/index.ts';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.destroy();
});

describe('foreign keys (LR-32)', () => {
  it('TC-DB-009 every foreign key has an index leading with its columns', async () => {
    const { rows } = await t.pool.query<{ fk: string }>(`
      select c.conrelid::regclass || '(' || string_agg(a.attname, ',' order by k.ord) || ')' as fk
      from pg_constraint c
      cross join lateral unnest(c.conkey) with ordinality as k(attnum, ord)
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
      where c.contype = 'f'
        and not exists (
          select 1 from pg_index i
          where i.indrelid = c.conrelid
            and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey
        )
      group by c.oid, c.conrelid
      order by 1`);
    expect(rows.map((r) => r.fk)).toEqual([]);
  });
});
