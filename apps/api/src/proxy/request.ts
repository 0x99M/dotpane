// The pure parts of the proxy (TDD §8.2): the URL with placeholders held in place by inert
// tokens (step 3), header filtering and limits (step 5), placeholder discovery (step 6),
// substitution (step 9), the secret-free cache key (step 8) and the response shaping that
// follows scrubbing (steps 11 and 14). Nothing here touches the network, Redis or the database.
import { scrubBytes, scrubSecrets, sha256Hex } from '@dotpane/crypto';
import { type NetGuardError, describeUrlReason, parseAllowedUrl } from '@dotpane/net-guard';
import {
  type EgressResponse,
  type GoogleScope,
  type ProxyRequest,
  type ProxyResponse,
  GOOGLE_SCOPES,
  PROXY,
  findBasicPlaceholders,
  findGooglePlaceholders,
  findPlaceholders,
  hasBasicCandidate,
  hasGoogleCandidate,
  hasMalformedBasicPlaceholder,
  hasMalformedGooglePlaceholder,
  hasMalformedPlaceholder,
  isGoogleScope,
} from '@dotpane/shared';

import { AppError } from '../http/problem.ts';

type Inner = ProxyRequest['request'];
type Pair = [string, string];

const invalid = (path: string, message: string) =>
  new AppError(400, 'VALIDATION_FAILED', message, { errors: [{ path, message }] });

// --- URL (step 3) ------------------------------------------------------------------------

export interface TemplatedUrl {
  host: string;
  /** The URL with `{{secrets.NAME}}` kept in place: for logs, proxy_logs and the cache key. */
  template: string;
  /** Slot names referenced in the path or query. */
  slots: string[];
  /** The request URL with each placeholder replaced, percent-encoded for its position. */
  substitute(values: ReadonlyMap<string, string>): string;
}

/**
 * Each placeholder is swapped for an inert lowercase token so the URL parser neither encodes the
 * braces nor moves anything, and the token's final position is known. A token that lands in the
 * scheme, userinfo, host or port would change the destination after the checks: rejected.
 */
export function parseTemplatedUrl(raw: string): TemplatedUrl {
  const salt = Math.random().toString(36).slice(2, 10);
  const tokens: { token: string; name: string }[] = [];
  let tokenized = '';
  let at = 0;
  for (const p of findPlaceholders(raw)) {
    const token = `zdpslot${String(tokens.length)}x${salt}z`;
    tokens.push({ token, name: p.name });
    tokenized += raw.slice(at, p.start) + token;
    at = p.end;
  }
  tokenized += raw.slice(at);

  let url: URL;
  try {
    ({ url } = parseAllowedUrl(tokenized));
  } catch (e) {
    // parseAllowedUrl only throws NetGuardError; its reason never contains the URL.
    throw new AppError(400, 'PROXY_URL_INVALID', describeUrlReason((e as NetGuardError).reason));
  }
  const authority = `${url.protocol}//${url.username}:${url.password}@${url.host}`;
  if (tokens.some(({ token }) => authority.includes(token)))
    throw new AppError(
      400,
      'PROXY_URL_INVALID',
      'Placeholders are only allowed in the path and query.',
    );
  url.hash = ''; // never sent upstream

  const href = url.href;
  const replaceTokens = (text: string, value: (name: string) => string) =>
    tokens.reduce((out, { token, name }) => out.split(token).join(value(name)), text);
  return {
    host: url.hostname,
    template: replaceTokens(href, (name) => `{{secrets.${name}}}`),
    // Only placeholders that survive into the request count (a fragment is never sent).
    slots: [...new Set(tokens.filter((t) => href.includes(t.token)).map((t) => t.name))],
    substitute: (values) =>
      replaceTokens(href, (name) => encodeURIComponent(values.get(name) ?? '')),
  };
}

// --- headers (step 5) ----------------------------------------------------------------------

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// eslint-disable-next-line no-control-regex -- control characters are what this rejects
const UNSAFE_VALUE = /[\r\n\u0000]/;
const STRIPPED = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'cookie',
  'forwarded',
  'x-real-ip',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'expect',
  // LR-48: a byte range of an answer could cut a key out of the middle of an echo, past the
  // scrubbing, which looks for whole forms.
  'range',
  'if-range',
]);
const STRIPPED_PREFIXES = ['proxy-', 'x-forwarded-', 'x-dotpane-'];

