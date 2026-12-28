// usercontent entry point. Exits non-zero naming the variable (never its value) if the
// configuration is invalid or the SEC-08 same-site guard trips (TC-CFG-003).
import { readRuntimeAssets } from '@dotpane/sdk';

import { buildUsercontent } from './app.ts';
import { ConfigError, loadConfig, type UsercontentConfig } from './config.ts';
import { createLogger } from './logger.ts';
import { readPreviousRuntime } from './previous-runtime.ts';

function config(): UsercontentConfig {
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
const logger = createLogger(cfg.logLevel);
const assets = readRuntimeAssets();
const previous = readPreviousRuntime();
const app = buildUsercontent({ config: cfg, logger, assets, previous });
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: cfg.port, host: '::' });
logger.info({ buildId: assets.buildId, previousBuildId: previous?.buildId }, 'runtime ready');
