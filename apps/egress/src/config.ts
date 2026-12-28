// egress configuration (TDD §14). Validated once at boot; any problem exits non-zero naming the
// variable only, never its value. Test-only switches refuse to boot outside NODE_ENV=test
// (SEC-10, TC-EG-031); the shared secret must be at least 32 random bytes (SEC-14, TC-EG-032).
import { readFileSync } from 'node:fs';
import * as z from 'zod';

export type Env = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

/** Where a test-only host really lives (OQ-15): it skips DNS and the public-address check. */
export interface TestUpstream {
  address: string;
  port: number;
}

export interface EgressConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: string;
  /** Current secret first, then the previous one during a rotation (TDD §9.2 step 3). */
  secrets: readonly Buffer[];
  /** EGRESS_TEST_ALLOW_HOSTS (NODE_ENV=test only). */
  testUpstreams: ReadonlyMap<string, TestUpstream>;
  /** EGRESS_TEST_CA_FILE contents (NODE_ENV=test only): trusted in addition to the system roots. */
  testCaPem: string | undefined;
}

const hexKey = z.string().regex(/^(?:[0-9a-fA-F]{2}){32,}$/); // ≥ 32 bytes, hex
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: optional(z.coerce.number().int().min(0).max(65535)), // 0: any free port (tests)
  LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),
  EGRESS_SHARED_SECRET: hexKey,
  EGRESS_SHARED_SECRET_PREVIOUS: optional(hexKey),
  EGRESS_TEST_ALLOW_HOSTS: optional(z.string()),
  EGRESS_TEST_CA_FILE: optional(z.string()),
});

const TEST_ONLY = ['EGRESS_TEST_ALLOW_HOSTS', 'EGRESS_TEST_CA_FILE'] as const;

/** `host=address:port,…` (OQ-15). IPv6 addresses are bracketed: `host=[::1]:8443`. */
export function parseTestUpstreams(value: string): Map<string, TestUpstream> | undefined {
  const map = new Map<string, TestUpstream>();
  for (const entry of value.split(',')) {
    const match = /^([a-z0-9.-]+)=(?:\[([0-9a-f:]+)\]|([0-9.]+)):(\d{1,5})$/.exec(entry.trim());
    if (match === null) return undefined;
    const [, host = '', v6, v4, port = ''] = match;
    const n = Number(port);
    if (n < 1 || n > 65535) return undefined;
    map.set(host, { address: v6 ?? v4 ?? '', port: n });
  }
  return map;
}

export function loadConfig(
  env: Env,
  readFile: (path: string) => string = (p) => readFileSync(p, 'utf8'),
): EgressConfig {
  // SEC-10: test switches are refused whatever else is wrong, and before anything reads them.
  const problems: string[] = [];
  for (const name of TEST_ONLY)
    if ((env[name] ?? '') !== '' && env['NODE_ENV'] !== 'test')
      problems.push(`${name} is only allowed when NODE_ENV=test (SEC-10)`);

  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0]);
      problems.push(env[name] === undefined ? `${name} is required` : `${name} is invalid`);
    }
  }
  if (!parsed.success || problems.length > 0) throw new ConfigError([...new Set(problems)]);
  const e = parsed.data;

  let testUpstreams = new Map<string, TestUpstream>();
  if (e.EGRESS_TEST_ALLOW_HOSTS !== undefined) {
    const map = parseTestUpstreams(e.EGRESS_TEST_ALLOW_HOSTS);
    if (map === undefined) problems.push('EGRESS_TEST_ALLOW_HOSTS is invalid');
    else testUpstreams = map;
  }
  let testCaPem: string | undefined;
  if (e.EGRESS_TEST_CA_FILE !== undefined) {
    try {
      testCaPem = readFile(e.EGRESS_TEST_CA_FILE);
    } catch {
      problems.push('EGRESS_TEST_CA_FILE cannot be read');
    }
  }
  if (problems.length > 0) throw new ConfigError(problems);

  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT ?? 4200,
    logLevel: e.LOG_LEVEL ?? 'info',
    secrets: [
      Buffer.from(e.EGRESS_SHARED_SECRET, 'hex'),
      ...(e.EGRESS_SHARED_SECRET_PREVIOUS === undefined
        ? []
        : [Buffer.from(e.EGRESS_SHARED_SECRET_PREVIOUS, 'hex')]),
    ],
    testUpstreams,
    testCaPem,
  };
}