function stripped(name: string): boolean {
  return STRIPPED.has(name) || STRIPPED_PREFIXES.some((p) => name.startsWith(p));
}

const byteLength = (pairs: readonly Pair[]) =>
  pairs.reduce((n, [k, v]) => n + Buffer.byteLength(k) + Buffer.byteLength(v), 0);

/** Forbidden headers are dropped; names are lowercased. Limits apply to the templated form (OQ-36). */
export function templatedHeaders(headers: Inner['headers']): Pair[] {
  if (headers.length > PROXY.maxHeaders)
    throw invalid('request.headers', `At most ${String(PROXY.maxHeaders)} headers.`);
  const out: Pair[] = [];
  headers.forEach(([rawName, value], i) => {
    if (rawName.includes('{{'))
      throw invalid(`request.headers.${String(i)}.0`, 'Header names cannot contain placeholders.');
    const name = rawName.toLowerCase();
    if (!TOKEN.test(name)) throw invalid(`request.headers.${String(i)}.0`, 'Invalid header name.');
    if (UNSAFE_VALUE.test(value))
      throw invalid(`request.headers.${String(i)}.1`, 'Invalid header value.');
    if (!stripped(name)) out.push([name, value]);
  });
  if (byteLength(out) > PROXY.maxTemplatedHeaderBytes)
    throw invalid('request.headers', 'Headers are larger than 8 KB.');
  return out;
}

// --- body ------------------------------------------------------------------------------------

