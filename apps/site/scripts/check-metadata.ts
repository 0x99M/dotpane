// `pnpm --filter @dotpane/site check:metadata [dir=dist]`: SITE.md §7 rules over the build.
// SITE_MODE and the PADDLE_* variables must be the ones the build was made with.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { checkBuild, type BuiltFile } from '../src/checks/metadata.ts';
import { PADDLE } from '../src/lib/paddle.ts';
import { parseMode } from '../src/lib/site.ts';
import { MOVED } from '../src/server/static.ts';

const TEXT = /\.(html|xml|txt)$/;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

const root = process.argv[2] ?? 'dist';
const mode = parseMode(process.env['SITE_MODE']);
const files: BuiltFile[] = walk(root).map((path) => {
  const file = relative(root, path).split(sep).join('/');
  return { file, content: TEXT.test(file) ? readFileSync(path, 'utf8') : '' };
});

const paddle = PADDLE !== undefined;
const errors = await checkBuild(files, mode, new Date().toISOString().slice(0, 10), {
  paddle,
  moved: MOVED,
});
for (const e of errors) console.error(`error: ${e}`);
const pages = files.filter((f) => f.file.endsWith('.html')).length;
console.log(
  `check:metadata (${mode}, Paddle ${PADDLE?.env ?? 'off'}): ${pages} pages, ${errors.length} errors`,
);
process.exit(errors.length === 0 ? 0 : 1);
