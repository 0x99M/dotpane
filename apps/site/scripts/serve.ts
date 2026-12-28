// Serves the built site the way production does (src/server/static.ts).
//   node scripts/serve.ts [dir=dist] [port=4329]
// Set SITE_HOST=dotpane.com to apply the one-host rules (SITE-06); unset serves any host.
import { startServer } from '../src/server/static.ts';

const dir = process.argv[2] ?? 'dist';
const port = Number(process.env['PORT'] ?? process.argv[3] ?? '4329');
const canonicalHost = process.env['SITE_HOST'];
const listenHost = process.env['LISTEN_HOST'] ?? '127.0.0.1';
await startServer(dir, port, {
  host: listenHost,
  ...(canonicalHost === undefined || canonicalHost === '' ? {} : { canonicalHost }),
});
console.log(`serving ${dir} at http://${listenHost}:${port}`);
