// Hostname and host-pattern rules shared by manifests (`network`, slot `hosts`) and vault secrets
// (`allowedHosts`). TDD §7, SEC-01 suffix list, OQ-46. Matching a host against a pattern is
// @dotpane/net-guard's job; this module only decides whether a pattern is acceptable.

/** Last labels that never name a public host (SEC-01 + TDD §7). `.railway.internal` ends in `internal`. */
export const BLOCKED_TLDS = [
  'internal',
  'local',
  'localhost',
  'test',
  'example',
  'invalid',
] as const;

export type HostPatternError =
  | 'empty'
  | 'too_long'
  | 'path'
  | 'port'
  | 'uppercase'
  | 'wildcard_not_allowed'
  | 'wildcard_position'
  | 'wildcard_too_broad'
  | 'invalid_characters'
  | 'empty_label'
  | 'single_label'
  | 'label_too_long'
  | 'label_hyphen'
  | 'ip_address'
  | 'numeric_tld'
  | 'blocked_suffix';

export const HOST_PATTERN_MESSAGES: Readonly<Record<HostPatternError, string>> = {
  empty: 'host must not be empty',
  too_long: 'host must be at most 253 characters',
  path: 'host must not contain a path',
  port: 'host must not contain a port (only https on 443 is allowed)',
  uppercase: 'host must be lowercase',
  wildcard_not_allowed: 'wildcards are not allowed here',
  wildcard_position: 'a wildcard is only allowed as one leading "*." label',
  wildcard_too_broad: 'a wildcard must not cover a whole public suffix (e.g. *.com, *.co.uk)',
  invalid_characters: 'host may only contain a-z, 0-9, "-" and "." (use punycode for IDNs)',
  empty_label: 'host has an empty label (leading, trailing or double dot)',
  single_label: 'host must have at least two labels (e.g. api.example.org)',
  label_too_long: 'each label must be at most 63 characters',
  label_hyphen: 'labels must not start or end with "-"',
  ip_address: 'IP addresses are not allowed; use a hostname',
  numeric_tld: 'the last label must not be numeric',
  blocked_suffix:
    'internal, local and reserved names (.internal, .local, .test, ...) are not allowed',
};

export interface HostPatternOptions {
  allowWildcard: boolean;
  /** Injected public-suffix check (tldts in the api). Without it, only `*.<tld>` is rejected. OQ-56. */
  isPublicSuffix?: (domain: string) => boolean;
}

const MAX_HOST_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;

export function hostPatternError(
  pattern: string,
  options: HostPatternOptions,
): HostPatternError | null {
  if (pattern.length === 0) return 'empty';
  if (pattern.length > MAX_HOST_LENGTH) return 'too_long';
  if (pattern.includes('/')) return 'path';
  if (pattern.includes(':')) return 'port';
  if (/[A-Z]/.test(pattern)) return 'uppercase';

  let base = pattern;
  const wildcard = pattern.includes('*');
  if (wildcard) {
    if (!options.allowWildcard) return 'wildcard_not_allowed';
    if (!pattern.startsWith('*.') || pattern.includes('*', 1)) return 'wildcard_position';
    base = pattern.slice(2);
  }

  if (!/^[a-z0-9.-]+$/.test(base)) return 'invalid_characters';
  const labels = base.split('.');
  if (labels.some((l) => l.length === 0)) return 'empty_label';
  if (labels.every((l) => /^\d+$/.test(l))) return 'ip_address';
  const tld = labels.at(-1) ?? '';
  if ((BLOCKED_TLDS as readonly string[]).includes(tld)) return 'blocked_suffix';
  if (labels.length < 2) return wildcard ? 'wildcard_too_broad' : 'single_label';
  if (labels.some((l) => l.length > MAX_LABEL_LENGTH)) return 'label_too_long';
  if (labels.some((l) => l.startsWith('-') || l.endsWith('-'))) return 'label_hyphen';
  if (/^\d+$/.test(tld)) return 'numeric_tld';
  if (wildcard && options.isPublicSuffix?.(base) === true) return 'wildcard_too_broad';
  return null;
}
