// web configuration (TDD §14). Read from the environment when the server starts (not at build
// time, so one build serves every environment), validated with zod. Problems name the variable,
// never its value (TC-CFG-001).
import { WALL_WINDOW } from '@dotpane/shared/constants';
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

export interface WebConfig {
  nodeEnv: 'development' | 'test' | 'production';
  /** `https://app.dotpane.com`: the origin the browser sees. */
  appOrigin: string;
  /** The pane runtime's origin: the only `frame-src` (SEC-17). */
  usercontentOrigin: string;
  /** `/api/:path*` goes here on the private network (SEC-18). */
  apiInternalUrl: string;
  /**
   * `https://dotpane.com`, or unset (OQ-147): the public site, the only page that may show a
   * page of the app inside its own, and only the wall window (SEC-17). Unset: no page of the
   * app can be framed, and the wall window answers 404.
   */
  siteOrigin?: string | undefined;
  /**
   * OQ-147: with fewer public panes than this the wall window stays empty and the site keeps
   * its demo. `WALL_WINDOW_MIN_PANES`; 20 unless set.
   */
  wallWindowMinPanes: number;
}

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
  APP_ORIGIN: Origin,
  USERCONTENT_ORIGIN: Origin,
  API_INTERNAL_URL: Origin,
  SITE_ORIGIN: z.preprocess((v) => (v === '' ? undefined : v), Origin.optional()),
  WALL_WINDOW_MIN_PANES: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(10_000).optional(),
  ),
});

export function loadConfig(env: Env): WebConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => {
      const name = String(issue.path[0]);
      return env[name] === undefined ? `${name} is required` : `${name} is invalid`;
    });
    throw new ConfigError([...new Set(problems)].sort());
  }
  const e = parsed.data;
  if (e.USERCONTENT_ORIGIN === e.APP_ORIGIN)
    throw new ConfigError(['USERCONTENT_ORIGIN must differ from APP_ORIGIN']);
  // OQ-147: the one page that may frame the wall window is ours, is not the app or the pane
  // runtime, and in production is reached over https.
  if (
    e.SITE_ORIGIN !== undefined &&
    (e.SITE_ORIGIN === e.APP_ORIGIN ||
      e.SITE_ORIGIN === e.USERCONTENT_ORIGIN ||
      (e.NODE_ENV === 'production' && !e.SITE_ORIGIN.startsWith('https://')))
  )
    throw new ConfigError([
      'SITE_ORIGIN must be https in production and differ from APP_ORIGIN and USERCONTENT_ORIGIN',
    ]);
  return {
    nodeEnv: e.NODE_ENV,
    appOrigin: e.APP_ORIGIN,
    usercontentOrigin: e.USERCONTENT_ORIGIN,
    apiInternalUrl: e.API_INTERNAL_URL,
    siteOrigin: e.SITE_ORIGIN,
    wallWindowMinPanes: e.WALL_WINDOW_MIN_PANES ?? WALL_WINDOW.minPanes,
  };
}

let cached: WebConfig | undefined;

/** The process configuration, validated once. */
export function config(): WebConfig {
  cached ??= loadConfig(process.env);
  return cached;
}
