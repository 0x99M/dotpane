// TC-STA-004: fails if any FR-*/SEC-*/SITE-* is unmapped or the plan is inconsistent (TEST-PLAN §4.5).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { checkTraceability } from './lib/traceability.ts';
import { IMPLEMENTED_AREAS } from './traceability.config.ts';

const SKIP = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.turbo',
  '.cache',
  '.git',
  '.vitest-reports',
  '.next',
]);

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name)) return [];
    const path = join(dir, e.name);
    if (e.isDirectory()) return testFiles(path);
    return /\.(test|spec)\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const read = (p: string) => readFileSync(p, 'utf8');
const result = checkTraceability({
  prd: read('docs/PRD.md'),
  tdd: read('docs/TDD.md'),
  plan: read('docs/TEST-PLAN.md'),
  site: read('docs/SITE.md'),
  testSources: testFiles('.').map(read).join('\n'),
  implementedAreas: IMPLEMENTED_AREAS,
});

for (const w of result.warnings) console.warn(`warning: ${w}`);
for (const e of result.errors) console.error(`error: ${e}`);
const { cases, securityCases, fr, sec } = result.stats;
console.log(
  `traceability: ${cases} cases (${securityCases} security), ${fr} FR, ${sec} SEC, ${result.errors.length} errors`,
);
process.exit(result.errors.length === 0 ? 0 : 1);
