// TC-STA-008: workflow graph and quarantine checks (TEST-PLAN §5.3, TESTING §7).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

import { type Workflow, REQUIRED_JOBS, checkQuarantines, checkWorkflow } from './lib/workflows.ts';

const dir = '.github/workflows';
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.yml')) : [];
const errors: string[] = [];
for (const required of Object.keys(REQUIRED_JOBS)) {
  if (!files.includes(required)) errors.push(`${dir}/${required} is missing`);
}
for (const f of files)
  errors.push(...checkWorkflow(f, parse(readFileSync(join(dir, f), 'utf8')) as Workflow));

const SKIP = new Set(['node_modules', 'dist', 'coverage', '.turbo', '.cache', '.git']);
function walk(d: string): string[] {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name)) return [];
    const p = join(d, e.name);
    return e.isDirectory() ? walk(p) : /\.(test|spec)\.ts$/.test(e.name) ? [p] : [];
  });
}
const tests = walk('.').map((path) => ({ path, text: readFileSync(path, 'utf8') }));
errors.push(
  ...checkQuarantines(
    tests,
    readFileSync('docs/OPEN-QUESTIONS.md', 'utf8'),
    new Date().toISOString().slice(0, 10),
  ),
);

for (const e of errors) console.error(`error: ${e}`);
console.log(`workflows: ${files.length} files checked, ${errors.length} errors`);
process.exit(errors.length === 0 ? 0 : 1);
