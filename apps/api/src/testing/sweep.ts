// TC-PX-044 (SEC-03 sweep). After every security test file, the test secrets must not appear in
// any captured log line (api, egress), any HTTP response body or header, any database column, or
// any Redis key or value: raw, percent-encoded, base64, base64url or hex (bytea). Ciphertext
// columns are the one exception and are instead checked not to contain the plaintext bytes.
import type { TestDatabase } from '@dotpane/db/testing';
import type { LightMyRequestResponse } from 'fastify';
import type { Redis } from 'ioredis';

import { OTHER_SECRET, TEST_SECRET } from '../../../../tooling/vitest/constants.ts';

export const SWEPT_SECRETS = [TEST_SECRET, OTHER_SECRET];
const CIPHER_COLUMNS = new Set(['iv', 'ciphertext', 'auth_tag']);

export function secretForms(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  return [
    value,
    encodeURIComponent(value),
    bytes.toString('base64'),
    bytes.toString('base64url'),
    bytes.toString('hex'),
  ];
}

function findIn(where: string, text: string, out: string[]) {
  for (const secret of SWEPT_SECRETS)
    for (const form of secretForms(secret))
      if (text.includes(form)) out.push(`${where} contains a form of a test secret`);
}

export async function sweepForSecrets(
  database: TestDatabase,
  redis: Redis,
  responses: readonly LightMyRequestResponse[],
  logs: readonly { name: string; text(): string }[],
): Promise<string[]> {
  const found: string[] = [];
  for (const log of logs) findIn(`${log.name} logs`, log.text(), found);
  responses.forEach((res, i) => {
    findIn(`response #${String(i)} body`, res.body, found);
    findIn(`response #${String(i)} headers`, JSON.stringify(res.headers), found);
  });

  const pool = database.pool;
  const { rows: columns } = await pool.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns
     where table_schema = 'public' order by table_name, ordinal_position`,
  );
  const tables = new Map<string, string[]>();
  for (const c of columns) {
    if (c.table_name === 'secrets' && CIPHER_COLUMNS.has(c.column_name)) continue;
    tables.set(c.table_name, [...(tables.get(c.table_name) ?? []), c.column_name]);
  }
  for (const [table, cols] of tables) {
    // json_build_array, not row_to_json: a one-column subquery alias resolves to the column.
    const list = cols.map((c) => `"${c}"`).join(', ');
    const { rows } = await pool.query<{ row: string }>(
      `select json_build_array(${list})::text as row from "${table}"`,
    );
    for (const r of rows) findIn(`table ${table}`, r.row, found);
  }
  for (const secret of SWEPT_SECRETS) {
    const { rows } = await pool.query<{ n: string }>(
      `select count(*)::text as n from secrets
       where position(convert_to($1, 'UTF8') in ciphertext) > 0
          or position(convert_to($1, 'UTF8') in iv) > 0
          or position(convert_to($1, 'UTF8') in auth_tag) > 0`,
      [secret],
    );
    if (rows[0]?.n !== '0') found.push('secrets ciphertext contains a plaintext test secret');
  }

  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'COUNT', '500');
    cursor = next;
    for (const key of keys) {
      findIn(`redis key ${key.slice(0, 40)}`, key, found);
      const type = await redis.type(key);
      const value =
        type === 'string'
          ? ((await redis.get(key)) ?? '')
          : type === 'zset'
            ? (await redis.zrange(key, '0', '-1')).join('\n')
            : type === 'hash'
              ? JSON.stringify(await redis.hgetall(key))
              : type === 'list'
                ? (await redis.lrange(key, '0', '-1')).join('\n')
                : type === 'set'
                  ? (await redis.smembers(key)).join('\n')
                  : '';
      findIn(`redis value of ${key.slice(0, 40)}`, value, found);
    }
  } while (cursor !== '0');
  return [...new Set(found)];
}
