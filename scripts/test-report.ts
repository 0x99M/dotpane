// TEST-PLAN §5.6: results per TC-* area, or (`--sec`) the SEC-* review of T-20.
//   node scripts/test-report.ts [--sec] <vitest or playwright JSON report>…
// Vitest: `--reporter=json --outputFile=…`; Playwright: `--reporter=json` with
// PLAYWRIGHT_JSON_OUTPUT_FILE. Prints Markdown.
import { readFileSync } from 'node:fs';

import {
  byCase,
  type PlaywrightReport,
  playwrightResults,
  type Result,
  reviewInvariants,
  type VitestReport,
  vitestResults,
} from './lib/test-report.ts';
import { parseCatalogue, parseTrace, secIds } from './lib/traceability.ts';

const args = process.argv.slice(2);
const sec = args.includes('--sec');
const files = args.filter((a) => a !== '--sec');
if (files.length === 0) {
  console.error('usage: node scripts/test-report.ts [--sec] <report.json>…');
  process.exit(2);
}

const results: Result[] = files.flatMap((file) => {
  const json = JSON.parse(readFileSync(file, 'utf8')) as Partial<VitestReport & PlaywrightReport>;
  if (Array.isArray(json.testResults)) return vitestResults(json as VitestReport);
  if (Array.isArray(json.suites)) return playwrightResults(json as PlaywrightReport);
  throw new Error(`${file}: neither a Vitest nor a Playwright JSON report`);
});
const statuses = byCase(results);
const plan = readFileSync('docs/TEST-PLAN.md', 'utf8');
const { cases } = parseCatalogue(plan);

if (sec) {
  const review = reviewInvariants(
    parseTrace(plan),
    secIds(readFileSync('docs/TDD.md', 'utf8')),
    statuses,
    cases,
  );
  console.log('| Invariant | Verdict | Cases (✓ pass, ✗ fail, ? not run, ⏳ needs staging) |');
  console.log('| --- | --- | --- |');
  const mark = { pass: '✓', fail: '✗', 'not run': '?', 'pending (staging)': '⏳' } as const;
  for (const r of review)
    console.log(
      `| ${r.id} | ${r.verdict} | ${r.cases.map((c) => `${c.id} ${mark[c.verdict]}`).join(', ')} |`,
    );
  process.exitCode = review.some((r) => r.verdict === 'fail' || r.verdict === 'not run') ? 1 : 0;
} else {
  const areas = new Map<string, { pass: number; fail: number; notRun: number }>();
  for (const id of cases.keys()) {
    const area = /^TC-([A-Z0-9]+)-/.exec(id)?.[1] ?? '?';
    const a = areas.get(area) ?? { pass: 0, fail: 0, notRun: 0 };
    const s = statuses.get(id);
    if (s === undefined || s.passed + s.failed === 0) a.notRun += 1;
    else if (s.failed > 0) a.fail += 1;
    else a.pass += 1;
    areas.set(area, a);
  }
  console.log('| Area | Pass | Fail | Not run |');
  console.log('| --- | --- | --- | --- |');
  for (const [area, a] of [...areas].sort())
    console.log(`| ${area} | ${String(a.pass)} | ${String(a.fail)} | ${String(a.notRun)} |`);
}
