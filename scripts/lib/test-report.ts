// TEST-PLAN §5.6: map test results to TC-* ids, and judge each SEC-* invariant from its cases
// (T-20 security review). Pure functions over parsed report JSON.

const TC = /TC-[A-Z0-9]+-\d{3}/g;

export type Outcome = 'passed' | 'failed' | 'skipped';

export interface Result {
  title: string;
  outcome: Outcome;
}

/** Vitest's `--reporter=json` output (the Jest-compatible shape). */
export interface VitestReport {
  testResults: {
    assertionResults: { fullName: string; status: string }[];
  }[];
}

export function vitestResults(report: VitestReport): Result[] {
  return report.testResults.flatMap((file) =>
    file.assertionResults.map((a) => ({
      title: a.fullName,
      outcome: a.status === 'passed' ? 'passed' : a.status === 'failed' ? 'failed' : 'skipped',
    })),
  );
}

/** Playwright's `--reporter=json` output. */
export interface PlaywrightSuite {
  title: string;
  specs?: { title: string; tests: { projectName: string; status: string }[] }[];
  suites?: PlaywrightSuite[];
}
export interface PlaywrightReport {
  suites: PlaywrightSuite[];
}

export function playwrightResults(report: PlaywrightReport): Result[] {
  const out: Result[] = [];
  const walk = (suite: PlaywrightSuite) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests)
        out.push({
          title: `${spec.title} [${t.projectName}]`,
          // `flaky` passed on a retry; G6 runs with retries 0, so it never counts as a pass.
          outcome:
            t.status === 'expected' ? 'passed' : t.status === 'skipped' ? 'skipped' : 'failed',
        });
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites) walk(suite);
  return out;
}

export interface CaseStatus {
  passed: number;
  failed: number;
  skipped: number;
}

/** Results per TC id: a test whose title names several ids counts for each. */
export function byCase(results: readonly Result[]): Map<string, CaseStatus> {
  const out = new Map<string, CaseStatus>();
  for (const r of results)
    for (const id of new Set(r.title.match(TC) ?? [])) {
      const s = out.get(id) ?? { passed: 0, failed: 0, skipped: 0 };
      s[r.outcome] += 1;
      out.set(id, s);
    }
  return out;
}

export type Verdict = 'pass' | 'fail' | 'not run' | 'pending (staging)';

/** Layers that only run against a deployed environment (TEST-PLAN §2). */
const DEPLOYED = new Set(['smoke', 'drill']);

export function caseVerdict(status: CaseStatus | undefined, layer: string | undefined): Verdict {
  if (status === undefined || status.passed + status.failed === 0)
    return layer !== undefined && DEPLOYED.has(layer) ? 'pending (staging)' : 'not run';
  return status.failed > 0 ? 'fail' : 'pass';
}

export interface InvariantReview {
  id: string;
  cases: { id: string; verdict: Verdict }[];
  verdict: Verdict;
}

/**
 * An invariant passes when every mapped case ran and passed. A failure outranks a case that
 * didn't run, which outranks a deployed-only case still pending.
 */
export function reviewInvariants(
  trace: Map<string, string[]>,
  ids: readonly string[],
  statuses: Map<string, CaseStatus>,
  layers: Map<string, string>,
): InvariantReview[] {
  return ids.map((id) => {
    const cases = (trace.get(id) ?? []).map((tc) => ({
      id: tc,
      verdict: caseVerdict(statuses.get(tc), layers.get(tc)),
    }));
    const verdicts = new Set(cases.map((c) => c.verdict));
    const verdict: Verdict = verdicts.has('fail')
      ? 'fail'
      : cases.length === 0 || verdicts.has('not run')
        ? 'not run'
        : verdicts.has('pending (staging)')
          ? 'pending (staging)'
          : 'pass';
    return { id, cases, verdict };
  });
}
