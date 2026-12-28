// Coming back to the page that asked for sign-in (OQ-100). A signed-out visit to an app page goes
// to `/sign-in?next=<path>` (server/proxy-handler.ts), and an invite link may carry one too
// (`/i/<code>?next=/gallery/<slug>`, server/invite-link.ts). The sign-in page remembers the path
// in this browser, and `/` follows it once after sign-in, like the OAuth consent page (FR-14.6,
// features/oauth/oauth-return.ts). Only a same-origin app path, at most 30 minutes old, is ever
// followed: no open redirect.
const KEY = 'dp:return-to';
const MAX_AGE_MS = 30 * 60_000;
const MAX_LENGTH = 512;

/** Paths sign-in never returns to: itself, `/` (where it lands anyway), the api, invite links, OAuth. */
const NOT_A_RETURN = [/^\/$/u, /^\/sign-in(\/|$)/u, /^\/api(\/|$)/u, /^\/i\//u, /^\/oauth\//u];

/** Any origin works: only whether resolving the path changes it matters. */
const BASE = 'https://app.invalid';

/**
 * A path on the app's own origin, nothing else: one leading slash, no scheme, host, backslash,
 * `@` or encoded slash, and only URL-safe characters. LR-76: it must also be what the browser
 * resolves it to, so `/x/../api/…`, `/./api/…` and `/x/%2e%2e/…` (which the browser turns into
 * the api) and `/.//other.example/x` (which becomes `//other.example/x`) are refused, and the
 * exclusions run on that resolved path.
 */
export function isReturnPath(path: string): boolean {
  if (path.length > MAX_LENGTH || path.startsWith('//')) return false;
  if (!/^\/[A-Za-z0-9\-._~%/?=&]*$/u.test(path) || /%(2f|5c)/iu.test(path)) return false;
  let url: URL;
  try {
    url = new URL(path, BASE);
  } catch {
    return false;
  }
  if (url.origin !== BASE || `${url.pathname}${url.search}` !== path) return false;
  if (url.pathname.startsWith('//')) return false;
  return !NOT_A_RETURN.some((re) => re.test(url.pathname));
}

/** The `/sign-in` address for a signed-out visit to `path`: with `next` when it may come back. */
export function signInFor(path: string): string {
  return isReturnPath(path) ? `/sign-in?next=${encodeURIComponent(path)}` : '/sign-in';
}

export function rememberReturn(path: string, now = Date.now()): void {
  if (!isReturnPath(path)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: now }));
  } catch {
    // Storage blocked: sign-in lands on the last canvas, as before.
  }
}

/** The remembered path, once; undefined if none, too old or not ours. */
export function takeReturn(now = Date.now()): string | undefined {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  try {
    const value = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof value.path !== 'string' || typeof value.at !== 'number') return undefined;
    if (now - value.at > MAX_AGE_MS || now < value.at) return undefined;
    return isReturnPath(value.path) ? value.path : undefined;
  } catch {
    return undefined;
  }
}
