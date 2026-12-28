// Bin for `secrets:rewrap`. Needs the api's environment (DATABASE_URL and the KMS settings):
//   railway run --service api --environment production pnpm --filter api secrets:rewrap
import { createDb } from '@dotpane/db';

import { ConfigError, loadConfig } from '../config/env.ts';
import { createKeyProvider } from '../config/key-provider.ts';
import { runRewrap } from './rewrap-cli.ts';

let cfg;
try {
  cfg = loadConfig(process.env);
} catch (e) {
  if (!(e instanceof ConfigError)) throw e;
  process.stderr.write(`${e.message}\n`);
  process.exit(2);
}
const { db, close } = createDb(cfg.databaseUrl, { max: 1 });
const result = await runRewrap(db, createKeyProvider(cfg, process.env['NODE_ENV']), {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
}).finally(close);
process.exit(result.failed === 0 ? 0 : 1);
