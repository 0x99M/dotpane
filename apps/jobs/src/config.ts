// jobs configuration (TDD §14, §18). Validated at start; problems name the variable, never its
// value. The timeout can only be lowered from the 10 minutes TDD §18 sets (tests do).
import * as z from 'zod';

export type Env = Readonly<Record<string, string | undefined>>;
export type JobName = 'cleanup' | 'rollup';

export class ConfigError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export const MAX_TIMEOUT_MS = 10 * 60 * 1000;

export interface JobsConfig {
  databaseUrl: string;
  /** Rollup only. */
  redisUrl: string | undefined;
  logLevel: string;
  timeoutMs: number;
  batchSize: number;
}

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const Url = (protocols: readonly string[]) =>
  z.string().refine((value) => {
    try {
      return protocols.includes(new URL(value).protocol);
    } catch {
      return false;
    }
  });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  DATABASE_URL: Url(['postgres:', 'postgresql:']),
  REDIS_URL: optional(Url(['redis:', 'rediss:'])),
  LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),
  JOB_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(MAX_TIMEOUT_MS)),
  CLEANUP_BATCH_SIZE: optional(z.coerce.number().int().min(1).max(10_000)),
});

export function loadConfig(env: Env, job: JobName): JobsConfig {
  const parsed = EnvSchema.safeParse(env);
  const problems = parsed.success
    ? []
    : parsed.error.issues.map((issue) => {
        const name = String(issue.path[0]);
        return env[name] === undefined ? `${name} is required` : `${name} is invalid`;
      });
  if (job === 'rollup' && (env['REDIS_URL'] === undefined || env['REDIS_URL'] === ''))
    problems.push('REDIS_URL is required');
  if (problems.length > 0 || !parsed.success) throw new ConfigError([...new Set(problems)].sort());
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    logLevel: e.LOG_LEVEL ?? 'info',
    timeoutMs: e.JOB_TIMEOUT_MS ?? MAX_TIMEOUT_MS,
    batchSize: e.CLEANUP_BATCH_SIZE ?? 1000,
  };
}
