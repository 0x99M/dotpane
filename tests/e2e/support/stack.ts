// Operations on the running compose e2e stack, for test setup only.
import { execFileSync } from 'node:child_process';

const compose = (...args: string[]) =>
  execFileSync('docker', ['compose', '--profile', 'e2e', ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  });

/** FR-01.3: invite an address with the real invite CLI (TEST-PLAN P-E2E). */
export function invite(email: string): void {
  compose('exec', '-T', 'api', 'node', 'apps/api/dist/cli/invite.js', 'add', email);
}

/** FR-12.7: give an address a plan with the real plan CLI; 'free' removes any grant. */
export function setPlan(email: string, plan: 'free' | 'pro' | 'max' | 'ultra'): void {
  const args = plan === 'free' ? ['revoke', email] : ['grant', email, plan];
  compose('exec', '-T', 'api', 'node', 'apps/api/dist/cli/plan.js', ...args);
}

/** LR-51: the owner approves a listing's version with the real market CLI. */
export function approveListing(listingId: string, version: number): void {
  compose(
    'exec',
    '-T',
    'api',
    'node',
    'apps/api/dist/cli/market.js',
    'approve',
    listingId,
    String(version),
  );
}

/** FR-21.7: the owner approves a pane for the public canvas with the real wall CLI. */
export function approveWallPane(id: string): void {
  compose('exec', '-T', 'api', 'node', 'apps/api/dist/cli/wall.js', 'approve', id);
}

/** FR-21.7: today's wall is drawn again on the next visit, with what is public now. */
export function redrawWall(): void {
  compose('exec', '-T', 'api', 'node', 'apps/api/dist/cli/wall.js', 'redraw');
}

/**
 * Every browser in the suite reaches the api from the same address (the Docker gateway), so
 * the per-IP magic-link limit would lock the suite out after a few sign-ins. Clears only the
 * per-IP buckets; the per-email limit stays (TC-E2E-003 exercises it). OQ-74.
 */
export function clearIpSignInLimits(): void {
  compose(
    'exec',
    '-T',
    'redis',
    'redis-cli',
    'EVAL',
    "for _, k in ipairs(redis.call('KEYS', 'rl:magic-ip:*')) do redis.call('DEL', k) end return 0",
    '0',
  );
}
