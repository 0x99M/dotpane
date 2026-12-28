// usercontent configuration (TDD §14). Validated once at boot; problems name the variable, never
// its value. In production the usercontent origin must be a different registrable domain from
// the app origin (SEC-08, TC-CFG-003), so pane frames can never be same-site with the app.
import { getDomain } from 'tldts';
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

export interface UsercontentConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: string;
  /** `https://app.dotpane.com`: the only page allowed to frame the runtime (frame-ancestors). */
  appOrigin: string;
  /** This service's own origin (script-src). */
  usercontentOrigin: string;
  /**
   * `https://dotpane.com`, or unset (OQ-147): the public site, which may show the app's wall
   * window. Only a frame of the public canvas asked for with `in=site` may have it above the app.
   */
  siteOrigin?: string | undefined;
}

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

/** An origin and nothing else: scheme, host and optional port; no path, query or credentials. */
const Origin = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
});

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: optional(z.coerce.number().int().min(0).max(65535)),
  LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),
  APP_ORIGIN: Origin,
  USERCONTENT_ORIGIN: Origin,
  SITE_ORIGIN: optional(Origin),
});

/** The registrable domain (eTLD+1) of an origin, or undefined for IPs, localhost and bare suffixes. */
export function registrableDomain(origin: string): string | undefined {
  return getDomain(new URL(origin).hostname, { allowPrivateDomains: true }) ?? undefined;
}

export function loadConfig(env: Env): UsercontentConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => {
      const name = String(issue.path[0]);
      return env[name] === undefined ? `${name} is required` : `${name} is invalid`;
    });
    throw new ConfigError([...new Set(problems)]);
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production') {
    // SEC-08: both must have a registrable domain, and they must differ. Without one (an IP,
    // localhost) "same site" can't be ruled out, so production refuses that too.
    const app = registrableDomain(e.APP_ORIGIN);
    const uc = registrableDomain(e.USERCONTENT_ORIGIN);
    if (app === undefined || uc === undefined || app === uc)
      throw new ConfigError([
        'USERCONTENT_ORIGIN must be a different registrable domain from APP_ORIGIN (SEC-08)',
      ]);
    // OQ-147: the site is above pane frames only as a page of ours on another site than theirs,
    // over https.
    if (
      e.SITE_ORIGIN !== undefined &&
      (!e.SITE_ORIGIN.startsWith('https://') || registrableDomain(e.SITE_ORIGIN) === uc)
    )
      throw new ConfigError([
        'SITE_ORIGIN must be https and a different registrable domain from USERCONTENT_ORIGIN (SEC-08)',
      ]);
  }
  if (e.SITE_ORIGIN !== undefined && e.SITE_ORIGIN === e.USERCONTENT_ORIGIN)
    throw new ConfigError(['SITE_ORIGIN must differ from USERCONTENT_ORIGIN']);
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT ?? 4100,
    logLevel: e.LOG_LEVEL ?? (e.NODE_ENV === 'test' ? 'silent' : 'info'),
    appOrigin: e.APP_ORIGIN,
    usercontentOrigin: e.USERCONTENT_ORIGIN,
    siteOrigin: e.SITE_ORIGIN,
  };
}
