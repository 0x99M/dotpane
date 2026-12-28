// `pnpm --filter @dotpane/site check:live [origin=https://dotpane.com]`, after a deploy (T-23).
// Build `dist/` from the deployed commit first, in the deployed mode (SITE_MODE). The build is
// deterministic, so every built file must come back from the live site byte for byte (build
// with the same PADDLE_* variables as the deployed service, or /checkout differs); then
// the check:metadata rules run over what the live site served (SITE-02, 03, 05, 08), and the
// one-host rules and headers are checked against the real hosts (SITE-06, SITE-07).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { addressOf, checkBuild, type BuiltFile } from '../src/checks/metadata.ts';
import { PADDLE } from '../src/lib/paddle.ts';
import { parseMode } from '../src/lib/site.ts';
import { cspFor } from '../src/server/static.ts';

const TEXT = /\.(html|xml|txt)$/;
const origin = new URL(process.argv[2] ?? 'https://dotpane.com').origin;
const host = new URL(origin).host;
const mode = parseMode(process.env['SITE_MODE']);
const root = 'dist';
const errors: string[] = [];

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

async function get(url: string): Promise<Response> {
  return fetch(url, { redirect: 'manual', headers: { 'user-agent': 'dotpane-site-check' } });
}

// 1. Every built file, served as built.
const files: BuiltFile[] = [];
for (const path of walk(root)) {
  const file = relative(root, path).split(sep).join('/');
  const address = file === '404.html' ? '/404' : addressOf(file);
  const res = await get(origin + address);
  const want = file === '404.html' ? 404 : 200;
  if (res.status !== want) errors.push(`${address}: status ${res.status}, expected ${want}`);
  const body = new Uint8Array(await res.arrayBuffer());
  if (!Buffer.from(body).equals(readFileSync(path)))
    errors.push(`${address}: differs from the local build of ${file}`);
  if (res.headers.get('set-cookie') !== null) errors.push(`${address}: sets a cookie (SITE-07)`);
  if (TEXT.test(file)) {
    const csp = res.headers.get('content-security-policy') ?? '';
    // Every page has the plain CSP; /checkout alone the one that allows Paddle (SITE-07).
    if (file.endsWith('.html') && csp !== cspFor(address === '/404' ? '/no-such-page' : address))
      errors.push(`${address}: not the CSP this address should have`);
    files.push({ file, content: new TextDecoder().decode(body) });
  } else {
    files.push({ file, content: '' });
  }
}
for (const e of await checkBuild(files, mode, new Date().toISOString().slice(0, 10), {
  paddle: PADDLE !== undefined,
}))
  errors.push(`check:metadata: ${e}`);

// LR-02: the home page arrives compressed and answers its ETag with a 304.
{
  const home = await fetch(`${origin}/`, {
    headers: { 'user-agent': 'dotpane-site-check', 'accept-encoding': 'br, gzip' },
  });
  if (home.headers.get('content-encoding') === null) errors.push('/: not sent compressed (LR-02)');
  const etag = home.headers.get('etag');
  await home.arrayBuffer();
  const again =
    etag === null ? undefined : await fetch(`${origin}/`, { headers: { 'if-none-match': etag } });
  if (again?.status !== 304) errors.push('/: no ETag answered with 304 (LR-02)');
}

// 2. One host, one hop (SITE-06).
const hops: [string, string][] = [
  [`http://${host}/pricing`, `${origin}/pricing`],
  [`https://www.${host}/pricing`, `${origin}/pricing`],
  [`http://www.${host}/pricing?x=1`, `${origin}/pricing?x=1`],
  [`${origin}/pricing/`, `${origin}/pricing`],
];
for (const [from, to] of hops) {
  const res = await get(from).catch((e: unknown) => new Response(String(e), { status: 599 }));
  const location = res.headers.get('location');
  if (res.status !== 301 || location !== to)
    errors.push(`${from}: ${res.status} to ${location ?? 'nowhere'}, expected one 301 to ${to}`);
}
const hsts = (await get(`${origin}/`)).headers.get('strict-transport-security');
if (hsts === null) errors.push(`${origin}/: no Strict-Transport-Security`);

for (const e of errors) console.error(`error: ${e}`);
console.log(`check:live ${origin} (${mode}): ${files.length} files, ${errors.length} errors`);
process.exit(errors.length === 0 ? 0 : 1);
