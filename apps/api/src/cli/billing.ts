// Bin for the billing CLI (LR-36). Runs on Node directly (no decorators in its import graph) and
// needs DATABASE_URL and the PADDLE_* settings:
//   railway run --service api --environment production pnpm --filter api billing sync you@example.com
import { createDb } from '@dotpane/db';

import { PaddleClient } from '../billing/paddle-client.ts';
import { ConfigError, loadReferralsConfig } from '../config/env.ts';
import { runBillingCli } from './billing-cli.ts';

let config;
try {
  config = loadReferralsConfig(process.env);
} catch (e) {
  if (!(e instanceof ConfigError)) throw e;
  process.stderr.write(`${e.message}\n`);
  process.exit(2);
}
const { billing, databaseUrl } = config;
const { db, close } = createDb(databaseUrl, { max: 1 });
let code: number;
try {
  code = await runBillingCli(
    process.argv.slice(2),
    { db, paddle: billing === undefined ? undefined : new PaddleClient(billing), billing },
    {
      out: (line) => process.stdout.write(`${line}\n`),
      err: (line) => process.stderr.write(`${line}\n`),
    },
  );
} finally {
  await close();
}
process.exit(code);
