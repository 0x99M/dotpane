// Node-only start-up check, loaded from instrumentation.ts: refuse to boot with an invalid
// environment (TDD §14).
import { ConfigError, config } from '../config.ts';

try {
  config();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exit(1);
}