export interface TemplatedBody {
  /** null for no body. */
  bytes: Buffer | null;
  /** Text bodies take placeholders; binary bodies are sent as they are (TDD §8.2 step 6). */
  text: string | null;
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function templatedBody(request: Inner, maxBytes: number): TemplatedBody {
  if (request.body === null) return { bytes: null, text: null };
  if (request.method === 'GET' || request.method === 'HEAD')
    throw invalid('request.body', 'GET and HEAD requests cannot have a body.');
  let bytes: Buffer;
  if (request.bodyEncoding === 'text') {
    bytes = Buffer.from(request.body, 'utf8');
  } else {
    if (!BASE64.test(request.body)) throw invalid('request.body', 'The body is not valid base64.');
    bytes = Buffer.from(request.body, 'base64');
  }
  if (bytes.length > maxBytes)
    throw new AppError(413, 'PROXY_REQUEST_TOO_LARGE', 'The request body is too large.');
  return { bytes, text: request.bodyEncoding === 'text' ? request.body : null };
}

// --- placeholders (step 6) and substitution (step 9) ------------------------------------------

/**
 * Slots referenced in the URL, header values and a text body, and whether any is malformed
 * (OQ-10). A `{{basic:USER:PASSWORD}}` placeholder (FR-07.9) references both its slots and is
 * allowed only in a header value: anywhere else it is refused, never sent as it is. So is a
 * `{{google:SLOT:scope}}` one (FR-07.10, SEC-34), and its scope must be one Dotpane asks for.
 */
export function referencedSlots(
  rawUrl: string,
  url: TemplatedUrl,
  headers: readonly Pair[],
  body: TemplatedBody,
): {
  slots: string[];
  malformed: boolean;
  outsideHeaders: string[];
  headerUses: Map<string, number>;
  /** Slots whose value itself is put in (`{{secrets.…}}`, `{{basic:…}}`). */
  direct: string[];
  /** Each Google token asked for: the slot holding the key file, and the scope. */
  google: GoogleUse[];
} {
  if (hasBasicCandidate(rawUrl))
    throw invalid('request.url', 'A {{basic:…}} placeholder is only allowed in a header value.');
  if (body.text !== null && hasBasicCandidate(body.text))
    throw invalid('request.body', 'A {{basic:…}} placeholder is only allowed in a header value.');
  if (hasGoogleCandidate(rawUrl))
    throw invalid('request.url', 'A {{google:…}} placeholder is only allowed in a header value.');
  if (body.text !== null && hasGoogleCandidate(body.text))
    throw invalid('request.body', 'A {{google:…}} placeholder is only allowed in a header value.');
  const values = headers.map(([, v]) => v);
  const texts = [...values, ...(body.text === null ? [] : [body.text])];
  const slots = new Set(url.slots);
  for (const text of texts) for (const p of findPlaceholders(text)) slots.add(p.name);
  for (const value of values)
    for (const p of findBasicPlaceholders(value)) {
      slots.add(p.user);
      slots.add(p.password);
    }
  const direct = new Set(slots);
  const google = new Map<string, GoogleUse>();
  for (const value of values)
    for (const p of findGooglePlaceholders(value)) {
      // SEC-34: only the scopes on the list, each of which reads and changes nothing.
      if (!isGoogleScope(p.scope))
        throw invalid(
          'request.headers',
          `Dotpane asks Google only for these: ${GOOGLE_SCOPES.join(', ')}.`,
        );
      slots.add(p.slot);
      google.set(googleUseKey(p.slot, p.scope), { slot: p.slot, scope: p.scope });
    }
  const malformed =
    [rawUrl, ...texts].some(hasMalformedPlaceholder) ||
    values.some(hasMalformedBasicPlaceholder) ||
    values.some(hasMalformedGooglePlaceholder);
  // LR-64: where each slot goes. The address and the body need the secret's owner's leave; a
  // header is fine, but only one header per secret.
  const outsideHeaders = new Set(url.slots);
  if (body.text !== null) for (const p of findPlaceholders(body.text)) outsideHeaders.add(p.name);
  const headerUses = new Map<string, number>();
  for (const value of values) {
    const here = new Set(findPlaceholders(value).map((p) => p.name));
    for (const p of findBasicPlaceholders(value)) here.add(p.user).add(p.password);
    for (const p of findGooglePlaceholders(value)) here.add(p.slot);
    for (const name of here) headerUses.set(name, (headerUses.get(name) ?? 0) + 1);
  }
  return {
    slots: [...slots].sort(),
    malformed,
    outsideHeaders: [...outsideHeaders].sort(),
    headerUses,
    direct: [...direct].sort(),
    google: [...google.values()],
  };
}

export interface GoogleUse {
  slot: string;
  scope: GoogleScope;
}

/** How a token is looked up when it is put in: by the slot and the scope it was asked for. */
export const googleUseKey = (slot: string, scope: string) => `${slot}:${scope}`;

interface Filled {
  text: string;
  /**
   * Each `user:password` a Basic placeholder put in, and its base64 (what `text` holds): both are
   * scrubbed from the response like the secrets themselves, in all their encodings (SEC-04).
   */
  credentials: string[];
}

/**
 * One pass over every kind of placeholder, so a secret's value is never itself read as a
 * placeholder. Basic and Google ones only when `basic` (header values).
 */
interface Hit {
  start: number;
  end: number;
  value: () => string;
}

function fill(
  text: string,
  values: ReadonlyMap<string, string>,
  basic: boolean,
  tokens: ReadonlyMap<string, string> = new Map(),
): Filled {
  const credentials: string[] = [];
  const hits: Hit[] = findPlaceholders(text).map((p) => ({
    start: p.start,
    end: p.end,
    value: () => values.get(p.name) ?? '',
  }));
  if (basic)
    for (const p of findBasicPlaceholders(text))
      hits.push({
        start: p.start,
        end: p.end,
        value: () => {
          const user = values.get(p.user) ?? '';
          // RFC 7617: the user-id cannot contain a colon. The message never names the value.
          if (user.includes(':'))
            throw invalid(
              'request.headers',
              `The key for ${p.user} cannot contain ":" in a {{basic:…}} placeholder.`,
            );
          const pair = `${user}:${values.get(p.password) ?? ''}`;
          const encoded = Buffer.from(pair, 'utf8').toString('base64');
          credentials.push(pair, encoded);
          return encoded;
        },
      });
  // A Google placeholder becomes the token asked for with the slot's key file (SEC-34): never
  // the file. Header values only, like a Basic one.
  if (basic)
    for (const p of findGooglePlaceholders(text))
      hits.push({
        start: p.start,
        end: p.end,
        value: () => tokens.get(googleUseKey(p.slot, p.scope)) ?? '',
      });
  hits.sort((a, b) => a.start - b.start);
  let out = '';
  let at = 0;
  for (const h of hits) {
    out += text.slice(at, h.start) + h.value();
    at = h.end;
  }
  return { text: out + text.slice(at), credentials };
}

/**
 * LR-49: the bytes `text` could take with every placeholder filled by the longest value a secret
 * may have (a Basic one: the base64 of two of them and a colon). Size limits are decided on this,
 * before any value is put in, so whether a request fits never depends on a secret's length: pane
 * code could otherwise grow its body until a call failed and so learn how long the key is.
 */
export function filledBytesAtMost(text: string, maxValueBytes: number, basic: boolean): number {
  let bytes = Buffer.byteLength(text, 'utf8');
  for (const p of findPlaceholders(text))
    bytes += maxValueBytes - Buffer.byteLength(text.slice(p.start, p.end), 'utf8');
  if (basic) {
    const pair = 4 * Math.ceil((2 * maxValueBytes + 1) / 3);
    for (const p of findBasicPlaceholders(text))
      bytes += pair - Buffer.byteLength(text.slice(p.start, p.end), 'utf8');
    // A Google token counts as the longest a key may be: Google's are at most 2 KB.
    for (const p of findGooglePlaceholders(text))
      bytes += maxValueBytes - Buffer.byteLength(text.slice(p.start, p.end), 'utf8');
  }
  return bytes;
}

export function substitute(
  url: TemplatedUrl,
  headers: readonly Pair[],
  body: TemplatedBody,
  values: ReadonlyMap<string, string>,
  maxBodyBytes: number,
  maxValueBytes: number,
  /** Google tokens by `googleUseKey` (FR-07.10); none for a request with no such placeholder. */
  tokens: ReadonlyMap<string, string> = new Map(),
): { url: string; headers: Pair[]; body: Buffer | null; credentials: string[] } {
  const headersAtMost = headers.reduce(
    (n, [k, v]) => n + Buffer.byteLength(k) + filledBytesAtMost(v, maxValueBytes, true),
    0,
  );
  if (headersAtMost > PROXY.maxSubstitutedHeaderBytes)
    throw invalid(
      'request.headers',
      `Headers could be larger than 64 KB once keys are put in (each key counts as ${String(maxValueBytes)} bytes).`,
    );
  if (body.text !== null && filledBytesAtMost(body.text, maxValueBytes, false) > maxBodyBytes)
    throw new AppError(
      413,
      'PROXY_REQUEST_TOO_LARGE',
      `The request body could be too large once keys are put in (each key counts as ${String(maxValueBytes)} bytes).`,
    );
  const credentials: string[] = [];
  const outHeaders = headers.map(([k, v]): Pair => {
    const filled = fill(v, values, true, tokens);
    credentials.push(...filled.credentials);
    return [k, filled.text];
  });
  if (outHeaders.some(([, v]) => UNSAFE_VALUE.test(v)))
    throw invalid('request.headers', 'This key’s value cannot be used in a header.');
  // Backstops: only a secret saved before its limit was lowered can be longer than counted above.
  if (byteLength(outHeaders) > PROXY.maxSubstitutedHeaderBytes)
    throw invalid('request.headers', 'Headers are larger than 64 KB after substitution.');
  const outBody =
    body.text === null ? body.bytes : Buffer.from(fill(body.text, values, false).text, 'utf8');
  if (outBody !== null && outBody.length > maxBodyBytes)
    throw new AppError(413, 'PROXY_REQUEST_TOO_LARGE', 'The request body is too large.');
  return { url: url.substitute(values), headers: outHeaders, body: outBody, credentials };
}

// --- cache key (step 8, OQ-06) ---------------------------------------------------------------

export interface BoundSecret {
  slot: string;
  secretId: string;
  updatedAt: Date;
}

/**
 * `cache:proxy:{userId}:{sha256}` over the templated request plus which secret (and which version
 * of it) each referenced slot resolves to. Placeholders, never values (SEC-03).
 */
export function cacheKey(
  userId: string,
  method: string,
  urlTemplate: string,
  headers: readonly Pair[],
  bound: readonly BoundSecret[],
): string {
  const sortedHeaders = headers.map((pair) => JSON.stringify(pair)).sort();
  const secrets = [...bound]
    .sort((a, b) => (a.slot < b.slot ? -1 : 1))
    .map((b) => `${b.slot}=${b.secretId}@${String(b.updatedAt.getTime())}`);
  const material = JSON.stringify([userId, method, urlTemplate, sortedHeaders, secrets]);
  return `cache:proxy:${userId}:${sha256Hex(material)}`;
}

/**
 * FR-17.3, SEC-29: what identifies a GET an owner's placement made, so a viewer of a shared link
 * can repeat exactly it and nothing else: the method, the URL template and the sorted templated
 * headers, hashed. Placeholders, never values.
 */
export function replayMember(method: string, urlTemplate: string, headers: readonly Pair[]) {
  const sortedHeaders = headers.map((pair) => JSON.stringify(pair)).sort();
  return sha256Hex(JSON.stringify(['replay', method, urlTemplate, sortedHeaders]));
}

/** Request headers that carry who is asking: a request with one is never shared (SEC-28). */
const PERSONAL_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);

