// TESTING §1.2 / §6 G4: the security suite must be 100% passing with zero skipped tests.
// This reporter fails the run when a guarded project skips or todos a test, or runs none.
import type { Reporter, TestModule, TestRunEndReason, Vitest } from 'vitest/node';

export interface ZeroSkipOptions {
  projects: readonly string[];
}

export interface ZeroSkipFinding {
  project: string;
  problem: 'skipped' | 'empty';
  test?: string;
}

/** Pure check, exported for unit tests. */
export function findZeroSkipViolations(
  guarded: readonly string[],
  selectedProjects: readonly string[],
  tests: readonly { project: string; name: string; state: string }[],
): ZeroSkipFinding[] {
  const out: ZeroSkipFinding[] = [];
  for (const project of guarded) {
    if (!selectedProjects.includes(project)) continue;
    const mine = tests.filter((t) => t.project === project);
    if (mine.length === 0) out.push({ project, problem: 'empty' });
    for (const t of mine) {
      if (t.state === 'skipped' || t.state === 'pending')
        out.push({ project, problem: 'skipped', test: t.name });
    }
  }
  return out;
}

export class ZeroSkipReporter implements Reporter {
  private ctx: Vitest | undefined;
  private readonly options: ZeroSkipOptions;

  constructor(options: ZeroSkipOptions) {
    this.options = options;
  }

  onInit(ctx: Vitest): void {
    this.ctx = ctx;
  }

  onTestRunEnd(
    testModules: readonly TestModule[],
    _errors: unknown,
    reason: TestRunEndReason,
  ): void {
    if (reason === 'interrupted' || this.ctx === undefined) return;
    const selected = this.ctx.projects.map((p) => p.name);
    const tests = testModules.flatMap((m) =>
      [...m.children.allTests()].map((t) => ({
        project: m.project.name,
        name: t.fullName,
        state: t.result().state,
      })),
    );
    const findings = findZeroSkipViolations(this.options.projects, selected, tests);
    if (findings.length === 0) return;
    for (const f of findings) {
      const what = f.problem === 'empty' ? 'ran zero tests' : `skipped "${f.test ?? ''}"`;
      console.error(
        `[zero-skip] project "${f.project}" ${what}. Security tests may never be skipped (TESTING §1.2).`,
      );
    }
    process.exitCode = 1;
  }
}
