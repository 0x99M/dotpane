// Bin for the operator desk's command (SEC-36). Runs on Node directly, with no database:
//   pnpm --filter api operator new you@example.com ~/.config/dotpane/operator.txt
import { writeFileSync } from 'node:fs';

import { runOperatorCli } from './operator-cli.ts';

process.exit(
  runOperatorCli(process.argv.slice(2), {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    // `wx`: never over a file that is there; 0600: only its owner reads it.
    writeSecret: (file, text) => {
      writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
    },
  }),
);