/**
 * SEC-28: a request whose answer may be shared between users: a GET with no secret bound and no
 * credential header. Its key has no user in it, so any user sending the byte-identical method,
 * URL template and headers gets the same answer; nothing user-specific can be in it.
 */
export function isShareable(
  method: string,
  headers: readonly Pair[],
  bound: readonly BoundSecret[],
): boolean {
  return (
    method === 'GET' &&
    bound.length === 0 &&
    headers.every(([name]) => !PERSONAL_HEADERS.has(name.toLowerCase()))
  );
}

/** The shared key of a shareable request: `cache:public:{sha256}` (TDD §13, SEC-28). */
export function publicCacheKey(method: string, urlTemplate: string, headers: readonly Pair[]) {
  const sortedHeaders = headers.map((pair) => JSON.stringify(pair)).sort();
  return `cache:public:${sha256Hex(JSON.stringify([method, urlTemplate, sortedHeaders]))}`;
}

// --- response (steps 11 and 14) --------------------------------------------------------------

const ALLOWED_RESPONSE_HEADERS = new Set([
  'content-type',
  'content-language',
  'cache-control',
  'etag',
  'last-modified',
  'expires',
  'link',
  'location',
  'retry-after',
  'x-total-count',
]);
const ALLOWED_PREFIXES = ['x-ratelimit-', 'ratelimit-'];

