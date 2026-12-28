// The secrets vault (FR-08, TDD §10). Values are write-only: they are encrypted under the user's
// DEK with AAD bound to user and row, and never returned, logged or audited (SEC-03, SEC-16).
import { encryptSecret } from '@dotpane/crypto';
import {
  authRepository,
  type Db,
  isUniqueViolation,
  type Repositories,
  type User,
} from '@dotpane/db';
import { galleryIndex, keyServices } from '@dotpane/gallery';
import {
  type CreateSecretRequestSchema,
  type KeyServicesResponseSchema,
  type SecretSummary,
  type SecretUsagesResponseSchema,
  type UpdateSecretRequestSchema,
  isWeakSecret,
  SECRET_WRITES_PER_HOUR,
  secretHint,
  utf8ByteLength,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { uuidv7 } from 'uuidv7';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { deleteMatching, proxyCachePattern } from '../redis/keys.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CONFIG, DB, LOGGER, RATE_LIMITER, REDIS, REPOS } from '../tokens.ts';
import { DataKeyService } from './data-keys.service.ts';

interface Row {
  id: string;
  name: string;
  hint: string;
  weak: boolean;
  allowedHosts: string[];
  placement: 'header' | 'anywhere';
  lastUsedAt: Date | null;
}

// Read from the Gallery's panes once: they don't change while the api runs.
let services: z.infer<typeof KeyServicesResponseSchema> | undefined;

function summary(row: Row, bindingCount: number): SecretSummary {
  return {
    id: row.id,
    name: row.name,
    hint: row.hint,
    weak: row.weak,
    allowedHosts: row.allowedHosts,
    placement: row.placement,
    bindingCount,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class SecretsService {
  readonly #repos: Repositories;
  readonly #db: Db;
  readonly #redis: Redis;
  readonly #config: Config;
  readonly #logger: Logger;
  readonly #dataKeys: DataKeyService;
  readonly #billing: BillingService;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(REPOS) repos: Repositories,
    @Inject(DB) db: Db,
    @Inject(REDIS) redis: Redis,
    @Inject(CONFIG) config: Config,
    @Inject(LOGGER) logger: Logger,
    @Inject(DataKeyService) dataKeys: DataKeyService,
    @Inject(BillingService) billing: BillingService,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#billing = billing;
    this.#limiter = limiter;
    this.#repos = repos;
    this.#db = db;
    this.#redis = redis;
    this.#config = config;
    this.#logger = logger;
    this.#dataKeys = dataKeys;
  }

  /** FR-08.3: metadata only, never the value. */
  async list(user: User): Promise<SecretSummary[]> {
    const rows = await this.#repos.secrets.list(user.id);
    return rows.map((r) => summary(r, r.bindingCount));
  }

  /** OQ-116: when each secret was added and the panes that use it, for the Keys page. */
  async usages(user: User): Promise<z.infer<typeof SecretUsagesResponseSchema>> {
    const [rows, used] = await Promise.all([
      this.#repos.secrets.list(user.id),
      this.#repos.secrets.usagesByUser(user.id),
    ]);
    return {
      secrets: rows.map((row) => ({
        secretId: row.id,
        createdAt: row.createdAt.toISOString(),
        panes: used
          .filter((u) => u.secretId === row.id)
          .map((u) => ({
            paneId: u.paneId,
            paneName: u.paneName,
            gallerySlug: u.gallerySlug,
            canvasId: u.canvasId,
            canvasName: u.canvasName,
          })),
      })),
    };
  }

  /** OQ-116: the services the Gallery's panes take a key for. The same for every user. */
  services(): z.infer<typeof KeyServicesResponseSchema> {
    services ??= { services: keyServices(galleryIndex()) };
    return services;
  }

  async create(
    user: User,
    body: z.infer<typeof CreateSecretRequestSchema>,
    ip: string | null,
  ): Promise<SecretSummary> {
    this.#checkLimits(body.value, body.allowedHosts);
    await this.#writeLimit(user.id);
    const id = uuidv7();
    const sealed = await this.#seal(user.id, id, body.value);
    let row;
    try {
      row = await this.#repos.secrets.create(
        user.id,
        {
          id,
          name: body.name,
          ...sealed,
          hint: secretHint(body.value),
          weak: isWeakSecret(body.value),
          allowedHosts: body.allowedHosts,
          placement: body.placement ?? 'header',
        },
        { limit: (await this.#billing.limits(user)).limits.secretsPerUser },
      );
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      throw new AppError(409, 'VALIDATION_FAILED', 'You already have a key with this name.', {
        errors: [{ path: 'name', message: 'already exists' }],
      });
    }
    await this.#audit(user.id, 'secret.create', row, ip);
    return summary(row, 0);
  }

  /** FR-08.1: value and/or allowed hosts. The DEK cache and the user's proxy cache are cleared. */
  async update(
    user: User,
    secretId: string,
    body: z.infer<typeof UpdateSecretRequestSchema>,
    ip: string | null,
  ): Promise<SecretSummary> {
    const existing = await this.#repos.secrets.get(user.id, secretId);
    if (existing === undefined) throw notFound();
    this.#checkLimits(body.value, body.allowedHosts);
    await this.#writeLimit(user.id);
    const patch =
      body.value === undefined
        ? {}
        : {
            ...(await this.#seal(user.id, secretId, body.value)),
            hint: secretHint(body.value),
            weak: isWeakSecret(body.value),
          };
    const row = await this.#repos.secrets.update(user.id, secretId, {
      ...patch,
      ...(body.allowedHosts === undefined ? {} : { allowedHosts: body.allowedHosts }),
      // LR-64: where the value may go; the proxy reads it on every call.
      ...(body.placement === undefined ? {} : { placement: body.placement }),
    });
    if (row === undefined) throw notFound();
    this.#dataKeys.evict(user.id);
    await this.#invalidateProxyCache(user.id);
    await this.#audit(user.id, 'secret.update', row, ip, {
      valueChanged: body.value !== undefined,
      ...(body.placement === undefined ? {} : { placement: body.placement }),
    });
    const listed = await this.#repos.secrets.list(user.id);
    return summary(row, listed.find((s) => s.id === secretId)?.bindingCount ?? 0);
  }

  /** FR-08.4: a secret bound to instances needs `confirm`; its bindings go with it. */
  async remove(user: User, secretId: string, confirm: boolean, ip: string | null): Promise<void> {
    const secret = await this.#repos.secrets.get(user.id, secretId);
    if (secret === undefined) throw notFound();
    if (!confirm) {
      const usages = await this.#repos.secrets.usages(user.id, secretId);
      if (usages.length > 0)
        throw new AppError(
          409,
          'SECRET_IN_USE',
          'These panes use this key. Confirm to delete it.',
          {
            usages,
          },
        );
    }
    if (!(await this.#repos.secrets.remove(user.id, secretId))) throw notFound();
    await this.#invalidateProxyCache(user.id);
    await this.#audit(user.id, 'secret.delete', secret, ip);
  }

  /** The env-configurable limits (FR-08.5); the shared schema enforces the defaults. */
  #checkLimits(value: string | undefined, hosts: readonly string[] | undefined): void {
    const { secretValueBytes, hostsPerSecret } = this.#config.limits;
    const errors = [];
    if (value !== undefined && utf8ByteLength(value) > secretValueBytes)
      errors.push({ path: 'value', message: `must be at most ${String(secretValueBytes)} bytes` });
    if (hosts !== undefined && hosts.length > hostsPerSecret)
      errors.push({ path: 'allowedHosts', message: `at most ${String(hostsPerSecret)} hosts` });
    if (errors.length > 0)
      throw new AppError(400, 'VALIDATION_FAILED', 'The request body is invalid.', { errors });
  }

  async #seal(userId: string, secretId: string, value: string) {
    const dek = await this.#dataKeys.dekFor(userId);
    try {
      return encryptSecret({ dek, plaintext: value, userId, secretId });
    } finally {
      dek.fill(0);
    }
  }

  async #invalidateProxyCache(userId: string): Promise<void> {
    try {
      await deleteMatching(this.#redis, proxyCachePattern(userId));
    } catch (err) {
      // Entries expire within the maximum cache time (FR-07.4); the change itself succeeded.
      this.#logger.error({ err, userId }, 'secrets: proxy cache invalidation failed');
    }
  }

  /** LR-52: each change writes an audit row kept a year, so an hour's changes are capped. */
  #writeLimit(userId: string): Promise<void> {
    return enforce(() =>
      this.#limiter.fixedWindow(`rl:secret-writes:${userId}`, SECRET_WRITES_PER_HOUR, 3_600_000),
    );
  }

  /** TC-SC-012: the audit meta holds the name and hosts, never the value or its hint. */
  #audit(
    userId: string,
    action: 'secret.create' | 'secret.update' | 'secret.delete',
    row: { id: string; name: string; allowedHosts: string[] },
    ip: string | null,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    return authRepository(this.#db).audit.record({
      userId,
      action,
      targetType: 'secret',
      targetId: row.id,
      meta: { name: row.name, allowedHosts: row.allowedHosts, ...extra },
      ip,
    });
  }
}
