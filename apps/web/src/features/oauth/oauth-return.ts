// Coming back to the consent page after sign-in (FR-14.6). Sign-in always lands on `/`, so the
// consent page remembers itself here and `/` returns to it. Only a same-origin
// `/oauth/authorize?…` address, at most 15 minutes old, is ever followed: no open redirect.
const KEY = 'dp:oauth-return';
const MAX_AGE_MS = 15 * 60_000;

export function isAuthorizeAddress(href: string): boolean {
  return /^\/oauth\/authorize\?[^\\]*$/u.test(href) && !href.startsWith('//');
}

export function rememberAuthorize(href: string, now = Date.now()): void {
  if (!isAuthorizeAddress(href)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ href, at: now }));
  } catch {
    // Storage blocked: the user starts the connection again from their agent.
  }
}

export function forgetAuthorize(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to forget
  }
}

/** The remembered consent address, once; undefined if none, too old or not ours. */
export function takeAuthorizeReturn(now = Date.now()): string | undefined {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  try {
    const value = JSON.parse(raw) as { href?: unknown; at?: unknown };
    if (typeof value.href !== 'string' || typeof value.at !== 'number') return undefined;
    if (now - value.at > MAX_AGE_MS || now < value.at) return undefined;
    return isAuthorizeAddress(value.href) ? value.href : undefined;
  } catch {
    return undefined;
  }
}