function allowedResponseHeader(name: string): boolean {
  return ALLOWED_RESPONSE_HEADERS.has(name) || ALLOWED_PREFIXES.some((p) => name.startsWith(p));
}

/** TDD §8.2 step 14: text types are returned as UTF-8 text, everything else as base64. */
export function isTextType(contentType: string | undefined): boolean {
  const type = (contentType ?? '').split(';', 1).join('').trim().toLowerCase();
  return (
    type.startsWith('text/') ||
    type === 'application/json' ||
    (type.startsWith('application/') && type.endsWith('+json')) ||
    type === 'application/xml' ||
    type === 'application/javascript'
  );
}

/**
 * Scrubs every injected value from the body (at the byte level, OQ-47) and from header values
 * (SEC-04), keeps only the allowlisted headers, and encodes the body for the pane.
 */
export function shapeResponse(
  res: EgressResponse,
  secretValues: readonly string[],
): Omit<ProxyResponse, 'fromCache' | 'durationMs'> {
  const headers = res.headers
    .map(([k, v]): Pair => [k.toLowerCase(), v])
    .filter(([k]) => allowedResponseHeader(k))
    .map(([k, v]): Pair => [k, scrubSecrets(v, secretValues)]);
  const body = scrubBytes(Buffer.from(res.body, 'base64'), secretValues);
  const contentType = headers.find(([k]) => k === 'content-type')?.[1];
  const text = isTextType(contentType);
  return {
    status: res.status,
    statusText: res.statusText,
    headers,
    body: text ? body.toString('utf8') : body.toString('base64'),
    bodyEncoding: text ? 'text' : 'base64',
  };
}
