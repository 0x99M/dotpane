// The static server for the built site (docs/SITE.md §5). It serves `dist/` with clean
// addresses (`/pricing` is `pricing.html`), answers unknown addresses with `404.html` and
// status 404 (SITE-08), and, when `host` is set, sends every other spelling of an address to
// `https://<host><path>` in one hop and refuses any other hostname, such as the hosting
// provider's default one (SITE-06). Text is sent compressed with a strong ETag (LR-02).
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { brotliCompressSync, constants as zlibConstants, crc32, gzipSync } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

/**
 * Pages load nothing from other hosts (SITE-07). Styles allow 'unsafe-inline' because the
 * design sets a few values per element; scripts are files from this origin only.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

/**
 * `/checkout` and `/pay` alone also allow Paddle (SITE-07, SITE-17): Paddle.js from its CDN, the checkout frame
 * from buy.paddle.com (live) or sandbox-buy.paddle.com, and the requests, images and styles
 * Paddle.js makes from its own hosts. Paddle publishes no CSP list; these are the hosts
 * Paddle.js v2 uses. Styles already allow 'unsafe-inline' on every page, which also covers
 * the styles Paddle.js sets on the frame.
 */
export const CHECKOUT_CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.paddle.com",
  "style-src 'self' 'unsafe-inline' https://*.paddle.com",
  "img-src 'self' data: https://*.paddle.com",
  "font-src 'self'",
  "connect-src 'self' https://*.paddle.com",
  'frame-src https://buy.paddle.com https://sandbox-buy.paddle.com',
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

/** The pages that load Paddle.js (src/lib/site.ts PADDLE_PAGES; this file imports nothing). */
export const PADDLE_PATHS: readonly string[] = ['/checkout', '/pay'];

/**
 * The page of the app the home page may show inside its own (OQ-147): the wall window, today's
 * public canvas (src/lib/site.ts APP_URL; this file imports nothing).
 */
export const WALL_WINDOW_ORIGIN = 'https://app.dotpane.com';

/**
 * The home page alone may also frame the app (SITE-07, OQ-147): one frame, the wall window. It
 * still loads no script, style, picture or font from another host, and connects to none.
 */
export const HOME_CSP = CSP.replace(
  "connect-src 'self'",
  `connect-src 'self'; frame-src ${WALL_WINDOW_ORIGIN}`,
);

/**
 * The CSP for a served path: the checkout's for the Paddle pages, the home page's for `/`, the
 * plain one for every other.
 */
export function cspFor(path: string): string {
  if (path === '/') return HOME_CSP;
  return PADDLE_PATHS.includes(path) ? CHECKOUT_CSP : CSP;
}

export const HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/** Hashed build assets never change; everything else is revalidated. */
export function cacheControl(urlPath: string): string {
  return urlPath.startsWith('/_assets/')
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=0, must-revalidate';
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** The file for a request path, or undefined. Never resolves outside `root`. */
export async function resolveFile(root: string, urlPath: string): Promise<string | undefined> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return undefined;
  // LR-86: a path with `.`/`..` segments or doubled slashes is no address of its own (it could
  // name /_assets/… and get that folder's year-long cache for another file).
  if (normalize(decoded) !== decoded) return undefined;
  const rel = normalize(decoded).replace(/^\/+/, '');
  const base = resolve(root);
  const file = rel === '' ? 'index.html' : extname(rel) === '' ? `${rel}.html` : rel;
  const full = resolve(base, file);
  if (!full.startsWith(base + sep)) return undefined;
  // `/404` and `/index` are not addresses of their own.
  if (full === join(base, '404.html') || full === join(base, 'index.html')) {
    return rel === '' ? full : undefined;
  }
  return (await isFile(full)) ? full : undefined;
}

export interface Request {
  host: string | undefined;
  /** `x-forwarded-proto` from the hosting provider's edge, if any. */
  proto: string | undefined;
  /** Path and query, as received. */
  url: string;
}

/**
 * Addresses that moved, old to new: answered with a redirect, in the same hop as the one-host
 * rules. `/docs/secrets` became `/docs/keys` when the app's word for a stored API key did
 * (OQ-116); the app's own Keys page and older links still point at the old address.
 */
export const MOVED: Readonly<Record<string, string>> = {
  '/docs/secrets': '/docs/keys',
};

export type Decision =
  | { kind: 'redirect'; location: string }
  | { kind: 'refuse' }
  | { kind: 'health' }
  | { kind: 'serve'; path: string };

