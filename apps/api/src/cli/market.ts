// Bin for the market CLI (FR-15.8). Runs on Node directly (no decorators in its import graph):
//   pnpm --filter api market reports
// In production: `railway run --service api --environment production pnpm --filter api market …`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { createDb } from '@dotpane/db';

import { runMarketCli } from './market-cli.ts';

const url = process.env['DATABASE_URL'];
if (url === undefined || url === '') {
  process.stderr.write('market: DATABASE_URL is required\n');
  process.exit(2);
}
const { db, close } = createDb(url, { max: 1 });
let code: number;
try {
  code = await runMarketCli(process.argv.slice(2), db, {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    write: (folder, name, bytes) => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, name), bytes);
    },
  });
} finally {
  await close();
}
process.exit(code);
