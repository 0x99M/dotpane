// Bin for the public canvas's review desk (FR-21.7). Runs on Node directly:
//   pnpm --filter api wall pending
// In production: `railway run --service api --environment production pnpm --filter api wall …`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { createDb } from '@dotpane/db';

import { loadConfig } from '../config/env.ts';
import { createMailer, type Mailer } from '../mail/mailer.ts';
import { runWallCli } from './wall-cli.ts';

const url = process.env['DATABASE_URL'];
if (url === undefined || url === '') {
  process.stderr.write('wall: DATABASE_URL is required\n');
  process.exit(2);
}
// The owner of a pane is told of a decision by email (FR-21.11) where the api's own settings are
// here, as they are with `railway run --service api`. Without them the desk works and says so.
let mailer: Mailer | undefined;
let appOrigin: string | undefined;
try {
  const config = loadConfig(process.env);
  mailer = createMailer(config);
  appOrigin = config.appOrigin;
} catch {
  mailer = undefined;
}
const sender = mailer;
const { db, close } = createDb(url, { max: 1 });
let code: number;
try {
  code = await runWallCli(process.argv.slice(2), db, {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    write: (folder, name, text) => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, name), text);
    },
    ...(sender === undefined ? {} : { mail: (message) => sender.send(message) }),
    ...(appOrigin === undefined ? {} : { appOrigin }),
  });
} finally {
  await sender?.close();
  await close();
}
process.exit(code);
