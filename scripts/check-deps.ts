// TC-STA-007: fails if a runtime dependency is missing from docs/DEPENDENCIES.md.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { type PackageJson, undocumentedDependencies } from './lib/deps.ts';

const paths = ['package.json'];
for (const top of ['apps', 'packages', 'tooling']) {
  for (const name of readdirSync(top)) {
    const p = join(top, name, 'package.json');
    if (existsSync(p)) paths.push(p);
  }
}
const packages = paths.map((path) => ({
  path,
  json: JSON.parse(readFileSync(path, 'utf8')) as PackageJson,
}));
const missing = undocumentedDependencies(packages, readFileSync('docs/DEPENDENCIES.md', 'utf8'));
for (const m of missing)
  console.error(`error: runtime dependency without justification in docs/DEPENDENCIES.md: ${m}`);
console.log(
  `dependencies: ${packages.length} package.json files checked, ${missing.length} undocumented`,
);
process.exit(missing.length === 0 ? 0 : 1);
