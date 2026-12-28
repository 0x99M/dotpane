// Secret placeholders: `{{secrets.NAME}}` (TDD §8.2 step 6, FR-07.2).

/** Exactly as specified in TDD §8.2. Global: use findPlaceholders() instead of sharing lastIndex. */
export const PLACEHOLDER_RE = /\{\{\s*secrets\.([A-Z][A-Z0-9_]{0,63})\s*\}\}/g;

/** Anything that *starts* like a placeholder (OQ-10): used to reject malformed ones. */
export const PLACEHOLDER_CANDIDATE_RE = /\{\{\s*secrets\./g;

export interface PlaceholderMatch {
  name: string;
  start: number;
  end: number;
}

export function findPlaceholders(text: string): PlaceholderMatch[] {
  const re = new RegExp(PLACEHOLDER_RE.source, 'g');
  return [...text.matchAll(re)].map((m) => ({
    name: m[1] ?? '',
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** True when some `{{ secrets.` is not the start of a valid placeholder (lowercase, unclosed, ...). */
export function hasMalformedPlaceholder(text: string): boolean {
  const valid = new Set(findPlaceholders(text).map((p) => p.start));
  const re = new RegExp(PLACEHOLDER_CANDIDATE_RE.source, 'g');
  return [...text.matchAll(re)].some((m) => !valid.has(m.index));
}

/** Distinct slot names referenced in `text`. */
export function placeholderNames(text: string): string[] {
  return [...new Set(findPlaceholders(text).map((p) => p.name))];
}

// HTTP Basic credentials: `{{basic:USER_SLOT:PASSWORD_SLOT}}` (FR-07.9, OQ-101). Filled in on the
// server with base64(`user:password`) (RFC 7617), for APIs such as Jira Cloud that take
// `Authorization: Basic …`. Header values only; both slots go through every SEC-15 check.

/** `{{basic:USER:PASSWORD}}`; both names are slot names, as in `{{secrets.NAME}}`. */
export const BASIC_PLACEHOLDER_RE =
  /\{\{\s*basic:([A-Z][A-Z0-9_]{0,63}):([A-Z][A-Z0-9_]{0,63})\s*\}\}/g;

/** Anything that starts like a Basic placeholder: used to reject malformed ones and misplaced ones. */
export const BASIC_CANDIDATE_RE = /\{\{\s*basic:/g;

export interface BasicPlaceholderMatch {
  user: string;
  password: string;
  start: number;
  end: number;
}

export function findBasicPlaceholders(text: string): BasicPlaceholderMatch[] {
  const re = new RegExp(BASIC_PLACEHOLDER_RE.source, 'g');
  return [...text.matchAll(re)].map((m) => ({
    user: m[1] ?? '',
    password: m[2] ?? '',
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** True when `text` has anything that starts like a Basic placeholder, valid or not. */
export function hasBasicCandidate(text: string): boolean {
  return new RegExp(BASIC_CANDIDATE_RE.source).test(text);
}

/** True when some `{{ basic:` is not the start of a valid Basic placeholder. */
export function hasMalformedBasicPlaceholder(text: string): boolean {
  const valid = new Set(findBasicPlaceholders(text).map((p) => p.start));
  const re = new RegExp(BASIC_CANDIDATE_RE.source, 'g');
  return [...text.matchAll(re)].some((m) => !valid.has(m.index));
}

// Google service-account tokens: `{{google:SLOT:scope}}` (FR-07.10, OQ-142, SEC-34). The slot holds
// a service account's key file. On the server Dotpane signs a request with it, asks Google for a
// token that lasts an hour, and puts the token in the header. Header values only, and only for the
// scopes listed here: each of them reads, none changes anything.

/**
 * The scopes Dotpane asks Google for, by the last part of `https://www.googleapis.com/auth/…`
 * (OQ-143): every Google service a service account can read with a scope that only reads. Each
 * name was checked against Google's list of scopes on 2026-11-28. Left out on purpose:
 * `cloud-platform.read-only` (it reads everything in a Google Cloud project, which is more than a
 * pane should be able to ask for), `androidpublisher` (it also manages the Play account), and the
 * scopes of services that take no service account (YouTube Analytics, AdSense, AdMob).
 */
export const GOOGLE_SCOPES = [
  /** Search Console: clicks, impressions, queries, pages. */
  'webmasters.readonly',
  /** Play Console's vitals: crash and not-responding rates. */
  'playdeveloperreporting',
  /** Cloud Storage, which is where Play Console puts its installs, ratings and earnings reports. */
  'devstorage.read_only',
  /** Google Analytics: reports and realtime numbers. */
  'analytics.readonly',
  /** Google Sheets shared with the account. */
  'spreadsheets.readonly',
  /** Google Docs shared with the account. */
  'documents.readonly',
  /** Google Drive files shared with the account. */
  'drive.readonly',
  /** Calendars shared with the account. */
  'calendar.readonly',
  /** Answers to Google Forms shared with the account. */
  'forms.responses.readonly',
  /** BigQuery: tables and queries that read. */
  'bigquery.readonly',
  /** Cloud Monitoring: metrics. */
  'monitoring.read',
  /** Cloud Logging: log entries. */
  'logging.read',
  /** Compute Engine: instances and their state. */
  'compute.readonly',
] as const;
export type GoogleScope = (typeof GOOGLE_SCOPES)[number];

/** The full scope, as Google's token endpoint takes it. */
export const googleScopeUrl = (scope: GoogleScope) => `https://www.googleapis.com/auth/${scope}`;

export function isGoogleScope(scope: string): scope is GoogleScope {
  return (GOOGLE_SCOPES as readonly string[]).includes(scope);
}

/** `{{google:SLOT:scope}}`: a slot name, as in `{{secrets.NAME}}`, and a scope's short name. */
export const GOOGLE_PLACEHOLDER_RE =
  /\{\{\s*google:([A-Z][A-Z0-9_]{0,63}):([a-z][a-z0-9._-]{0,63})\s*\}\}/g;

/** Anything that starts like a Google placeholder: used to reject malformed and misplaced ones. */
export const GOOGLE_CANDIDATE_RE = /\{\{\s*google:/g;

export interface GooglePlaceholderMatch {
  slot: string;
  /** As written: not yet checked against GOOGLE_SCOPES. */
  scope: string;
  start: number;
  end: number;
}

export function findGooglePlaceholders(text: string): GooglePlaceholderMatch[] {
  const re = new RegExp(GOOGLE_PLACEHOLDER_RE.source, 'g');
  return [...text.matchAll(re)].map((m) => ({
    slot: m[1] ?? '',
    scope: m[2] ?? '',
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** True when `text` has anything that starts like a Google placeholder, valid or not. */
export function hasGoogleCandidate(text: string): boolean {
  return new RegExp(GOOGLE_CANDIDATE_RE.source).test(text);
}

/** True when some `{{ google:` is not the start of a valid Google placeholder. */
export function hasMalformedGooglePlaceholder(text: string): boolean {
  const valid = new Set(findGooglePlaceholders(text).map((p) => p.start));
  const re = new RegExp(GOOGLE_CANDIDATE_RE.source, 'g');
  return [...text.matchAll(re)].some((m) => !valid.has(m.index));
}

/** The only hosts a Google token is sent to: googleapis.com's own API hosts. */
export function isGoogleApiHost(host: string): boolean {
  return /^[a-z0-9-]+\.googleapis\.com$/u.test(host.toLowerCase());
}
