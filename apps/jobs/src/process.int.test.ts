// TC-JOB-004 (FR-11.2): the entry points as processes, in the cases that need no database: a hung
// connection hits the (lowered) timeout, and a bad configuration exits at once. The "exits 0 when
// done" half is in jobs.int.test.ts, against a real Postgres and Redis.
import { spawn } from 'node:child_process';
import { createServer, type Server, type Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

export function runBin(name: string, env: Record<string, string>, killAfterMs = 30_000) {
  const bin = fileURLToPath(new URL(`./bin/${name}.ts`, import.meta.url));
  return new Promise<{ code: number | null; out: string; ms: number }>((resolve, reject) => {
    const started = Date.now();
    const child = spawn(process.execPath, ['--conditions=@dotpane/source', bin], {
      env: { PATH: process.env['PATH'] ?? '', NODE_ENV: 'test', ...env },
    });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(() => child.kill('SIGKILL'), killAfterMs);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, ms: Date.now() - started });
    });
  });
}

describe('TC-JOB-004 run once and exit', () => {
  it('a hung database: exits non-zero at the (lowered) timeout', async () => {
    // Accepts connections and never answers, like a stuck network path.
    const sockets: Socket[] = [];
    const server: Server = createServer((s) => sockets.push(s));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const result = await runBin('cleanup', {
        DATABASE_URL: `postgres://u:p@127.0.0.1:${String(port)}/x`,
        JOB_TIMEOUT_MS: '1000',
      });
      expect(result.code).toBe(2);
      expect(result.out).toContain('"msg":"job timed out"');
      // LR-05: what tells the lowered limit from the default (minutes) apart, not how fast this
      // machine starts a process: it took 10.4 s once on a busy machine.
      expect(result.ms).toBeLessThan(60_000);
    } finally {
      for (const s of sockets) s.destroy();
      server.close();
    }
  });

  it('a bad configuration exits 1 and names the variable, not its value', async () => {
    const result = await runBin('rollup', { DATABASE_URL: 'postgres://u:hunter2@h/x' });
    expect(result.code).toBe(1);
    expect(result.out).toContain('REDIS_URL is required');
    expect(result.out).not.toContain('hunter2');
  });
});
