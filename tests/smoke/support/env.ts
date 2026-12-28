// What the smoke suite needs from its environment (deploy.yml, smoke-weekly.yml). Missing
// values fail loudly when a case reads them, never silently skip it.

import { CLI_TOKEN, cliFetch, spawnCapture } from '../../../scripts/lib/deploy.ts';
import type { Fetch, Target } from '../../../scripts/lib/railway.ts';

export type SmokeMode = 'staging' | 'production' | 'weekly';

const mode = process.env['SMOKE_MODE'] ?? 'staging';
if (mode !== 'staging' && mode !== 'production' && mode !== 'weekly')
  throw new Error(`SMOKE_MODE must be staging, production or weekly, not "${mode}"`);
export const MODE: SmokeMode = mode;

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '')
    throw new Error(`${name} is required for smoke (${MODE})`);
  return value;
}

const origin = (name: string) => {
  const url = new URL(required(name));
  if (url.protocol !== 'https:') throw new Error(`${name} must be https`);
  return url.origin;
};

export const SMOKE = {
  /** The app origin, e.g. https://app.dotpane.com. */
  get appUrl() {
    return origin('SMOKE_APP_URL');
  },
  get usercontentUrl() {
    return origin('SMOKE_USERCONTENT_URL');
  },
  get egressUrl() {
    return origin('SMOKE_EGRESS_URL');
  },
  /** The smoke account's address (invited once, RAILWAY-SETUP.md). */
  get email() {
    return required('SMOKE_EMAIL');
  },
  /** The value bound to the smoke pane's SMOKE_TOKEN slot; harmless (sent to api.github.com). */
  get token() {
    return required('SMOKE_TOKEN');
  },
  /** Production: the smoke account's session cookie value (sealed; OQ-14). */
  get session() {
    return required('SMOKE_SESSION');
  },
  /** Staging: the Mailpit API behind basic auth (OQ-48). */
  get mailpitUrl() {
    return origin('SMOKE_MAILPIT_URL');
  },
  get mailpitAuth() {
    return `Basic ${Buffer.from(`${required('SMOKE_MAILPIT_USER')}:${required('SMOKE_MAILPIT_PASSWORD')}`).toString('base64')}`;
  },
  /**
   * TC-SMK-006: the Railway API, with the environment's project token, or through the signed-in
   * Railway CLI when SMOKE_RAILWAY_CLI=1 (`pnpm deploy:prod` from the owner's machine, OQ-80).
   */
  get railway(): { fetch: Fetch; target: Target } {
    const ids = {
      projectId: required('RAILWAY_PROJECT_ID'),
      environmentId: required('RAILWAY_ENVIRONMENT_ID'),
    };
    if (process.env['SMOKE_RAILWAY_CLI'] === '1')
      return { fetch: cliFetch(spawnCapture), target: { token: CLI_TOKEN, ...ids } };
    return { fetch, target: { token: required('RAILWAY_TOKEN'), ...ids } };
  },
};
