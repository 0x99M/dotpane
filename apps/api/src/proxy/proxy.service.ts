// POST /v1/proxy (TDD §8.2). Each numbered step below matches the TDD. Checks run in that
// order and stop at the first failure, so every refusal happens before any secret is decrypted
// or any request leaves the api (SEC-15). Secret values exist only between step 9 and step 11,
// and never reach a log, an error, the cache or the response (SEC-03, SEC-04).
import { decryptSecret, randomToken } from '@dotpane/crypto';
import type { Repositories, Secret, User } from '@dotpane/db';
import { USAGE_ONCE } from '@dotpane/db';
import { isHostAllowed } from '@dotpane/net-guard';
import type { Limits, Manifest, ProxyRequest, ProxyResponse } from '@dotpane/shared';
import {
  FREE_ONCE,
  isGoogleApiHost,
  looksLikeGoogleKeyFile,
  picturesFor,
  ProxyResponseSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import * as z from 'zod';
import type { Logger } from 'pino';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import type { Config } from '../config/env.ts';
import type { EgressClient } from '../egress/egress-client.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { effectiveVersion, paneHeld } from '../instances/effective.ts';
import { parseManifest } from '../panes/manifest.ts';
import {
  type RateLimiter,
  enforce,
  rateLimited,
  UNAVAILABLE_RETRY_SECONDS,
} from '../ratelimit/rate-limiter.ts';
import { DataKeyService } from '../secrets/data-keys.service.ts';
import { CLOCK, CONFIG, EGRESS_CLIENT, LOGGER, RATE_LIMITER, REDIS, REPOS } from '../tokens.ts';
import { GoogleTokenService } from './google-token.ts';
import {
  type BoundSecret,
  cacheKey,
  googleUseKey,
  replayMember,
  isShareable,
  parseTemplatedUrl,
  publicCacheKey,
  referencedSlots,
  shapeResponse,
  substitute,
  templatedBody,
  templatedHeaders,
} from './request.ts';

const USAGE_TTL_SECONDS = 40 * 24 * 60 * 60; // TDD §13
const LAST_USED_DEBOUNCE_MS = 60_000; // TDD §8.2 step 13
/** In-flight slots expire on their own if a process dies mid-request (TDD §13 "TTL safety"). */
const INFLIGHT_TTL_MARGIN_MS = 30_000;
/**
 * LR-45: the in-flight slots are a sorted set of call ids scored by deadline. In one step: drop
 * the expired, add this call's, and count. KEYS[1] the set; ARGV now, deadline, id, ttl (ms).
 */
const TAKE_SLOT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return redis.call('ZCARD', KEYS[1])
`;

const CachedResponseSchema = ProxyResponseSchema.omit({ fromCache: true, durationMs: true });
/** A cache entry: when it was stored (LR-39) and the answer. */
const StoredSchema = z.object({ at: z.number(), v: CachedResponseSchema });
/** LR-38: a failed answer to a share's call, kept a minute for its viewers only. */
const failKey = (key: string) => `fail:${key}`;
type Shaped = Omit<ProxyResponse, 'fromCache' | 'durationMs'>;

/** SEC-28: the last good shared answer is kept an hour, if small, for when the API fails. */
const STALE_SECONDS = 3600;
const STALE_MAX_BYTES = 256 * 1024;
export const staleKey = (sharedKey: string) => `stale:${sharedKey}`;
/**
 * LR-44: an answer is cached only if its stored form (JSON, where a control byte takes six
 * characters) is at most this size, and an account stores at most CACHE_BYTES_PER_HOUR an hour,
 * so one account can't fill Redis with cached answers.
 */
export const CACHE_MAX_BYTES = 256 * 1024;
export const CACHE_BYTES_PER_HOUR = 32 * 1024 * 1024;
/** LR-46: bytes of cached answers an account may receive a day. */
export const CACHE_HIT_BYTES_PER_DAY = 2 * 1024 * 1024 * 1024;
export const cacheBytesKey = (userId: string, at: Date) =>
  `cache-bytes:${userId}:${String(Math.floor(at.getTime() / 3_600_000))}`;
/** A shared request over its host's budget, with no last good answer: try again in a bit. */
const HOST_BUSY_RETRY_SECONDS = 10;
/** Egress errors that mean the API is down or slow (not the request's fault). */
const UPSTREAM_FAILURES: ReadonlySet<string> = new Set([
  'PROXY_TIMEOUT',
  'PROXY_UPSTREAM_ERROR',
  'PROXY_DNS_FAILED',
  'EGRESS_UNAVAILABLE',
]);

/**
 * LR-49: failures that mean the request never reached the API: refused before it was sent, or
 * egress couldn't be reached or refused it before connecting. Such a call is logged, but it isn't
 * one of the month's calls.
 */
const NEVER_SENT: ReadonlySet<string> = new Set([
  'EGRESS_UNAVAILABLE',
  'PROXY_URL_INVALID',
  'PROXY_HOST_NOT_ALLOWED',
  'PROXY_BLOCKED_ADDRESS',
  'PROXY_DNS_FAILED',
  'PROXY_REQUEST_TOO_LARGE',
]);

type Resolved = BoundSecret & { row: Secret };

interface Context {
  manifest: Manifest;
  bindings: ReadonlyMap<string, string>;
  instanceId: string | null;
  paneId: string;
  /**
   * LR-64 (OQ-114): for a pane someone else wrote, the hosts the user let it change things at
   * (anything but GET and HEAD); null for the user's own code and Gallery copies.
   */
  writeHosts: readonly string[] | null;
}

/** LR-64: a pane whose code someone else wrote may change things only where the user said. */
const writeHostsOf = (pane: Parameters<typeof picturesFor>[0] & { writeHosts: string[] }) =>
  picturesFor(pane) === 'declared' ? pane.writeHosts : null;

/** UTC month (OQ-41). */
export const usageMonth = (at: Date) => at.toISOString().slice(0, 7).replace('-', '');
export const usageKey = (userId: string, at: Date) => `usage:${userId}:${usageMonth(at)}`;
/**
 * OQ-136: Free's calls made with a key, counted once and never started again. Kept like a month's
 * count under a month that never comes (USAGE_ONCE), so the rollup saves and restores it too.
 */
export const usageOnceKey = (userId: string) => `usage:${userId}:${USAGE_ONCE.compact}`;
/** Ten years: the count must outlive any pause in an account's use. */
export const USAGE_ONCE_TTL_SECONDS = 10 * 365 * 24 * 60 * 60;
export const usageHitsKey = (userId: string, at: Date) => `usage-hits:${userId}:${usageMonth(at)}`;
// A new name for the slot set (LR-45): during a deploy the old api still counts under `inflight:proxy:`.
export const inflightKey = (userId: string) => `inflight:slots:${userId}`;

/**
 * FR-17.3, SEC-29: the GETs an owner's placement made in the last 7 days, as hashes of their
 * templated form (`replayMember`). On a shared link, a viewer's pane may repeat only these, and a
 * repeat renews the 7 days (LR-12).
 */
export const replayKey = (instanceId: string) => `share:gets:${instanceId}`;
const REPLAY_TTL_SECONDS = 7 * 24 * 60 * 60;
/**
 * LR-37: at most this many remembered GETs per placement, the newest kept, so the list can't
 * grow without end (a sorted set scored by time, trimmed to 7 days and to this size).
 */
export const REPLAY_MAX_MEMBERS = 200;
/** On a shared link every answer is cached at least this long, so viewers cost little upstream. */
export const SHARE_MIN_CACHE_SECONDS = 60;

export interface ProxyOptions {
  /** A viewer of a read-only link (FR-17) calling as the canvas's owner. */
  share?: boolean;
  /**
   * FR-20.5, SEC-31: a viewer's own keys on someone else's shared canvas. The call is the
   * viewer's (`user`): their secrets, limits, quota and usage. The placement and its manifest are
   * the owner's; the slots resolve to the viewer's chosen secrets; only GET and HEAD, and only
   * while every host the pane can reach is one the viewer approved.
   */
  borrowed?: {
    ownerId: string;
    keys: ReadonlyMap<string, string>;
    approvedHosts: readonly string[];
  };
}

/** FR-20.5: a pane on a viewer's own keys only reads. */
const BORROWED_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

@Injectable()
export class ProxyService {
  readonly #repos: Repositories;
  readonly #config: Config;
  readonly #clock: Clock;
  /** In-flight slot ids: this process's random prefix and a counter (LR-45). */
  readonly #slotPrefix = randomToken(8);
  #slotSeq = 0;
  readonly #logger: Logger;
  readonly #redis: Redis;
  readonly #limiter: RateLimiter;
  readonly #egress: EgressClient;
  readonly #dataKeys: DataKeyService;
  readonly #billing: BillingService;
  readonly #google: GoogleTokenService;
  /** Shared requests on their way upstream, by key: one call, every waiting user answered. */
  readonly #flights = new Map<string, Promise<Shaped | undefined>>();

  constructor(
    @Inject(REPOS) repos: Repositories,
    @Inject(CONFIG) config: Config,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
    @Inject(REDIS) redis: Redis,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(EGRESS_CLIENT) egress: EgressClient,
    @Inject(DataKeyService) dataKeys: DataKeyService,
    @Inject(BillingService) billing: BillingService,
    @Inject(GoogleTokenService) google: GoogleTokenService,
  ) {
    this.#billing = billing;
    this.#google = google;
    this.#repos = repos;
    this.#config = config;
    this.#clock = clock;
    this.#logger = logger;
    this.#redis = redis;
    this.#limiter = limiter;
    this.#egress = egress;
    this.#dataKeys = dataKeys;
  }

  async proxy(
    user: User,
    body: ProxyRequest,
    requestId: string,
    options: ProxyOptions = {},
  ): Promise<ProxyResponse> {
    const started = performance.now();
    const limits = this.#config.limits;
    const req = body.request;

    // 1–2. Context scoped to the user (or, on a viewer's own keys, to the owner's placement with
    // the viewer's keys), and its manifest.
    const ctx =
      options.borrowed === undefined
        ? await this.#context(user, body.context)
        : await this.#borrowedContext(options.borrowed, body.context);
    if (options.borrowed !== undefined) {
      if (!BORROWED_METHODS.has(req.method))
        throw new AppError(
          403,
          'FORBIDDEN',
          'On your own keys, a shared canvas’s panes can only read (GET or HEAD).',
        );
      const approved = new Set(options.borrowed.approvedHosts);
      if (!ctx.manifest.network.every((host) => approved.has(host)))
        throw new AppError(
          403,
          'FORBIDDEN',
          'This canvas can now reach a host you haven’t approved. Review it before your keys are used.',
        );
    }

    // 3. URL with placeholders held in place.
    const url = parseTemplatedUrl(req.url);
    // 4. Host in `network`.
    if (!isHostAllowed(url.host, ctx.manifest.network))
      throw new AppError(
        403,
        'PROXY_HOST_NOT_ALLOWED',
        'The host is not in the manifest network list.',
      );
    // LR-64 (OQ-114): code someone else wrote only reads, unless the user let it change things
    // at this host.
    if (
      ctx.writeHosts !== null &&
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      !isHostAllowed(url.host, ctx.writeHosts)
    )
      throw new AppError(
        403,
        'FORBIDDEN',
        `A pane someone else wrote only reads from ${url.host}. To let it change things there, switch it on in the pane’s settings.`,
      );
    // 5. Headers (and the body's size and encoding).
    const headers = templatedHeaders(req.headers);
    const reqBody = templatedBody(req, limits.proxyMaxRequestBytes);
    // 6. Placeholders: declared slot → bound → host allowed by the slot and by the secret.
    const refs = referencedSlots(req.url, url, headers, reqBody);
    const bound = await this.#checkSlots(user, ctx, url.host, refs);
    // SEC-34: a Google token goes to Google's own API hosts and nowhere else, whatever hosts the
    // pane and the key allow.
    if (refs.google.length > 0 && !isGoogleApiHost(url.host))
      throw new AppError(
        403,
        'PROXY_SECRET_HOST_MISMATCH',
        'A Google token is only sent to a googleapis.com host.',
      );
    // FR-17.3, SEC-29: the owner's GETs are remembered; a viewer may only repeat one of them.
    // LR-37: remembered only once the call passed the limits (below).
    const member = replayMember(req.method, url.template, headers);
    const remember =
      options.share !== true &&
      req.method === 'GET' &&
      ctx.instanceId !== null &&
      options.borrowed === undefined
        ? ctx.instanceId
        : null;
    if (options.share === true) {
      if (
        req.method !== 'GET' ||
        ctx.instanceId === null ||
        !(await this.#replayable(ctx.instanceId, member))
      )
        throw new AppError(
          403,
          'FORBIDDEN',
          'On a shared link, a pane can only repeat a call its owner’s pane made.',
        );
      // LR-12 (OQ-114): a watched link keeps the call alive; the 7 days count from the last view.
      await this.#renew(ctx.instanceId, member);
    }
    // LR-39: on a share the viewer's own `cache` is ignored: the owner's data is never older
    // than a minute because a viewer asked for an hour.
    const cacheSeconds = options.share === true ? SHARE_MIN_CACHE_SECONDS : req.cache;
    // OQ-136: on Free a call made with a key is one of the calls Free gets once; every other
    // call, on every plan, is one of the month's.
    const { plan, limits: planLimits } = await this.#billing.limits(user);
    const once = plan === 'free' && bound.length > 0;
    const log = {
      once,
      userId: user.id,
      instanceId: ctx.instanceId,
      paneId: ctx.paneId,
      method: req.method,
      host: url.host,
      urlTemplate: url.template,
    };
    // SEC-28: a GET with no secret and no credential header is answered the same for everyone.
    const shared = isShareable(req.method, headers, bound)
      ? publicCacheKey(req.method, url.template, headers)
      : undefined;
    // 8 (key). The key holds placeholders and secret ids, never values.
    const key =
      req.method === 'GET' && cacheSeconds > 0
        ? (shared ?? cacheKey(user.id, req.method, url.template, headers, bound))
        : undefined;
    const hit = async (cached: Shaped, how: 'cache' | 'stale' | 'coalesced') => {
      await this.#hitBudget(user.id, bodyBytes(cached));
      await this.#record(
        requestId,
        { ...log, status: cached.status, cacheHit: true },
        started,
        bodyBytes(cached),
        [],
      );
      if (how !== 'cache')
        this.#logger.debug({ requestId, host: url.host, how }, 'proxy shared answer');
      return { ...cached, fromCache: true, durationMs: elapsed(started) };
    };
    // LR-38: a viewer's call is answered from the cache, or with the failure the same call got
    // within the minute, before anything is taken from the owner's limits; one that must go
    // upstream also counts against the viewers' budget, half the owner's calls a minute.
    if (options.share === true && key !== undefined) {
      const early = (await this.#cached(key, cacheSeconds)) ?? (await this.#cached(failKey(key)));
      if (early !== undefined) return await hit(early, 'cache');
      await enforce(() =>
        this.#limiter.slidingWindow(
          `rl:share-upstream:${user.id}`,
          Math.max(1, Math.floor(planLimits.proxyPerMinute / 2)),
          60_000,
        ),
      );
    }

    // 7. Rate limit, quota and concurrency (fail closed).
    const release = await this.#acquire(user.id, planLimits, once);
    if (remember !== null) await this.#remember(remember, member);
    try {
      // 8. Cache (GET with cache > 0), no older than the asker's own `cache` (LR-39).
      const cached = key === undefined ? undefined : await this.#cached(key, cacheSeconds);
      if (cached !== undefined) return await hit(cached, 'cache');
      // The same shared request already on its way: wait for it instead of asking again.
      // Viewers of a shared link asking the same thing also wait for one call (FR-17.3).
      const flightKey = shared ?? (options.share === true ? key : undefined);
      const flight = flightKey === undefined ? undefined : this.#flights.get(flightKey);
      if (flight !== undefined) {
        const answer = await flight.catch(() => undefined);
        if (answer !== undefined) return await hit(answer, 'coalesced');
      }

      let response: ProxyResponse;
      /** Set once the request is handed to egress (LR-49: only such calls count). */
      let handedToEgress = false;
      let resolveFlight: ((v: Shaped | undefined) => void) | undefined;
      const mine =
        flightKey === undefined
          ? undefined
          : new Promise<Shaped | undefined>((resolve) => {
              resolveFlight = resolve;
            });
      if (flightKey !== undefined && mine !== undefined) this.#flights.set(flightKey, mine);
      try {
        // A shared request also counts against the API host's budget, shared by every user.
        if (shared !== undefined && !(await this.#hostBudget(url.host))) {
          const stale = await this.#cached(staleKey(shared));
          if (stale !== undefined) return await hit(stale, 'stale');
          throw rateLimited(HOST_BUSY_RETRY_SECONDS);
        }
        // 9. Decrypt and substitute.
        const values = await this.#decrypt(user.id, bound);
        // FR-07.10: each Google placeholder's token, asked for with the slot's key file.
        const tokens = await this.#googleTokens(requestId, refs, bound, values);
        const outgoing = substitute(
          url,
          headers,
          reqBody,
          values,
          limits.proxyMaxRequestBytes,
          limits.secretValueBytes,
          tokens,
        );
        // 10. Egress (it repeats the URL, host and address checks itself).
        let upstream;
        handedToEgress = true;
        try {
          upstream = await this.#egress.fetch({
            requestId,
            method: req.method,
            url: outgoing.url,
            headers: outgoing.headers,
            body: outgoing.body === null ? null : outgoing.body.toString('base64'),
            allowedHosts: ctx.manifest.network,
            timeoutMs: limits.proxyTimeoutMs,
            maxResponseBytes: limits.proxyMaxResponseBytes,
          });
        } catch (e) {
          // The API is down or slow: the last good shared answer, if there is one.
          const stale =
            shared !== undefined && e instanceof AppError && UPSTREAM_FAILURES.has(e.code)
              ? await this.#cached(staleKey(shared))
              : undefined;
          if (stale !== undefined) return await hit(stale, 'stale');
          throw e;
        }
        // 11. Scrub every injected value (SEC-04), each `user:password` a Basic placeholder built
        // from them (its base64 is the header the API saw), and each Google token (SEC-34).
        const shaped = shapeResponse(upstream, [
          ...values.values(),
          ...outgoing.credentials,
          ...tokens.values(),
        ]);
        if (shared !== undefined && (shaped.status === 429 || shaped.status >= 500)) {
          const stale = await this.#cached(staleKey(shared));
          if (stale !== undefined) return await hit(stale, 'stale');
        }
        response = { ...shaped, fromCache: false, durationMs: elapsed(started) };
        // 12. Cache store: 200s only, already scrubbed. A shared one is also kept an hour as the
        // last good answer, if it is small.
        if (key !== undefined && response.status === 200) {
          await this.#store(user.id, key, shaped, cacheSeconds);
          if (shared !== undefined && bodyBytes(shaped) <= STALE_MAX_BYTES)
            await this.#store(user.id, staleKey(shared), shaped, STALE_SECONDS);
        } else if (key !== undefined && options.share === true)
          // LR-38: a failure is kept a minute for viewers only, so repeating it costs nothing.
          await this.#store(user.id, failKey(key), shaped, SHARE_MIN_CACHE_SECONDS);
        resolveFlight?.(response.status === 200 ? shaped : undefined);
      } catch (e) {
        resolveFlight?.(undefined);
        const code = e instanceof AppError ? e.code : 'INTERNAL';
        await this.#record(
          requestId,
          {
            ...log,
            status: null,
            errorCode: code,
            cacheHit: false,
            counted: handedToEgress && !NEVER_SENT.has(code),
          },
          started,
          null,
          [],
        );
        throw e;
      } finally {
        resolveFlight?.(undefined);
        if (flightKey !== undefined && this.#flights.get(flightKey) === mine)
          this.#flights.delete(flightKey);
      }
      // 13. Log, usage counters, last_used_at.
      await this.#record(
        requestId,
        { ...log, status: response.status, cacheHit: false },
        started,
        bodyBytes(response),
        bound.map((b) => b.secretId),
      );
      // 14. Respond.
      return response;
    } finally {
      await release();
    }
  }

  // --- steps 1–2 ------------------------------------------------------------------------------

  async #context(user: User, context: ProxyRequest['context']): Promise<Context> {
    if (context.type === 'instance') {
      const { row, manifest } = await effectiveVersion(this.#repos, user.id, context.instanceId);
      // LR-51: a held copy makes no call, also from a frame that started before it was held.
      if (row.pane.heldAt !== null) throw paneHeld();
      const bindings = await this.#repos.bindings.listForInstance(user.id, context.instanceId);
      return {
        manifest,
        bindings: new Map(bindings.map((b) => [b.slot, b.secretId])),
        instanceId: row.instance.id,
        paneId: row.pane.id,
        writeHosts: writeHostsOf(row.pane),
      };
    }
    const pane = await this.#repos.panes.get(user.id, context.paneId);
    if (pane === undefined) throw notFound();
    const parsed = parseManifest(pane.draftManifest.raw, this.#config.limits.manifestBytes);
    if (!parsed.ok)
      throw new AppError(400, 'VALIDATION_FAILED', 'The draft manifest is not valid.', {
        errors: parsed.errors,
      });
    const bindings = await this.#repos.bindings.listForPreview(user.id, pane.id);
    return {
      manifest: parsed.value,
      bindings: new Map(bindings.map((b) => [b.slot, b.secretId])),
      instanceId: null,
      paneId: pane.id,
      writeHosts: writeHostsOf(pane),
    };
  }

  /** FR-20.5: the owner's placement, with the slots bound to the viewer's chosen secrets. */
  async #borrowedContext(
    borrowed: NonNullable<ProxyOptions['borrowed']>,
    context: ProxyRequest['context'],
  ): Promise<Context> {
    if (context.type !== 'instance') throw notFound();
    const { row, manifest } = await effectiveVersion(
      this.#repos,
      borrowed.ownerId,
      context.instanceId,
    );
    // Viewers' own keys only ever read (FR-20.5); the share route allows GET and HEAD only.
    return {
      manifest,
      bindings: borrowed.keys,
      instanceId: row.instance.id,
      paneId: row.pane.id,
      writeHosts: writeHostsOf(row.pane),
    };
  }

  // --- step 6 (SEC-15) ------------------------------------------------------------------------

  async #checkSlots(
    user: User,
    ctx: Context,
    host: string,
    refs: ReturnType<typeof referencedSlots>,
  ): Promise<Resolved[]> {
    if (refs.malformed)
      throw new AppError(
        400,
        'PROXY_SECRET_UNKNOWN_SLOT',
        'A {{secrets.NAME}} placeholder is malformed.',
      );
    // Per slot, in TDD order: declared in the manifest, then bound.
    const wanted: { slot: string; secretId: string; hosts: readonly string[] }[] = [];
    for (const slot of refs.slots) {
      const declared = Object.hasOwn(ctx.manifest.secrets, slot)
        ? ctx.manifest.secrets[slot]
        : undefined;
      if (declared === undefined)
        throw new AppError(400, 'PROXY_SECRET_UNKNOWN_SLOT', `The manifest names no key ${slot}.`);
      const secretId = ctx.bindings.get(slot);
      if (secretId === undefined) throw notBound(slot);
      wanted.push({ slot, secretId, hosts: declared.hosts });
    }
    const rows = new Map(
      (
        await this.#repos.secrets.getMany(
          user.id,
          wanted.map((w) => w.secretId),
        )
      ).map((s) => [s.id, s]),
    );
    // Then the host: allowed by the slot and by the vault secret (SEC-15).
    return wanted.map(({ slot, secretId, hosts }) => {
      const secret = rows.get(secretId);
      if (secret === undefined) throw notBound(slot);
      if (!isHostAllowed(host, hosts) || !isHostAllowed(host, secret.allowedHosts))
        throw new AppError(
          403,
          'PROXY_SECRET_HOST_MISMATCH',
          `Secret slot ${slot} may not be sent to this host.`,
        );
      // LR-64 (OQ-114): one header, unless the secret's owner allowed the address or the body.
      if (secret.placement !== 'anywhere' && refs.outsideHeaders.includes(slot))
        throw new AppError(
          403,
          'PROXY_SECRET_PLACEMENT',
          `The key for ${slot} may only go in a header. Its owner can allow the address and body in Keys.`,
        );
      if ((refs.headerUses.get(slot) ?? 0) > 1)
        throw new AppError(
          403,
          'PROXY_SECRET_PLACEMENT',
          `The key for ${slot} may go in one header only.`,
        );
      return { slot, secretId, updatedAt: secret.updatedAt, row: secret };
    });
  }

  // --- step 7 (SEC-19) ------------------------------------------------------------------------

  /**
   * `limits` are the user's plan's (FR-12.7). `once`: the call is one of those Free gets once
   * (OQ-136), so it is held to that count and not to the month's.
   */
  async #acquire(userId: string, limits: Limits, once: boolean): Promise<() => Promise<void>> {
    // Quota and in-flight first, the per-minute window last: a call turned away for being over
    // the concurrency limit must not use up the user's per-minute budget (found by TC-LD-002).
    // LR-45: one slot per call, each with its own deadline, so a call lost to a crash or a
    // restart frees its slot when its deadline passes, whatever other calls do meanwhile.
    const key = inflightKey(userId);
    const slot = `${this.#slotPrefix}:${String(this.#slotSeq++)}`;
    const now = this.#clock.now().getTime();
    const ttl = limits.proxyTimeoutMs + INFLIGHT_TTL_MARGIN_MS;
    let used: string | null;
    let inflight: number;
    try {
      used = await this.#redis.get(
        once ? usageOnceKey(userId) : usageKey(userId, this.#clock.now()),
      );
      const count = await this.#redis.eval(
        TAKE_SLOT,
        1,
        key,
        String(now),
        String(now + ttl),
        slot,
        String(ttl),
      );
      if (typeof count !== 'number') throw new Error('unexpected in-flight result');
      inflight = count;
    } catch (e) {
      this.#logger.warn({ err: errorSummary(e) }, 'proxy limits unavailable');
      throw rateLimited(UNAVAILABLE_RETRY_SECONDS);
    }
    // If Redis is unreachable now, the slot's deadline frees it instead.
    const release = () =>
      this.#bestEffort('proxy in-flight release', () => this.#redis.zrem(key, slot));
    if (Number(used ?? 0) >= (once ? FREE_ONCE.callsWithKeys : limits.proxyMonthly)) {
      await release();
      throw new AppError(
        429,
        'QUOTA_EXCEEDED',
        once
          ? 'Free’s calls with a key are used up. Panes that need no key keep running; a paid plan runs this one.'
          : 'The monthly proxy quota is used up.',
      );
    }
    if (inflight > limits.proxyInflight) {
      await release();
      throw rateLimited(1);
    }
    try {
      await enforce(() =>
        this.#limiter.slidingWindow(`rl:proxy:${userId}`, limits.proxyPerMinute, 60_000),
      );
    } catch (e) {
      await release();
      throw e;
    }
    return release;
  }

  // --- FR-17.3 (SEC-29) ------------------------------------------------------------------------

  /** Best effort: if Redis is down, the owner's call goes on and viewers just can't repeat it. */
  async #remember(instanceId: string, member: string) {
    const key = replayKey(instanceId);
    const now = this.#clock.now().getTime();
    await this.#bestEffort('share replay record', () =>
      this.#redis
        .multi()
        .zadd(key, now, member)
        .zremrangebyscore(key, '-inf', now - REPLAY_TTL_SECONDS * 1000)
        .zremrangebyrank(key, 0, -(REPLAY_MAX_MEMBERS + 1))
        .expire(key, REPLAY_TTL_SECONDS)
        .exec(),
    );
  }

  /**
   * LR-12: a viewer's repeat moves an existing call's time to now (`XX`: never adds one), so a TV
   * on a link keeps working while it is watched. Best effort, like recording.
   */
  async #renew(instanceId: string, member: string) {
    const key = replayKey(instanceId);
    await this.#bestEffort('share replay renew', () =>
      this.#redis
        .multi()
        .zadd(key, 'XX', this.#clock.now().getTime(), member)
        .expire(key, REPLAY_TTL_SECONDS)
        .exec(),
    );
  }

  /** Fails closed: without Redis, nothing is repeated. */
  async #replayable(instanceId: string, member: string): Promise<boolean> {
    try {
      const at = await this.#redis.zscore(replayKey(instanceId), member);
      return at !== null && Number(at) > this.#clock.now().getTime() - REPLAY_TTL_SECONDS * 1000;
    } catch (e) {
      this.#logger.warn({ err: errorSummary(e) }, 'share replay check unavailable');
      throw rateLimited(UNAVAILABLE_RETRY_SECONDS);
    }
  }

  /** SEC-19, SEC-28: one budget per API host for shared requests, across every user. */
  async #hostBudget(host: string): Promise<boolean> {
    try {
      const result = await this.#limiter.slidingWindow(
        `rl:host:${host}`,
        this.#config.limits.proxyPerHostPerMinute,
        60_000,
      );
      return result.allowed;
    } catch {
      return false; // fail closed: the last good answer, or 429
    }
  }

  // --- steps 8 and 12 -------------------------------------------------------------------------

  /** A cached answer; with `maxAgeSeconds`, only one stored at most that long ago (LR-39). */
  async #cached(
    key: string,
    maxAgeSeconds?: number,
  ): Promise<Omit<ProxyResponse, 'fromCache' | 'durationMs'> | undefined> {
    try {
      const raw = await this.#redis.get(key);
      if (raw === null) return undefined;
      const entry = StoredSchema.safeParse(JSON.parse(raw));
      if (!entry.success) return undefined;
      if (
        maxAgeSeconds !== undefined &&
        this.#clock.now().getTime() - entry.data.at > maxAgeSeconds * 1000
      )
        return undefined;
      return entry.data.v;
    } catch {
      return undefined; // a cache miss is always safe
    }
  }

  /**
   * LR-46: answers from the cache don't count in the month, but each one is sent again; an
   * account receives at most CACHE_HIT_BYTES_PER_DAY of them a day. Fails open: Redis trouble
   * must not refuse an answer already in hand.
   */
  async #hitBudget(userId: string, bytes: number): Promise<void> {
    const day = Math.floor(this.#clock.now().getTime() / 86_400_000);
    const key = `cache-hit-bytes:${userId}:${String(day)}`;
    let used: unknown;
    try {
      const results = await this.#redis
        .multi()
        .incrby(key, bytes)
        .expire(key, 2 * 86_400)
        .exec();
      used = results?.[0]?.[1];
    } catch (e) {
      this.#logger.warn({ err: errorSummary(e) }, 'cache hit budget unavailable');
      return;
    }
    if (typeof used === 'number' && used > CACHE_HIT_BYTES_PER_DAY)
      throw rateLimited(Math.ceil(((day + 1) * 86_400_000 - this.#clock.now().getTime()) / 1000));
  }

  /** Best effort, and bounded (LR-44): too big an answer, or past the account's hour, isn't kept. */
  async #store(
    userId: string,
    key: string,
    value: Omit<ProxyResponse, 'fromCache' | 'durationMs'>,
    seconds: number,
  ) {
    const json = JSON.stringify({ at: this.#clock.now().getTime(), v: value });
    const bytes = Buffer.byteLength(json, 'utf8');
    if (bytes > CACHE_MAX_BYTES) return;
    await this.#bestEffort('proxy cache store', async () => {
      const budget = cacheBytesKey(userId, this.#clock.now());
      const results = await this.#redis.multi().incrby(budget, bytes).expire(budget, 7200).exec();
      const used = results?.[0]?.[1];
      if (typeof used !== 'number' || used > CACHE_BYTES_PER_HOUR) return;
      await this.#redis.set(key, json, 'EX', seconds);
    });
  }

  // --- step 9 ---------------------------------------------------------------------------------

  async #decrypt(userId: string, bound: readonly Resolved[]): Promise<Map<string, string>> {
    const values = new Map<string, string>();
    if (bound.length === 0) return values;
    const dek = await this.#dataKeys.dekFor(userId);
    try {
      for (const { slot, row } of bound) {
        try {
          values.set(
            slot,
            decryptSecret({
              iv: row.iv,
              ciphertext: row.ciphertext,
              authTag: row.authTag,
              dek,
              userId,
              secretId: row.id,
            }),
          );
        } catch {
          // SEC-16: tampered or moved ciphertext. Nothing is injected; the id is safe to log.
          this.#logger.error({ secretId: row.id }, 'secret decryption failed');
          throw new AppError(500, 'INTERNAL');
        }
      }
    } finally {
      dek.fill(0);
    }
    return values;
  }

  /**
   * FR-07.10, SEC-34: a token for each `{{google:SLOT:scope}}`. A key file is never put into a
   * request as it is, so a slot that holds one can't also be used as `{{secrets.…}}` or in a
   * Basic placeholder. The messages name the slot, never the value.
   */
  async #googleTokens(
    requestId: string,
    refs: ReturnType<typeof referencedSlots>,
    bound: readonly Resolved[],
    values: ReadonlyMap<string, string>,
  ): Promise<Map<string, string>> {
    for (const slot of refs.direct)
      if (looksLikeGoogleKeyFile(values.get(slot) ?? ''))
        throw new AppError(
          400,
          'VALIDATION_FAILED',
          `The key for ${slot} is a Google key file, which is never sent as it is.`,
          {
            errors: [
              {
                path: 'request',
                message: `The key for ${slot} is a Google key file. Use {{google:${slot}:scope}} in a header: Dotpane sends a token made from the file, never the file.`,
              },
            ],
          },
        );
    const tokens = new Map<string, string>();
    for (const { slot, scope } of refs.google) {
      const secret = bound.find((b) => b.slot === slot);
      if (secret === undefined) throw notBound(slot);
      tokens.set(
        googleUseKey(slot, scope),
        await this.#google.tokenFor({
          requestId,
          slot,
          secretId: secret.secretId,
          updatedAt: secret.updatedAt,
          value: values.get(slot) ?? '',
          scope,
        }),
      );
    }
    return tokens;
  }

  // --- step 13 --------------------------------------------------------------------------------

  async #record(
    requestId: string,
    entry: {
      userId: string;
      instanceId: string | null;
      paneId: string;
      method: string;
      host: string;
      urlTemplate: string;
      status: number | null;
      errorCode?: string;
      cacheHit: boolean;
      /** False for a call that never left Dotpane (LR-49): logged, but not one of the month's. */
      counted?: boolean;
      /** OQ-136: counted among the calls Free gets once, not among the month's. */
      once?: boolean;
    },
    started: number,
    responseBytes: number | null,
    usedSecretIds: readonly string[],
  ): Promise<void> {
    const durationMs = elapsed(started);
    const now = this.#clock.now();
    // SEC-05: the URL is logged in templated form only.
    this.#logger.info(
      {
        requestId,
        // LR-49: who made the call, kept in the logs after the account's own rows are deleted.
        userId: entry.userId,
        method: entry.method,
        host: entry.host,
        urlTemplate: entry.urlTemplate,
        status: entry.status,
        errorCode: entry.errorCode ?? null,
        durationMs,
        cacheHit: entry.cacheHit,
      },
      'proxy call',
    );
    const { counted = true, once = false, ...row } = entry;
    await this.#bestEffort('proxy log write', () =>
      this.#repos.proxyLogs.insert({
        ...row,
        errorCode: entry.errorCode ?? null,
        durationMs,
        responseBytes,
        createdAt: now,
      }),
    );
    // A cached answer never left Dotpane, so it isn't one of the month's calls (FR-12.7): it
    // counts only as a cache hit. Nor is a call refused before it reached the API (LR-49).
    const counter = entry.cacheHit
      ? usageHitsKey(entry.userId, now)
      : counted
        ? once
          ? usageOnceKey(entry.userId)
          : usageKey(entry.userId, now)
        : undefined;
    if (counter !== undefined)
      await this.#bestEffort('usage counter update', () =>
        this.#redis
          .multi()
          .incr(counter)
          .expire(counter, once && !entry.cacheHit ? USAGE_ONCE_TTL_SECONDS : USAGE_TTL_SECONDS)
          .exec(),
      );
    await this.#touchLastUsed(entry.userId, usedSecretIds, now);
  }

  /** `secrets.last_used_at`, at most once a minute per secret (TDD §8.2 step 13). */
  async #touchLastUsed(userId: string, secretIds: readonly string[], now: Date): Promise<void> {
    const due: string[] = [];
    for (const id of new Set(secretIds)) {
      const key = `lastused:${id}`;
      try {
        const previous = await this.#redis.get(key);
        if (previous !== null && now.getTime() - Number(previous) < LAST_USED_DEBOUNCE_MS) continue;
        await this.#redis.set(key, String(now.getTime()), 'PX', 60 * 60 * 1000);
      } catch {
        // Without Redis, write anyway: last_used_at is metadata, not a limit.
      }
      due.push(id);
    }
    if (due.length === 0) return;
    await this.#bestEffort('last_used_at update', () =>
      this.#repos.secrets.touchLastUsed(userId, due, now),
    );
  }

  /** Bookkeeping that must never fail a proxy call. Logs the error's name and code only. */
  async #bestEffort(what: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.#logger.warn({ err: errorSummary(e) }, `${what} failed`);
    }
  }
}

const notBound = (slot: string) =>
  new AppError(409, 'PROXY_SECRET_NOT_BOUND', `No key is set for ${slot}.`);

function errorSummary(e: unknown): { name: string; code?: string } {
  if (!(e instanceof Error)) return { name: typeof e };
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' ? { name: e.name, code } : { name: e.name };
}

function bodyBytes(r: Pick<ProxyResponse, 'body' | 'bodyEncoding'>): number {
  return Buffer.byteLength(r.body, r.bodyEncoding === 'text' ? 'utf8' : 'base64');
}

function elapsed(started: number): number {
  return Math.max(0, Math.round(performance.now() - started));
}
