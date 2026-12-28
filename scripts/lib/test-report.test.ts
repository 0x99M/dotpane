// scripts/test-report.ts (TEST-PLAN §5.6): reports → TC ids → SEC-* verdicts.
import { describe, expect, it } from 'vitest';

import {
  byCase,
  caseVerdict,
  playwrightResults,
  reviewInvariants,
  vitestResults,
} from './test-report.ts';

describe('test report', () => {
  it('reads Vitest JSON; skipped, todo and pending are not passes', () => {
    const results = vitestResults({
      testResults: [
        {
          assertionResults: [
            { fullName: 'a TC-EG-001 ok', status: 'passed' },
            { fullName: 'b TC-EG-002 broke', status: 'failed' },
            { fullName: 'c TC-EG-003', status: 'skipped' },
            { fullName: 'd TC-EG-004', status: 'todo' },
          ],
        },
      ],
    });
    expect(results.map((r) => r.outcome)).toEqual(['passed', 'failed', 'skipped', 'skipped']);
  });

  it('reads Playwright JSON from nested suites; flaky counts as failed', () => {
    const results = playwrightResults({
      suites: [
        {
          title: 'hostile.spec.ts',
          specs: [
            { title: 'TC-HP-001 x', tests: [{ projectName: 'chromium', status: 'expected' }] },
          ],
          suites: [
            {
              title: 'inner',
              specs: [
                {
                  title: 'TC-HP-002 y',
                  tests: [
                    { projectName: 'firefox', status: 'flaky' },
                    { projectName: 'webkit', status: 'skipped' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(results).toEqual([
      { title: 'TC-HP-001 x [chromium]', outcome: 'passed' },
      { title: 'TC-HP-002 y [firefox]', outcome: 'failed' },
      { title: 'TC-HP-002 y [webkit]', outcome: 'skipped' },
    ]);
  });

  it('counts a test for every id in its title', () => {
    const cases = byCase([
      { title: 'TC-RT-009 and TC-RT-010 together', outcome: 'passed' },
      { title: 'TC-RT-009 again', outcome: 'failed' },
    ]);
    expect(cases.get('TC-RT-009')).toEqual({ passed: 1, failed: 1, skipped: 0 });
    expect(cases.get('TC-RT-010')).toEqual({ passed: 1, failed: 0, skipped: 0 });
  });

  it('a case that never ran is "not run", or pending when it needs a deployment', () => {
    expect(caseVerdict(undefined, 'sec-int')).toBe('not run');
    expect(caseVerdict({ passed: 0, failed: 0, skipped: 3 }, 'unit')).toBe('not run');
    expect(caseVerdict(undefined, 'smoke')).toBe('pending (staging)');
    expect(caseVerdict({ passed: 2, failed: 0, skipped: 0 }, 'unit')).toBe('pass');
    expect(caseVerdict({ passed: 2, failed: 1, skipped: 0 }, 'unit')).toBe('fail');
  });

  it('judges each invariant: fail > not run > pending > pass', () => {
    const trace = new Map([
      ['SEC-01', ['TC-A-001', 'TC-A-002']],
      ['SEC-02', ['TC-A-001', 'TC-SMK-001']],
      ['SEC-03', ['TC-A-001', 'TC-A-003']],
      ['SEC-04', ['TC-A-004', 'TC-A-003']],
    ]);
    const statuses = new Map([
      ['TC-A-001', { passed: 1, failed: 0, skipped: 0 }],
      ['TC-A-002', { passed: 1, failed: 0, skipped: 0 }],
      ['TC-A-004', { passed: 0, failed: 1, skipped: 0 }],
    ]);
    const layers = new Map([['TC-SMK-001', 'smoke']]);
    const review = reviewInvariants(
      trace,
      ['SEC-01', 'SEC-02', 'SEC-03', 'SEC-04', 'SEC-05'],
      statuses,
      layers,
    );
    expect(review.map((r) => [r.id, r.verdict])).toEqual([
      ['SEC-01', 'pass'],
      ['SEC-02', 'pending (staging)'],
      ['SEC-03', 'not run'],
      ['SEC-04', 'fail'],
      ['SEC-05', 'not run'],
    ]);
  });
});
