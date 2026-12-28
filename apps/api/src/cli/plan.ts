// Bin for the plan CLI (FR-12.7). Runs on Node directly (no decorators in its import graph):
//   pnpm --filter api plan grant bob@example.com pro
// In production: `railway run --service api --environment production pnpm --filter api plan …`.
import { createDb } from '@dotpane/db';

import { runPlanCli } from './plan-cli.ts';

const url = process.env['DATABASE_URL'];
if (url === undefined || url === '') {
  process.stderr.write('plan: DATABASE_URL is required\n');
  process.exit(2);
}
const { db, close } = createDb(url, { max: 1 });
let code: number;
try {
  code = await runPlanCli(process.argv.slice(2), db, {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
} finally {
  await close();
}
process.exit(code);
