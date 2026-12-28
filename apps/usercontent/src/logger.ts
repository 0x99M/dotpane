// pino for usercontent (TDD §17). The service is static: request logs carry method, path and status.
import { pino, type DestinationStream, type Logger } from 'pino';

export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    level,
    redact: { paths: ['req.headers', 'headers', '*.headers'], censor: '[Redacted]' },
    serializers: {
      req: (req: { method?: string; url?: string }) => ({
        method: req.method,
        path: (req.url ?? '').split('?', 1)[0],
      }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
    },
    base: { service: 'usercontent' },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}
