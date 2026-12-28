// G6 allows no skipped tests (TEST-PLAN §5.3): the run fails if any test was skipped, or none ran.
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

export default class ZeroSkipReporter implements Reporter {
  readonly #skipped: string[] = [];
  #ran = 0;

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status === 'skipped') this.#skipped.push(test.titlePath().join(' › '));
    else this.#ran += 1;
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- Playwright's signature is async
  async onEnd(result: FullResult): Promise<{ status?: FullResult['status'] } | undefined> {
    // `playwright test --list` runs no tests: nothing to judge.
    if (process.argv.includes('--list')) return undefined;
    if (this.#skipped.length > 0) {
      console.error(
        `G6: ${String(this.#skipped.length)} skipped test(s):\n  ${this.#skipped.join('\n  ')}`,
      );
      return { status: 'failed' };
    }
    if (this.#ran === 0) {
      console.error('G6: no tests ran');
      return { status: 'failed' };
    }
    return result.status === 'passed' ? undefined : { status: result.status };
  }
}
