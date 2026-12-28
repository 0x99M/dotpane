// pino with redaction (TDD §17, SEC-03, SEC-05). Request logs carry the path only: query strings
// can hold magic-link tokens and OAuth codes (TC-AU-030), so they are never logged.
import { pino, type DestinationStream, type Logger } from 'pino';

/** TDD §17, plus the same keys at the top level of a log object. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  '*.value',
  '*.secret',
  '*.password',
  '*.token',
  'request.headers',
  'request.body',
  'res.headers["set-cookie"]',
  'value',
  'secret',
  'password',
  'token',
];

interface RequestLike {
  id?: unknown;
  method?: string;
  url?: string;
}

/**
 * LR-28: a read-only link's token is in its path (`/v1/shares/<token>/…`): the pattern is
 * logged instead.
 */
export function loggedPath(url: string): string {
  const path = url.split('?', 1)[0] ?? '';
  return path.replace(/^\/v1\/shares\/[^/]+/, '/v1/shares/:token');
}

/** A database error: Drizzle's wrapper (it carries the query and its parameters) or pg's own. */
function isDatabaseError(err: object): boolean {
  return (
    'query' in err ||
    'params' in err ||
    ('severity' in err && 'routine' in err) ||
    (err as { name?: unknown }).name === 'DrizzleQueryError'
  );
}

/**
 * LR-65: errors are logged with their type, code and stack, but a database error only with its
 * type and code: its message and fields hold the failed query's values (an address, a secret's
 * ciphertext, a token's hash). Causes are followed the same way.
 */
export function serializeError(err: unknown, depth = 0): Record<string, unknown> {
  if (typeof err !== 'object' || err === null) return { type: typeof err };
  // A summary the code built itself ({name, code}) is logged as it is.
  if (!(err instanceof Error)) return err as Record<string, unknown>;
  const e = err as Error & { code?: unknown; cause?: unknown };
  const out: Record<string, unknown> = {
    type: e.name,
    ...(typeof e.code === 'string' ? { code: e.code } : {}),
  };
  if (!isDatabaseError(e)) {
    out['message'] = e.message;
    out['stack'] = e.stack;
  }
  if (e.cause !== undefined && depth < 3) out['cause'] = serializeError(e.cause, depth + 1);
  return out;
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    level,
    redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
    serializers: {
      req: (req: RequestLike) => ({
        id: req.id,
        method: req.method,
        path: loggedPath(req.url ?? ''),
      }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      err: (err: unknown) => serializeError(err),
    },
    base: { service: 'api' },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}
