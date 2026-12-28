// api entry point. Exits non-zero with variable names only if the configuration is invalid
// (TC-CFG-001) or a boot guard trips (SEC-10).
import 'reflect-metadata';

import { DekCache } from '@dotpane/crypto';
import { API_DB_TIMEOUTS, createDb, pingDb } from '@dotpane/db';
import { Redis } from 'ioredis';

import { systemClock } from './clock.ts';
import { type Config, ConfigError, loadConfig } from './config/env.ts';
import { createKeyProvider } from './config/key-provider.ts';
import { createLogger } from './logging/logger.ts';
import { createMailer } from './mail/mailer.ts';
import { API_REDIS_OPTIONS } from './redis/options.ts';

function config(): Config {
  try {
    return loadConfig(process.env);
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`${e.message}\n`);
      process.exit(1);
    }
    throw e;
  }
}

const cfg = config();
// Imported only after the configuration is valid, so a bad config fails fast and the config
// checks can run on plain Node (TC-CFG-001).
const { createApp } = await import('./app.ts');
const logger = createLogger(cfg.logLevel);
const { db, close: closeDb } = createDb(cfg.databaseUrl, {
  ...API_DB_TIMEOUTS,
  onIdleClientError: (err) => {
    logger.error({ err }, 'postgres idle client error');
  },
});
const redis = new Redis(cfg.redisUrl, API_REDIS_OPTIONS);
redis.on('error', (err: Error) => {
  logger.warn({ err: { message: err.message } }, 'redis error');
});
await redis.connect();

const keyProvider = createKeyProvider(cfg, process.env['NODE_ENV']);

const mailer = createMailer(cfg);
const api = await createApp({
  config: cfg,
  db,
  redis,
  mailer,
  clock: systemClock,
  logger,
  keyProvider,
  dekCache: new DekCache(),
  readiness: {
    postgres: () => pingDb(db),
    redis: () => redis.ping(),
    kms: () => keyProvider.health(),
    egress: async () => {
      const res = await fetch(`${cfg.egressUrl}/healthz`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) throw new Error('egress not ready');
    },
  },
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  await api.close();
  await mailer.close();
  redis.disconnect();
  await closeDb();
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

// Handlers first, so a SIGTERM during startup closes cleanly instead of killing the process.
await api.app.listen(cfg.port, '::');
