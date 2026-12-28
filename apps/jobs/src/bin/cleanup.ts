// `pnpm start:cleanup` (Railway cron `0 3 * * *`). Runs once and exits (TDD §18).
import { createDb } from '@dotpane/db';

import { runCleanup } from '../cleanup.ts';
import { ConfigError, loadConfig } from '../config.ts';
import { createLogger } from '../logger.ts';
import { runOnce } from '../run.ts';

let config;
try {
  config = loadConfig(process.env, 'cleanup');
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
const { databaseUrl, batchSize, timeoutMs } = config;
const logger = createLogger(config.logLevel);
const code = await runOnce('cleanup', timeoutMs, logger, async () => {
  const handle = createDb(databaseUrl, { max: 2 });
  try {
    return await runCleanup({
      db: handle.db,
      now: new Date(),
      batchSize,
      logger,
      budgetMs: timeoutMs,
    });
  } finally {
    await handle.close();
  }
});
// Exit even if a hung connection is still open (the timeout case).
process.exit(code);
