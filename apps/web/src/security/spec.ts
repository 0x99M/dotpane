// The SEC-17 row of TDD §11 is the oracle for the web CSP: tests read it from the document
// instead of repeating it, so the code and the spec can't drift apart.
import { readFileSync } from 'node:fs';

/** SEC-17's CSP with `{USERCONTENT_ORIGIN}` and the nonce filled in. */
export function sec17Csp(usercontentOrigin: string, nonce: string): string {
  const tdd = readFileSync(new URL('../../../../docs/TDD.md', import.meta.url), 'utf8');
  const row = tdd.split('\n').find((line) => line.startsWith('| SEC-17 |'));
  const csp = row === undefined ? undefined : /`(default-src [^`]+)`/.exec(row)?.[1];
  if (csp === undefined) throw new Error('SEC-17 CSP not found in docs/TDD.md');
  return csp
    .replace('{USERCONTENT_ORIGIN}', usercontentOrigin)
    .replace("'nonce-…'", `'nonce-${nonce}'`);
}

/** `a b; c d` → [['a', 'b'], ['c', 'd']]. */
export function parseCsp(csp: string): [string, string][] {
  return csp
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d !== '')
    .map((d) => {
      const [name = '', ...values] = d.split(/\s+/);
      return [name, values.join(' ')];
    });
}
