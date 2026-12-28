// TC-DB-006: fails if a migration .sql file from the latest release tag was edited or deleted.
// The journal and snapshots legitimately grow, so only SQL files are compared.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { changedReleasedMigrations } from './lib/migrations.ts';

const DIR = 'packages/db/migrations';
const tag = spawnSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], {
  encoding: 'utf8',
});
if (tag.status !== 0) {
  console.log('migrations: no release tag yet, nothing is frozen (OQ-25)');
  process.exit(0);
}
const ref = tag.stdout.trim();
const listed = spawnSync('git', ['ls-tree', '-r', '--name-only', ref, DIR], { encoding: 'utf8' })
  .stdout.split('\n')
  .filter((p) => p.endsWith('.sql'));
const released = new Map(
  listed.map((p) => [p, spawnSync('git', ['show', `${ref}:${p}`], { encoding: 'utf8' }).stdout]),
);
const current = new Map(
  readdirSync(DIR)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => [join(DIR, f), readFileSync(join(DIR, f), 'utf8')]),
);
const changed = changedReleasedMigrations(released, current);
for (const p of changed)
  console.error(
    `error: ${p} was released in ${ref} and must not change; add a new migration instead`,
  );
console.log(`migrations: ${released.size} released in ${ref}, ${changed.length} changed`);
process.exit(changed.length === 0 ? 0 : 1);
