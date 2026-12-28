import { describe, expect, it } from 'vitest';

import { checkQuarantines, checkWorkflow } from './workflows.ts';

const ci = {
  jobs: { static: {}, unit: {}, integration: {}, security: {}, coverage: { needs: ['unit'] } },
};

describe('workflow gate checks (TC-STA-008)', () => {
  it('accepts a complete ci.yml', () => {
    expect(checkWorkflow('ci.yml', ci)).toEqual([]);
  });

  it('requires every gate job in ci.yml', () => {
    const jobs = Object.fromEntries(
      Object.entries(ci.jobs).filter(([name]) => name !== 'security'),
    );
    expect(checkWorkflow('ci.yml', { jobs })).toEqual([
      'ci.yml: required gate job "security" is missing',
    ]);
  });

  it('rejects continue-on-error on jobs and steps', () => {
    const wf = {
      jobs: {
        ...ci.jobs,
        unit: {
          'continue-on-error': true,
          steps: [{ run: 'x', 'continue-on-error': '${{ true }}' }],
        },
      },
    };
    expect(checkWorkflow('ci.yml', wf)).toEqual([
      'ci.yml: job "unit" sets continue-on-error',
      'ci.yml: job "unit" step 1 sets continue-on-error',
    ]);
  });

  it.each(['pnpm test || true', 'pnpm test || exit 0', 'set +e\npnpm test'])(
    'rejects masked failures: %s',
    (run) => {
      const wf = { jobs: { ...ci.jobs, unit: { steps: [{ run }] } } };
      expect(checkWorkflow('ci.yml', wf)).toHaveLength(1);
    },
  );

  it('requires deploy jobs to transitively need every gate', () => {
    const deploy = {
      jobs: {
        gates: {},
        build: { needs: 'gates' },
        load: { needs: 'build' },
        'deploy-staging': { needs: 'build' },
        'smoke-staging': { needs: 'deploy-staging' },
        'deploy-production': { needs: ['smoke-staging'] },
      },
    };
    expect(checkWorkflow('deploy.yml', deploy)).toEqual([
      'deploy.yml: "deploy-production" does not need "load"',
    ]);
  });
});

describe('quarantine policy (TESTING §7)', () => {
  // Built in pieces so this file itself never contains the tag the checker scans for.
  const tag = ['@', 'quarantine'].join('');
  const t = (path: string) => ({ path, text: `test('x ${tag}', () => {})` });

  it('never allows quarantining security tests', () => {
    expect(checkQuarantines([t('apps/api/src/proxy.sec.test.ts')], '', '2026-11-07')).toHaveLength(
      1,
    );
  });

  it('needs an unexpired OPEN-QUESTIONS entry', () => {
    const path = 'tests/e2e/journeys/canvas.spec.ts';
    expect(checkQuarantines([t(path)], '', '2026-11-07')).toHaveLength(1);
    expect(
      checkQuarantines([t(path)], `quarantine: ${path} until 2026-11-10`, '2026-11-07'),
    ).toEqual([]);
    expect(
      checkQuarantines([t(path)], `quarantine: ${path} until 2026-11-01`, '2026-11-07'),
    ).toEqual([`${path}: quarantine expired on 2026-11-01`]);
  });
});
