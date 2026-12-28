// `pnpm lint`: ESLint over the whole repository, one package at a time (scripts/lib/lint-chunks.ts
// says why), then Prettier's check. Every piece runs, so one run shows all there is to fix; the
// result is a failure if any piece failed. Each piece has its own memory limit
// (scripts/budget.ts); inside `pnpm verify` they share the lint step's.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

import { lintChunks, PACKAGE_ROOTS } from './lib/lint-chunks.ts';

const folders = Object.fromEntries(
  PACKAGE_ROOTS.map((root) => [
    root,
    readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  ]),
) as Record<(typeof PACKAGE_ROOTS)[number], string[]>;

// Under the 4 GB a step may use, so Node collects its garbage before the limit stops it.
const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=3072' };
const budgeted = (command: string[]) =>
  spawnSync(process.execPath, ['scripts/budget.ts', ...command], { stdio: 'inherit', env }).status;

const failed: string[] = [];
for (const chunk of lintChunks(folders)) {
  console.log(`▶ eslint ${chunk.label}`);
  if (budgeted(['pnpm', 'exec', 'eslint', '--max-warnings', '0', ...chunk.args]) !== 0)
    failed.push(`eslint ${chunk.label}`);
}
console.log('▶ prettier --check .');
if (budgeted(['pnpm', 'exec', 'prettier', '--check', '.']) !== 0) failed.push('prettier');

if (failed.length > 0) {
  console.error(`\n✖ lint failed: ${failed.join(', ')}`);
  process.exit(1);
}
