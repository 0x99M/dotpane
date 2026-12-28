// pino for egress (TDD §17, SEC-05). Egress never logs request headers, query strings or bodies:
// request logs carry the method and path only, and the fetch log carries the fields in §9.3
// step 9. Redaction is a second layer for anything that slips into a log object by mistake.
import { pino, type DestinationStream, type Logger } from 'pino';

export const REDACT_PATHS = [
  'req.headers',
  'request.headers',
  'request.body',
  'headers',
  'body',
  'url',
  '*.headers',
  '*.body',
  '*.url',
];

interface RequestLike {
  method?: string;
  url?: string;
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    level,
    redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
    serializers: {
      req: (req: RequestLike) => ({ method: req.method, path: (req.url ?? '').split('?', 1)[0] }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      err: (err: Error & { code?: unknown }) => ({
        type: err.name,
        code: typeof err.code === 'string' ? err.code : undefined,
      }),
    },
    base: { service: 'egress' },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}
