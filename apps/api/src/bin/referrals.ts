// The referrals job (TDD §18, FR-16.8): Railway cron `30 4 * * *` from the api's image, start
// command `node apps/api/dist/bin/referrals.js`. Runs once and exits: 0 done, 1 failed, 2 timed
// out. Locally: `pnpm --filter @dotpane/api referrals` (DATABASE_URL, optional PADDLE_*).
import { createDb } from '@dotpane/db';

import { PaddleClient } from '../billing/paddle-client.ts';
import { ConfigError, loadReferralsConfig } from '../config/env.ts';
import { createLogger } from '../logging/logger.ts';
import { runOnce, runReferrals } from '../referrals/referrals-job.ts';

let config;
try {
  config = loadReferralsConfig(process.env);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
const { billing, databaseUrl, timeoutMs } = config;
const logger = createLogger(config.logLevel);
const code = await runOnce(timeoutMs, logger, async () => {
  const handle = createDb(databaseUrl, { max: 2 });
  try {
    return await runReferrals({
      db: handle.db,
      now: new Date(),
      logger,
      paddle: billing === undefined ? undefined : new PaddleClient(billing),
      billing,
    });
  } finally {
    await handle.close();
  }
});
process.exit(code);
