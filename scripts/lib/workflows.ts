// TC-STA-008: gates can't be bypassed (TEST-PLAN §5.3). Pure checks over parsed workflow YAML.

export interface Step {
  run?: string;
  'continue-on-error'?: unknown;
}
export interface Job {
  needs?: string | string[];
  'continue-on-error'?: unknown;
  steps?: Step[];
}
export interface Workflow {
  jobs?: Record<string, Job>;
}

/** Jobs required on every workflow file named here (TEST-PLAN §5.2–5.3). */
export const REQUIRED_JOBS: Record<string, readonly string[]> = {
  'ci.yml': ['static', 'unit', 'integration', 'security', 'coverage'],
};

/** In deploy.yml, each deploy job must (transitively) need these jobs. */
export const DEPLOY_PREREQUISITES: Record<string, readonly string[]> = {
  'deploy-staging': ['gates', 'build'],
  'deploy-production': ['gates', 'build', 'load', 'smoke-staging'],
};

const BYPASS = [
  /\|\|\s*true\b/,
  /\|\|\s*exit\s+0\b/,
  /\bset\s+\+e\b/,
  /--passWithNoTests\b.*--project[ =]security/,
];

function needsOf(job: Job | undefined): string[] {
  if (job?.needs === undefined) return [];
  return Array.isArray(job.needs) ? job.needs : [job.needs];
}

export function transitiveNeeds(
  jobs: Record<string, Job>,
  name: string,
  seen = new Set<string>(),
): Set<string> {
  for (const dep of needsOf(jobs[name])) {
    if (!seen.has(dep)) {
      seen.add(dep);
      transitiveNeeds(jobs, dep, seen);
    }
  }
  return seen;
}

export function checkWorkflow(file: string, wf: Workflow): string[] {
  const errors: string[] = [];
  const jobs = wf.jobs ?? {};
  for (const name of REQUIRED_JOBS[file] ?? []) {
    if (!(name in jobs)) errors.push(`${file}: required gate job "${name}" is missing`);
  }
  for (const [name, job] of Object.entries(jobs)) {
    if (job['continue-on-error'] !== undefined && job['continue-on-error'] !== false) {
      errors.push(`${file}: job "${name}" sets continue-on-error`);
    }
    for (const [i, step] of (job.steps ?? []).entries()) {
      if (step['continue-on-error'] !== undefined && step['continue-on-error'] !== false) {
        errors.push(`${file}: job "${name}" step ${i + 1} sets continue-on-error`);
      }
      for (const re of BYPASS) {
        if (step.run !== undefined && re.test(step.run)) {
          errors.push(`${file}: job "${name}" step ${i + 1} masks failures (${re.source})`);
        }
      }
    }
  }
  if (file === 'deploy.yml') {
    for (const [job, prereqs] of Object.entries(DEPLOY_PREREQUISITES)) {
      if (!(job in jobs)) {
        errors.push(`deploy.yml: job "${job}" is missing`);
        continue;
      }
      const needs = transitiveNeeds(jobs, job);
      for (const p of prereqs)
        if (!needs.has(p)) errors.push(`deploy.yml: "${job}" does not need "${p}"`);
    }
  }
  return errors;
}

/** TESTING §7: quarantine only non-security E2E, max 7 days, with an OPEN-QUESTIONS entry. */
export function checkQuarantines(
  tests: readonly { path: string; text: string }[],
  openQuestions: string,
  today: string,
): string[] {
  const errors: string[] = [];
  for (const { path, text } of tests) {
    if (!text.includes('@quarantine')) continue;
    if (path.endsWith('.sec.test.ts') || path.includes('tests/e2e/security/')) {
      errors.push(`${path}: security tests can never be quarantined`);
      continue;
    }
    const entry = new RegExp(
      `quarantine: ${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} until (\\d{4}-\\d{2}-\\d{2})`,
    ).exec(openQuestions);
    if (entry?.[1] === undefined)
      errors.push(`${path}: @quarantine without "quarantine: ${path} until YYYY-MM-DD"`);
    else if (entry[1] < today) errors.push(`${path}: quarantine expired on ${entry[1]}`);
  }
  return errors;
}
