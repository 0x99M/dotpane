// The memory budget of a heavy step (`scripts/budget.ts`, RAILWAY-SETUP.md §8, OQ-159). Every
// gate runs on the owner's laptop (OQ-80). A step with no limit can take all its memory, and the
// system's memory-pressure killer then stops the largest group of programs it finds, which is
// the desktop app the step was started from. So a step runs in a group of its own (a systemd
// scope) with a hard limit: over it, the step is what stops, and nothing else.

/** What a step may use unless DP_MEMORY_MAX says otherwise. */
export const DEFAULT_MEMORY_MAX = '4G';

const SIZE = /^([1-9][0-9]*)([MG])$/;

/**
 * DP_MEMORY_MAX: a size (`4G`, `3500M`) or `off` for no limit; unset is the default. Anything
 * else is a mistake, and a mistake must not quietly mean "no limit".
 */
export function memoryMax(value: string | undefined): string | null {
  if (value === undefined || value === '') return DEFAULT_MEMORY_MAX;
  if (value === 'off') return null;
  if (!SIZE.test(value))
    throw new Error(`DP_MEMORY_MAX must be a size such as 4G or 3500M, or off; got "${value}"`);
  return value;
}

export function sizeBytes(size: string): number {
  const m = SIZE.exec(size);
  if (m === null) throw new Error(`not a size: ${size}`);
  return Number(m[1]) * (m[2] === 'G' ? 1024 ** 3 : 1024 ** 2);
}

/**
 * The `systemd-run` arguments that start `command` in a scope of its own, limited to `max`. No
 * swap for it: a step that outgrows its budget stops at once instead of slowing the machine to
 * a halt first.
 */
export function scopeArgs(max: string, command: readonly string[]): string[] {
  return [
    '--user',
    '--scope',
    '--quiet',
    '--collect',
    '--property',
    `MemoryMax=${max}`,
    '--property',
    'MemorySwapMax=0',
    '--',
    ...command,
  ];
}

/** The cgroup (v2) a process is in, from its `/proc/<pid>/cgroup`; null when there is none. */
export function cgroupPath(procCgroup: string): string | null {
  for (const line of procCgroup.split('\n')) {
    if (line.startsWith('0::/')) return line.slice(3);
  }
  return null;
}

/** How many processes the kernel stopped for memory in a cgroup, from its `memory.events`. */
export function oomKills(memoryEvents: string): number {
  const m = /^oom_kill (\d+)$/m.exec(memoryEvents);
  return m === null ? 0 : Number(m[1]);
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

/** One line for the log: what a step used at its highest, of what it was allowed. */
export function peakLine(peakBytes: number, max: string, kills: number): string {
  const used = `memory: at most ${gb(peakBytes)} of ${gb(sizeBytes(max))}`;
  return kills === 0
    ? used
    : `${used}; ${String(kills)} process${kills === 1 ? '' : 'es'} stopped for going over it (raise DP_MEMORY_MAX, or lower DP_TEST_WORKERS)`;
}
