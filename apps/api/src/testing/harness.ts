// api test harness (TEST-PLAN §3.5 P-AU, OQ-45). Each test file gets a fresh Postgres database
// (cloned from the migrated template), its own Redis logical database (flushed), an in-process
// app driven through Fastify's inject(), an injected clock and a log capture. Containers come
// from Testcontainers unless DP_TEST_POSTGRES_URL / DP_TEST_REDIS_URL / DP_TEST_MAILPIT_* are set.
import 'reflect-metadata';

import { DekCache, type KeyProvider, LocalDevKeyProvider } from '@dotpane/crypto';
import { authRepository, pingDb } from '@dotpane/db';
import { createTestDatabase, type TestDatabase } from '@dotpane/db/testing';
import { AUTH, type Plan } from '@dotpane/shared';
import type { LightMyRequestResponse } from 'fastify';
import { Redis } from 'ioredis';
import type { Logger } from 'pino';

import { type ApiApp, createApp } from '../app.ts';
import { SessionService } from '../auth/session/session.service.ts';
import type { PaddleApi } from '../billing/paddle-client.ts';
import type { StoreVerifier } from '../market/stores.ts';
import type { Clock } from '../clock.ts';
import { type Config, loadConfig } from '../config/env.ts';
import { createLogger } from '../logging/logger.ts';
import type { MailMessage, Mailer } from '../mail/mailer.ts';
import { APP_ORIGIN, testEnv, testKey } from './env.ts';
import { FakeStores } from './fake-stores.ts';
import { LogCapture } from './log-capture.ts';
import { sweepForSecrets } from './sweep.ts';
import { SmtpMailer } from '../mail/mailer.ts';
import { REDIS_TEST_IMAGE } from '../../../../tooling/vitest/constants.ts';

export { REDIS_TEST_IMAGE } from '../../../../tooling/vitest/constants.ts';
export const MAILPIT_TEST_IMAGE =
  'axllent/mailpit:v1.33.0@sha256:9b3a463be15354c0f0eba91697d80e3e0d8a5623ef0e627cacc836bc17fd5231';

export { APP_ORIGIN, testEnv, testKey } from './env.ts';
export { LogCapture } from './log-capture.ts';

// --- containers (one per test file; Vitest isolates modules per file) ------------------------

let redisUrl: Promise<string> | undefined;
async function startRedis(): Promise<string> {
  const external = process.env['DP_TEST_REDIS_URL'];
  if (external !== undefined && external !== '') return external;
  const { GenericContainer, Wait } = await import('testcontainers');
  const c = await new GenericContainer(REDIS_TEST_IMAGE)
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
    .start();
  return `redis://${c.getHost()}:${String(c.getMappedPort(6379))}`;
}

export interface MailpitEndpoints {
  smtpUrl: string;
  apiUrl: string;
}
let mailpit: Promise<MailpitEndpoints> | undefined;
async function startMailpit(): Promise<MailpitEndpoints> {
  const smtp = process.env['DP_TEST_MAILPIT_SMTP_URL'];
  const api = process.env['DP_TEST_MAILPIT_API_URL'];
  if (smtp !== undefined && smtp !== '' && api !== undefined && api !== '')
    return { smtpUrl: smtp, apiUrl: api };
  const { GenericContainer, Wait } = await import('testcontainers');
  const c = await new GenericContainer(MAILPIT_TEST_IMAGE)
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp('/readyz', 8025))
    .start();
  return {
    smtpUrl: `smtp://${c.getHost()}:${String(c.getMappedPort(1025))}`,
    apiUrl: `http://${c.getHost()}:${String(c.getMappedPort(8025))}`,
  };
}