/**
 * What to do with a request before looking at the files. With `canonicalHost` unset (local
 * and tests) any host is served and only the trailing slash is normalised.
 */
export function decide(req: Request, canonicalHost?: string): Decision {
  const url = new URL(req.url, 'http://placeholder');
  const asked = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  if (asked === '/healthz') return { kind: 'health' };
  const moved = Object.hasOwn(MOVED, asked) ? MOVED[asked] : undefined;
  const path = moved ?? asked;
  const same = moved === undefined && path === url.pathname;
  if (canonicalHost === undefined) {
    return same ? { kind: 'serve', path } : { kind: 'redirect', location: path + url.search };
  }
  const host = (req.host ?? '').toLowerCase().replace(/:\d+$/, '');
  if (host !== canonicalHost && host !== `www.${canonicalHost}`) return { kind: 'refuse' };
  const secure = req.proto === undefined || req.proto === 'https';
  if (host === canonicalHost && secure && same) return { kind: 'serve', path };
  return { kind: 'redirect', location: `https://${canonicalHost}${path}${url.search}` };
}

async function handle(
  root: string,
  canonicalHost: string | undefined,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const forwarded = req.headers['x-forwarded-proto'];
  const decision = decide(
    {
      host: req.headers.host,
      proto: Array.isArray(forwarded) ? forwarded[0] : forwarded,
      url: req.url ?? '/',
    },
    canonicalHost,
  );
  if (decision.kind === 'health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  if (decision.kind === 'refuse') {
    res.writeHead(421, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Misdirected request');
    return;
  }
  if (decision.kind === 'redirect') {
    res.writeHead(301, { Location: decision.location, ...HEADERS });
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  const file = await resolveFile(root, decision.path);
  const path = file ?? join(root, '404.html');
  const body = await readFile(path);
  const type = TYPES[extname(path)] ?? 'application/octet-stream';
  // LR-02: a strong validator, so a page is revalidated with a 304 instead of sent again.
  const etag = `"${body.length.toString(36)}-${crc32(body).toString(36)}"`;
  const headers: Record<string, string> = {
    'Content-Type': type,
    // LR-86: from the file that was resolved, not the path that was asked for.
    'Cache-Control':
      file === undefined
        ? 'no-store'
        : cacheControl(`/${relative(root, file).split(sep).join('/')}`),
    ...HEADERS,
    'Content-Security-Policy': file === undefined ? CSP : cspFor(decision.path),
    Vary: 'Accept-Encoding',
  };
  if (file !== undefined) headers['ETag'] = etag;
  if (file !== undefined && req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  // LR-02: text is sent compressed (Brotli, else gzip), each file compressed once.
  const encoding = COMPRESSIBLE.test(type) && body.length > 1024 ? pickEncoding(req) : undefined;
  const sent = encoding === undefined ? body : compressed(path, etag, encoding, body);
  if (encoding !== undefined) headers['Content-Encoding'] = encoding;
  headers['Content-Length'] = String(sent.length);
  res.writeHead(file === undefined ? 404 : 200, headers);
  res.end(req.method === 'HEAD' ? undefined : sent);
}

/** LR-02: types worth compressing. */
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/u;

function pickEncoding(req: IncomingMessage): 'br' | 'gzip' | undefined {
  const header = req.headers['accept-encoding'];
  const accepted = (Array.isArray(header) ? header.join(',') : (header ?? '')).toLowerCase();
  if (/\bbr\b/u.test(accepted)) return 'br';
  if (/\bgzip\b/u.test(accepted)) return 'gzip';
  return undefined;
}

/** Compressed bodies by file, version and encoding: the build never changes while it is served. */
const COMPRESSED = new Map<string, Buffer>();
function compressed(path: string, etag: string, encoding: 'br' | 'gzip', body: Buffer): Buffer {
  const key = `${path}\0${etag}\0${encoding}`;
  let out = COMPRESSED.get(key);
  if (out === undefined) {
    out =
      encoding === 'br'
        ? brotliCompressSync(body, {
            params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
          })
        : gzipSync(body, { level: 9 });
    COMPRESSED.set(key, out);
  }
  return out;
}

export function startServer(
  root: string,
  port: number,
  options: { host?: string; canonicalHost?: string } = {},
): Promise<Server> {
  const server = createServer((req, res) => {
    handle(root, options.canonicalHost, req, res).catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  return new Promise((ok) =>
    server.listen(port, options.host ?? '127.0.0.1', () => {
      ok(server);
    }),
  );
}
