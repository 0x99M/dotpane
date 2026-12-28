// `pnpm start:rollup` (Railway cron `5 * * * *`). Runs once and exits (TDD §18).
import { createDb } from '@dotpane/db';
import { Redis } from 'ioredis';

import { ConfigError, loadConfig } from '../config.ts';
import { createLogger } from '../logger.ts';
import { runRollup } from '../rollup.ts';
import { runOnce } from '../run.ts';

let config;
try {
  config = loadConfig(process.env, 'rollup');
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
const { databaseUrl, redisUrl, timeoutMs } = config;
const logger = createLogger(config.logLevel);
const code = await runOnce('rollup', timeoutMs, logger, async () => {
  const handle = createDb(databaseUrl, { max: 2 });
  // LR-47: a Redis that stops answering fails the run instead of hanging it.
  const redis = new Redis(redisUrl ?? '', {
    maxRetriesPerRequest: 2,
    lazyConnect: true,
    commandTimeout: 5000,
    connectTimeout: 5000,
  });
  try {
    await redis.connect();
    return await runRollup({ db: handle.db, redis, now: new Date() });
  } finally {
    redis.disconnect();
    await handle.close();
  }
});
process.exit(code);