/** Mailpit's HTTP API: messages addressed to `to`. */
export async function mailpitMessages(
  apiUrl: string,
  to: string,
): Promise<{ ID: string; Subject: string }[]> {
  const res = await fetch(`${apiUrl}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  const body = (await res.json()) as { messages?: { ID: string; Subject: string }[] };
  return body.messages ?? [];
}
export async function mailpitText(apiUrl: string, id: string): Promise<string> {
  const res = await fetch(`${apiUrl}/api/v1/message/${id}`);
  return ((await res.json()) as { Text: string }).Text;
}

// --- clock, logs, mail ---------------------------------------------------------------------

export class TestClock implements Clock {
  #now: number;
  constructor(start = Date.now()) {
    this.#now = start;
  }
  now(): Date {
    return new Date(this.#now);
  }
  advance(ms: number): void {
    this.#now += ms;
  }
  set(date: Date): void {
    this.#now = date.getTime();
  }
}

export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  failNext = false;
  /** The next this many sends fail (a provider refusing for a while). */
  failCount = 0;
  attempts = 0;
  send(message: MailMessage): Promise<void> {
    this.attempts++;
    if (this.failNext || this.failCount > 0) {
      this.failNext = false;
      this.failCount = Math.max(0, this.failCount - 1);
      return Promise.reject(new Error('smtp down'));
    }
    this.sent.push(message);
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  to(address: string): MailMessage[] {
    return this.sent.filter((m) => m.to === address);
  }
}

/** The token in a magic-link email (LR-74: in the fragment of the app's confirm page). */
export function linkToken(message: MailMessage): string {
  const match = /\/sign-in\/link#([A-Za-z0-9_-]{43})\b/.exec(message.text);
  if (match?.[1] === undefined) throw new Error('no magic link in email');
  return match[1];
}

// --- the app ------------------------------------------------------------------------------

export interface InjectOptions {
  cookie?: string;
  headers?: Record<string, string>;
  body?: unknown;
  remoteAddress?: string;
  /** Skip the CSRF headers the web client always sends (to test their absence). */
  raw?: boolean;
}

export interface TestApi {
  api: ApiApp;
  config: Config;
  database: TestDatabase;
  redis: Redis;
  clock: TestClock;
  logs: LogCapture;
  logger: Logger;
  mailer: Mailer;
  memoryMailer: MemoryMailer;
  dekCache: DekCache;
  readiness: Record<string, () => Promise<unknown>>;
  /** Every response this harness received (the SEC-03 sweep reads them, TC-PX-044). */
  responses: LightMyRequestResponse[];
  /** Extra log captures to sweep, e.g. an in-process egress. */
  logSources: { name: string; text(): string }[];
  request(method: string, url: string, options?: InjectOptions): Promise<LightMyRequestResponse>;
  /**
   * What the confirm page's button does with an emailed link (LR-74): `POST
   * /v1/auth/magic-link/verify {token}` with the web client's headers. 200 sets the cookie.
   */
  openLink(token: string, options?: Omit<InjectOptions, 'body'>): Promise<LightMyRequestResponse>;
  /**
   * Creates (or finds) a user and a session for them; returns the Cookie header value. The user is
   * on Pro (a plan grant, FR-12.7), the plan the suites were written for, unless `plan` says
   * otherwise; 'free' leaves the address without a grant.
   */
  signIn(
    email: string,
    options?: { plan?: Plan },
  ): Promise<{ userId: string; cookie: string; token: string }>;
  invite(email: string): Promise<void>;
  close(): Promise<void>;
}

export interface TestApiOptions {
  env?: Record<string, string | undefined>;
  /** 'memory' (default) records emails; 'mailpit' sends real SMTP to a Mailpit container. */
  mail?: 'memory' | 'mailpit';
  clock?: TestClock;
  /** Replaces the LocalDevKeyProvider (e.g. a counting or failing one). */
  keyProvider?: (local: KeyProvider) => KeyProvider;
  /** Stands in for Paddle's API (billing tests). */
  paddle?: PaddleApi;
  /** Stands in for the stores' license checks (Marketplace tests). */
  stores?: StoreVerifier;
}

let redisDbIndex = 0;

export async function createTestApi(
  options: TestApiOptions = {},
): Promise<TestApi & { mailpit?: MailpitEndpoints }> {
  redisUrl ??= startRedis();
  const database = await createTestDatabase();
  const baseRedis = await redisUrl;
  // A separate logical database per app, flushed: files and apps never see each other's keys.
  const index = (Number(process.env['VITEST_POOL_ID'] ?? '1') * 4 + redisDbIndex++) % 16;
  const redisConn = new Redis(`${baseRedis}/${String(index)}`, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
  redisConn.on('error', () => undefined);
  await redisConn.connect();
  await redisConn.flushdb();

  let mail: MailpitEndpoints | undefined;
  if (options.mail === 'mailpit') {
    mailpit ??= startMailpit();
    mail = await mailpit;
  }
  const config = loadConfig(
    testEnv({
      DATABASE_URL: database.url,
      REDIS_URL: baseRedis,
      ...(mail === undefined ? {} : { SMTP_URL: mail.smtpUrl }),
      ...options.env,
    }),
  );
  const clock = options.clock ?? new TestClock();
  const logs = new LogCapture();
  const logger = createLogger('trace', logs);
  const memoryMailer = new MemoryMailer();
  const mailer: Mailer =
    mail === undefined ? memoryMailer : new SmtpMailer(mail.smtpUrl, config.email.from);
  const dekCache = new DekCache();
  const readiness: Record<string, () => Promise<unknown>> = {
    postgres: () => pingDb(database.db),
    redis: () => redisConn.ping(),
    kms: () => Promise.resolve(true),
    egress: () => Promise.resolve(true),
  };
  const api = await createApp({
    config,
    db: database.db,
    redis: redisConn,
    mailer,
    clock,
    logger,
    keyProvider: (options.keyProvider ?? ((local: KeyProvider) => local))(
      new LocalDevKeyProvider({
        kekHex: config.kms.provider === 'local' ? config.kms.kekHex : testKey('kek'),
        nodeEnv: 'test',
      }),
    ),
    dekCache,
    readiness,
    ...(options.paddle === undefined ? {} : { paddle: options.paddle }),
    // Tests never call the real stores (FR-15.6): a fake that knows no key, unless given one.
    stores: options.stores ?? new FakeStores(),
  });

  const responses: LightMyRequestResponse[] = [];
  const logSources: TestApi['logSources'] = [{ name: 'api', text: () => logs.text() }];
  const request: TestApi['request'] = (method, url, opts = {}) => {
    const headers: Record<string, string> = {};
    if (!opts.raw && method !== 'GET' && method !== 'HEAD') {
      headers['content-type'] = 'application/json';
      headers[AUTH.clientHeader] = AUTH.clientHeaderValue;
      headers['origin'] = APP_ORIGIN;
    }
    if (opts.cookie !== undefined) headers['cookie'] = opts.cookie;
    Object.assign(headers, opts.headers);
    return api.fastify
      .inject({
        method: method as 'GET',
        url,
        headers,
        remoteAddress: opts.remoteAddress ?? '127.0.0.1',
        ...(opts.body === undefined
          ? method !== 'GET' && method !== 'HEAD' && !opts.raw
            ? { payload: '{}' }
            : {}
          : { payload: typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body) }),
      })
      .then((res) => {
        responses.push(res);
        return res;
      });
  };

  const repo = authRepository(database.db);
  return {
    api,
    config,
    database,
    redis: redisConn,
    clock,
    logs,
    logger,
    mailer,
    memoryMailer,
    dekCache,
    readiness,
    responses,
    logSources,
    ...(mail === undefined ? {} : { mailpit: mail }),
    request,
    openLink(token, options) {
      return request('POST', '/v1/auth/magic-link/verify', { ...options, body: { token } });
    },
    async signIn(email, options) {
      const user = (await repo.users.byEmail(email)) ?? (await repo.users.create({ email }));
      const plan = options?.plan ?? 'pro';
      if (plan === 'free') await repo.planGrants.remove(user.email);
      else await repo.planGrants.set(user.email, plan, 'test');
      const token = await api.app
        .get(SessionService)
        .issue(database.db, user.id, { ip: '127.0.0.1', userAgent: 'vitest' }, undefined);
      return { userId: user.id, token, cookie: `${AUTH.sessionCookie}=${token}` };
    },
    async invite(email) {
      await repo.invites.add(email, 'test');
    },
    async close() {
      // TC-PX-044: in the security project, nothing this app touched may hold a test secret.
      // A test may have left Redis disconnected on purpose (fail-closed cases).
      if (process.env['DP_SEC03_SWEEP'] === '1')
        await reconnectRedis(redisConn).catch(() => undefined);
      const leaks =
        process.env['DP_SEC03_SWEEP'] === '1'
          ? await sweepForSecrets(database, redisConn, responses, logSources).catch(
              (e: unknown) => [`sweep failed: ${String(e)}`],
            )
          : [];
      await api.close();
      await mailer.close();
      redisConn.disconnect();
      await database.destroy();
      if (leaks.length > 0)
        throw new Error(`SEC-03 sweep found test secrets:\n${leaks.join('\n')}`);
    },
  };
}

/** Unique test address under the e2e domain (TEST-PLAN §6.3). */
export function email(label: string): string {
  return `${label}-${Math.random().toString(36).slice(2, 10)}@e2e.dotpane.test`;
}

/** All Set-Cookie headers of an inject() response. */
export function setCookies(res: { headers: Record<string, unknown> }): string[] {
  const h = res.headers['set-cookie'];
  if (typeof h === 'string') return [h];
  return Array.isArray(h) ? h.filter((v): v is string => typeof v === 'string') : [];
}

/** The value a response set for cookie `name`, if any. */
export function cookieValue(
  res: { headers: Record<string, unknown> },
  name: string,
): string | undefined {
  const line = setCookies(res).find((c) => c.startsWith(`${name}=`));
  return line?.slice(name.length + 1).split(';', 1)[0];
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Brings a deliberately disconnected client back (ioredis may already be reconnecting). */
/**
 * Disconnects on purpose (fail-closed tests) and waits until ioredis has really closed. A plain
 * `disconnect()` only starts closing: the client stays "ready" until the socket's close event,
 * so a `reconnectRedis()` right after could return early and the late close would end the
 * connection for the next test ("Connection is closed").
 */
export async function disconnectRedis(redis: Redis): Promise<void> {
  if (redis.status === 'end') return;
  const ended = new Promise<void>((resolve) => {
    redis.once('end', () => {
      resolve();
    });
  });
  redis.disconnect();
  await ended;
}

export async function reconnectRedis(redis: Redis): Promise<void> {
  if (redis.status === 'ready') return;
  if (redis.status === 'end' || redis.status === 'wait' || redis.status === 'close') {
    try {
      await redis.connect();
      return;
    } catch {
      // raced with an automatic reconnect: wait for it below
    }
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`redis did not reconnect (status ${redis.status})`));
    }, 10_000);
    redis.once('ready', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
