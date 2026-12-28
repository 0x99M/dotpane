// Bin for the account CLI (LR-01, FR-01.7). Runs on Node directly (no decorators in its import graph):
//   pnpm --filter api account disable you@example.com
// In production: `railway run --service api --environment production pnpm --filter api account …`.
import { createDb } from '@dotpane/db';

import { runAccountCli } from './account-cli.ts';

const url = process.env['DATABASE_URL'];
if (url === undefined || url === '') {
  process.stderr.write('account: DATABASE_URL is required\n');
  process.exit(2);
}
const { db, close } = createDb(url, { max: 1 });
let code: number;
try {
  code = await runAccountCli(process.argv.slice(2), db, {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
} finally {
  await close();
}
process.exit(code);
