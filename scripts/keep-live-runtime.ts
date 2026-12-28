// `pnpm runtime:keep-live`: copies the pane runtime production web uses now into
// apps/usercontent/previous-runtime/, so the next usercontent keeps serving it while a deploy
// switches over and until tabs opened before it reload (OQ-106). Both files are checked against
// the build id in their path before anything is written. Commit the folder afterwards.
//   pnpm runtime:keep-live [-- --app https://app.dotpane.com]
import { mkdirSync, writeFileSync } from 'node:fs';

import {
  KEPT_RUNTIME_DIR,
  LIVE_RUNTIME_PROBE,
  namedRuntime,
  KEPT_RULES_FILE,
  RUNTIME_HEADER_RULES,
  runtimeId,
} from './lib/runtime-handover.ts';

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const at = process.argv.indexOf('--app');
const app = new URL(at === -1 ? 'https://app.dotpane.com' : (process.argv[at + 1] ?? ''));

async function text(url: URL): Promise<string> {
  const res = await fetch(url, { redirect: 'error' });
  if (!res.ok) fail(`${url.href} answered ${String(res.status)}`);
  return res.text();
}

const live = namedRuntime(await text(new URL(LIVE_RUNTIME_PROBE, app)));
if (live === undefined) fail(`${app.origin}${LIVE_RUNTIME_PROBE} names no single pane runtime`);
const frameHtml = await text(live.url);
const sdkJs = await text(new URL('sdk.js', live.url));
// LR-55: which header rules it was served under is part of its id.
const rules = Array.from({ length: RUNTIME_HEADER_RULES }, (_, i) => i + 1).find(
  (r) => runtimeId(frameHtml, sdkJs, r) === live.id,
);
if (rules === undefined)
  fail(`the files at ${live.url.href} don't match their build id ${live.id}`);

mkdirSync(KEPT_RUNTIME_DIR, { recursive: true });
writeFileSync(`${KEPT_RUNTIME_DIR}/frame.html`, frameHtml);
writeFileSync(`${KEPT_RUNTIME_DIR}/sdk.js`, sdkJs);
writeFileSync(`${KEPT_RUNTIME_DIR}/${KEPT_RULES_FILE}`, `${String(rules)}\n`);
console.log(`✔ kept runtime ${live.id} in ${KEPT_RUNTIME_DIR}: commit it before deploying`);
