// Bin for the invite CLI. Runs on Node directly (no decorators in its import graph):
//   pnpm --filter api invite add bob@example.com
// In production: `railway run --service api --environment production pnpm --filter api invite …`.
import { createDb } from '@dotpane/db';

import { runInviteCli } from './invite-cli.ts';

const url = process.env['DATABASE_URL'];
if (url === undefined || url === '') {
  process.stderr.write('invite: DATABASE_URL is required\n');
  process.exit(2);
}
const { db, close } = createDb(url, { max: 1 });
let code: number;
try {
  code = await runInviteCli(process.argv.slice(2), db, {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
} finally {
  await close();
}
process.exit(code);
