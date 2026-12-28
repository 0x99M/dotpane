// egress entry point. Exits non-zero naming the variable (never its value) if the configuration
// is invalid or a SEC-10 boot guard trips (TC-EG-031, TC-EG-032). The configuration is checked
// before the server code is even loaded, so a refused boot does nothing else first.
import { ConfigError, type EgressConfig, loadConfig } from './config.ts';

function config(): EgressConfig {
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
const [{ buildEgress }, { createLogger }] = await Promise.all([
  import('./app.ts'),
  import('./logger.ts'),
]);
const logger = createLogger(cfg.logLevel);
const app = await buildEgress({ config: cfg, logger });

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

// Handlers first: the server logs that it is listening inside listen(), and a SIGTERM in the
// gap before handlers existed killed the process instead of closing it.
await app.listen({ port: cfg.port, host: '::' });
