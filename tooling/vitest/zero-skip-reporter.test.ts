import { describe, expect, it } from 'vitest';

import { findZeroSkipViolations } from './zero-skip-reporter.ts';

describe('zero-skip reporter (G4)', () => {
  const pass = { project: 'security', name: 'a', state: 'passed' };

  it('accepts a fully passing guarded project', () => {
    expect(findZeroSkipViolations(['security'], ['security'], [pass])).toEqual([]);
  });

  it('flags skipped and todo (pending) tests', () => {
    const tests = [
      pass,
      { project: 'security', name: 'b', state: 'skipped' },
      { project: 'security', name: 'c', state: 'pending' },
    ];
    expect(findZeroSkipViolations(['security'], ['security'], tests)).toEqual([
      { project: 'security', problem: 'skipped', test: 'b' },
      { project: 'security', problem: 'skipped', test: 'c' },
    ]);
  });

  it('flags a guarded project that ran zero tests', () => {
    expect(findZeroSkipViolations(['security'], ['security'], [])).toEqual([
      { project: 'security', problem: 'empty' },
    ]);
  });

  it('ignores projects that were not selected, and unguarded projects', () => {
    const skippedUnit = { project: 'unit', name: 'x', state: 'skipped' };
    expect(findZeroSkipViolations(['security'], ['unit'], [skippedUnit])).toEqual([]);
  });
});
