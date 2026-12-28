// `node scripts/budget.ts <command> [args…]`: runs a command in a memory-limited group of its own
// (scripts/lib/budget.ts has the reasons) and says afterwards how much it used at its highest.
// `pnpm verify` and `pnpm deploy:prod` run every heavy step through it. DP_MEMORY_MAX sets the
// limit (default 4G; `off` for none). Where there is no systemd user session (another system, a
// container) the command runs as it is, with a line saying so.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { cgroupPath, memoryMax, oomKills, peakLine, scopeArgs } from './lib/budget.ts';

const INNER = '--inside-the-scope';
const [first, ...rest] = process.argv.slice(2);
const inner = first === INNER;
const command = inner ? rest : first === undefined ? [] : [first, ...rest];
const [program, ...args] = command;
if (program === undefined) {
  console.error('usage: node scripts/budget.ts <command> [args…]');
  process.exit(2);
}

/** Runs the command and ends with its result (128 + n for a signal, as a shell does). */
const runHere = (after?: () => void): void => {
  const child = spawn(program, args, { stdio: 'inherit' });
  // Ctrl-C reaches the child by itself (same terminal); this script waits for it to finish.
  process.on('SIGINT', () => undefined);
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  child.on('error', (e) => {
    console.error(`budget: ${program}: ${e.message}`);
    process.exit(127);
  });
  child.on('exit', (code, signal) => {
    after?.();
    process.exit(code ?? (signal === 'SIGKILL' ? 137 : 143));
  });
};

let max: string | null;
try {
  max = memoryMax(process.env['DP_MEMORY_MAX']);
} catch (e) {
  console.error(`budget: ${(e as Error).message}`);
  process.exit(2);
}

if (inner && max !== null) {
  const limit = max;
  runHere(() => {
    try {
      const group = cgroupPath(readFileSync('/proc/self/cgroup', 'utf8'));
      if (group === null) return;
      const read = (file: string) => readFileSync(`/sys/fs/cgroup${group}/${file}`, 'utf8');
      console.log(
        `  ${peakLine(Number(read('memory.peak').trim()), limit, oomKills(read('memory.events')))}`,
      );
    } catch {
      // No figures to read (an older kernel): the limit held all the same.
    }
  });
} else if (max === null || process.env['DP_IN_BUDGET'] === '1') {
  // No limit asked for, or already inside a budgeted step: that step's limit covers this one.
  runHere();
} else if (
  process.platform !== 'linux' ||
  spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', 'true'], {
    stdio: 'ignore',
  }).status !== 0
) {
  console.log('  memory: no limit (no systemd user session to set one in)');
  runHere();
} else {
  const child = spawn(
    'systemd-run',
    scopeArgs(max, [process.execPath, import.meta.filename, INNER, program, ...args]),
    { stdio: 'inherit', env: { ...process.env, DP_IN_BUDGET: '1' } },
  );
  process.on('SIGINT', () => undefined);
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  child.on('error', (e) => {
    console.error(`budget: systemd-run: ${e.message}`);
    process.exit(127);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal === 'SIGKILL' ? 137 : 143)));
}
