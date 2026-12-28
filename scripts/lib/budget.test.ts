// The memory limit of a heavy step (scripts/budget.ts, OQ-159).
import { describe, expect, it } from 'vitest';

import {
  cgroupPath,
  DEFAULT_MEMORY_MAX,
  memoryMax,
  oomKills,
  peakLine,
  scopeArgs,
  sizeBytes,
} from './budget.ts';

describe('the memory limit of a step', () => {
  it('is the default unless DP_MEMORY_MAX names a size, and none only for "off"', () => {
    expect(memoryMax(undefined)).toBe(DEFAULT_MEMORY_MAX);
    expect(memoryMax('')).toBe(DEFAULT_MEMORY_MAX);
    expect(memoryMax('3500M')).toBe('3500M');
    expect(memoryMax('6G')).toBe('6G');
    expect(memoryMax('off')).toBeNull();
  });

  it('refuses a value it cannot read instead of running with no limit', () => {
    for (const bad of ['0G', '4', '4g', '4GB', '-1G', 'none', 'OFF', '4G; rm', ' 4G'])
      expect(() => memoryMax(bad), bad).toThrow(/DP_MEMORY_MAX/);
  });

  it('reads a size in bytes', () => {
    expect(sizeBytes('4G')).toBe(4 * 1024 ** 3);
    expect(sizeBytes('3500M')).toBe(3500 * 1024 ** 2);
    expect(() => sizeBytes('lots')).toThrow('not a size');
  });

  it('starts the command in a scope of its own, with the limit and no swap', () => {
    expect(scopeArgs('4G', ['node', 'x.ts', '--flag'])).toEqual([
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '--property',
      'MemoryMax=4G',
      '--property',
      'MemorySwapMax=0',
      '--',
      'node',
      'x.ts',
      '--flag',
    ]);
  });

  it('finds the group a process is in', () => {
    expect(cgroupPath('0::/user.slice/user-1000.slice/run-1.scope\n')).toBe(
      '/user.slice/user-1000.slice/run-1.scope',
    );
    // cgroup v1 has no such line: there is nothing to read the figures from.
    expect(cgroupPath('12:memory:/user.slice\n11:cpu:/\n')).toBeNull();
    expect(cgroupPath('')).toBeNull();
  });

  it('counts the processes stopped for memory', () => {
    expect(oomKills('low 0\nhigh 0\nmax 12\noom 1\noom_kill 2\noom_group_kill 0\n')).toBe(2);
    expect(oomKills('low 0\nhigh 0\n')).toBe(0);
  });

  it('says what a step used, and when it went over', () => {
    expect(peakLine(2.1 * 1024 ** 3, '4G', 0)).toBe('memory: at most 2.1 GB of 4.0 GB');
    expect(peakLine(4 * 1024 ** 3, '4G', 1)).toMatch(
      /^memory: at most 4\.0 GB of 4\.0 GB; 1 process stopped for going over it/,
    );
    expect(peakLine(300 * 1024 ** 2, '300M', 3)).toMatch(/of 0\.3 GB; 3 processes stopped/);
  });
});
