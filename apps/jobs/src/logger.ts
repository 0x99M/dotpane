// JSON logs (TDD §17). Jobs log counts only; nothing they touch is secret, but connection
// strings are redacted all the same.
import { pino, type Logger } from 'pino';

export function createLogger(level: string, destination?: pino.DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: 'jobs' },
      redact: ['databaseUrl', 'redisUrl', '*.databaseUrl', '*.redisUrl'],
    },
    destination,
  );
}
