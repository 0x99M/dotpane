// TC-EG-031 (SEC-10) and TC-EG-032 (SEC-14): the real entry point refuses to start with test
// switches outside NODE_ENV=test or with a weak shared secret, and names only the variable.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { testKey } from './testing/harness.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));
const SECRET = testKey('boot');
const ALLOW = 'upstream.mock.dotpane.com=10.77.66.55:8443';
const CA_FILE = '/run/dotpane-test-ca-91f2.pem';

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

/**
 * Runs main.ts with exactly `env`. Sends SIGTERM as soon as stdout contains `stopWhen`, or after
 * `aliveMs` if the process is still running then.
 */
function boot(
  env: Record<string, string | undefined>,
  { aliveMs = 10_000, stopWhen }: { aliveMs?: number; stopWhen?: string } = {},
): Promise<Run> {
  const clean: Record<string, string> = { PATH: process.env['PATH'] ?? '' };
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v;
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--conditions=@dotpane/source', MAIN], { env: clean });
    let stdout = '';
    let stderr = '';
    let stopped = false;
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
      if (!stopped && stopWhen !== undefined && stdout.includes(stopWhen)) {
        stopped = true; // one SIGTERM: a second one would hit the default handler and kill it
        child.kill('SIGTERM');
      }
    });
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => child.kill('SIGTERM'), aliveMs);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, ms: Date.now() - started });
    });
  });
}

const base = { NODE_ENV: 'test', PORT: '0', EGRESS_SHARED_SECRET: SECRET, LOG_LEVEL: 'info' };

describe('egress boot guards', () => {
  it('TC-EG-031 test switches outside NODE_ENV=test stop the boot within 5 s', async () => {
    const cases = ['production', 'development'].flatMap((NODE_ENV) => [
      { NODE_ENV, name: 'EGRESS_TEST_ALLOW_HOSTS', value: ALLOW },
      { NODE_ENV, name: 'EGRESS_TEST_CA_FILE', value: CA_FILE },
    ]);
    // One boot at a time: four Node processes starting together on a loaded machine measured
    // each other's startup, not the guard. Each boot must still stop within 5 s on its own.
    const runs: Run[] = [];
    for (const c of cases)
      runs.push(await boot({ ...base, NODE_ENV: c.NODE_ENV, [c.name]: c.value }));
    runs.forEach((r, i) => {
      const c = cases[i];
      if (c === undefined) throw new Error('setup');
      expect(r.code, `${c.NODE_ENV} ${c.name}`).not.toBe(0);
      expect(r.code).not.toBeNull(); // exited by itself, not killed
      expect(r.ms).toBeLessThan(5000);
      expect(r.stderr).toContain(`${c.name} is only allowed when NODE_ENV=test`);
      expect(r.stderr + r.stdout).not.toContain(c.value);
      expect(r.stderr + r.stdout).not.toContain(SECRET);
    });
  });

  it('TC-EG-031 control: the same switches in NODE_ENV=test boot and serve', async () => {
    // Stopped once it listens, not after a fixed window that a slow start could miss.
    const r = await boot(
      { ...base, EGRESS_TEST_ALLOW_HOSTS: ALLOW },
      { aliveMs: 25_000, stopWhen: 'Server listening' },
    );
    expect(r.code).toBe(0); // stopped by SIGTERM after listening
    expect(r.stdout).toContain('Server listening');
  });

  it('TC-EG-032 a missing, short or non-hex shared secret stops the boot', async () => {
    const values = [undefined, 'ab'.repeat(31), `${'ab'.repeat(31)}zz`];
    const runs = await Promise.all(values.map((v) => boot({ ...base, EGRESS_SHARED_SECRET: v })));
    expect(runs.map((r) => r.code !== 0 && r.code !== null)).toEqual([true, true, true]);
    expect(runs[0]?.stderr).toContain('EGRESS_SHARED_SECRET is required');
    expect(runs[1]?.stderr).toContain('EGRESS_SHARED_SECRET is invalid');
    expect(runs[2]?.stderr).toContain('EGRESS_SHARED_SECRET is invalid');
    expect(runs[1]?.stderr).not.toContain(values[1]);
    expect(runs[2]?.stderr).not.toContain(values[2]);
  });
});
