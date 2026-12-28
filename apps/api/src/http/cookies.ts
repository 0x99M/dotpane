// Minimal cookie handling. Dotpane only reads its own cookies, whose values are base64url or
// base64url.hex, so no quoting or decoding is needed (and none is attempted).

/** First value of each cookie name in a Cookie header. */
export function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (header === undefined) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (!out.has(name)) out.set(name, part.slice(eq + 1).trim());
  }
  return out;
}

export interface CookieOptions {
  maxAgeSeconds: number;
  domain?: string | undefined;
}

/** `name=value; Path=/; Max-Age=…; HttpOnly; Secure; SameSite=Lax` (SEC-12, TC-AU-017). */
export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [`${name}=${value}`, 'Path=/', `Max-Age=${String(options.maxAgeSeconds)}`];
  if (options.domain !== undefined) parts.push(`Domain=${options.domain}`);
  parts.push('HttpOnly', 'Secure', 'SameSite=Lax');
  return parts.join('; ');
}
