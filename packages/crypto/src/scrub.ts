// Response scrubbing (TDD §8.2 step 11, SEC-04, OQ-47).
export const REDACTED = '[redacted]';
/** Shorter values are not scrubbed (too many false positives) and are flagged as weak. */
export const MIN_SCRUB_LENGTH = 8;

/** Every form a secret can take in an echoed response, longest values first. */
export function secretForms(values: readonly string[]): string[] {
  const forms = new Set<string>();
  for (const value of values) {
    if (value.length < MIN_SCRUB_LENGTH) continue;
    const pct = encodeURIComponent(value);
    // LR-48: the same in lower-case hex, and as a JSON string body (an API that echoes the
    // request in JSON escapes quotes, backslashes, control characters and, often, slashes).
    const lowerPct = pct.replace(/%[0-9A-F]{2}/gu, (m) => m.toLowerCase());
    const json = JSON.stringify(value).slice(1, -1);
    for (const form of [
      value,
      pct,
      pct.replaceAll('%20', '+'),
      lowerPct,
      lowerPct.replaceAll('%20', '+'),
      json,
      json.replaceAll('/', '\\/'),
      Buffer.from(value, 'utf8').toString('base64'),
      Buffer.from(value, 'utf8').toString('base64url'),
    ]) {
      forms.add(form);
    }
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

export function scrubSecrets(text: string, values: readonly string[]): string {
  let out = text;
  for (const form of secretForms(values)) out = out.split(form).join(REDACTED);
  return out;
}

/** Byte-level scrubbing for non-text bodies. */
export function scrubBytes(body: Buffer, values: readonly string[]): Buffer {
  let out = body;
  const replacement = Buffer.from(REDACTED);
  for (const form of secretForms(values)) {
    const needle = Buffer.from(form, 'utf8');
    if (!out.includes(needle)) continue;
    const parts: Buffer[] = [];
    let from = 0;
    for (let at = out.indexOf(needle, from); at !== -1; at = out.indexOf(needle, from)) {
      parts.push(out.subarray(from, at), replacement);
      from = at + needle.length;
    }
    parts.push(out.subarray(from));
    out = Buffer.concat(parts);
  }
  return out;
}
