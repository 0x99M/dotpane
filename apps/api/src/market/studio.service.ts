// The Seller studio (FR-15, SEC-26): Ultra sellers' profile, listings, publishing, keys and
// stats. Every read and write is scoped to the seller (SEC-11). Publishing copies a saved
// version of the seller's own pane, never a Gallery copy or someone else's Marketplace copy, and
// refuses code another seller already published.
import { randomFromAlphabet, sha256Hex } from '@dotpane/crypto';
import {
  authRepository,
  codeTakenByAnotherSeller,
  createKeys,
  createListing,
  type Db,
  isUniqueViolation,
  listingSources,
  type Listing,
  MarketConflict,
  profileOf,
  publishVersion,
  removeListing,
  type Repositories,
  revokeKey,
  saveProfile,
  sellerKeys,
  sellerListing,
  sellerListings,
  type SellerListingRow,
  sellerStats,
  setListingPicture,
  updateListing,
  versionPictures,
  type User,
} from '@dotpane/db';
import {
  type CreateKeysRequestSchema,
  type CreateListingRequestSchema,
  isMarketplaceCopy,
  type ListingPictureKind,
  type ListingPictureSavedSchema,
  MARKET,
  readImage,
  type SaveSellerProfileRequestSchema,
  type SellerListing,
  type SellerProfile,
  type StudioSourcesResponseSchema,
  type UpdateListingRequestSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CLOCK, DB, RATE_LIMITER, REPOS } from '../tokens.ts';
import { reachOf } from './market.service.ts';

const DAY_MS = 86_400_000;

/** LR-51 (OQ-114): an account the operator stopped selling can't use the studio at all. */
function sellingOpen(user: User): void {
  if (user.sellingBlockedAt !== null)
    throw new AppError(
      403,
      'FORBIDDEN',
      'Selling is switched off for this account. Write to support@dotpane.com if you think this is a mistake.',
    );
}
const STATS_MONTHS = 6;

const toSellerListing = (l: Listing & Partial<Pick<SellerListingRow, 'buyers' | 'copies'>>) =>
  ({
    id: l.id,
    paneId: l.sourcePaneId,
    name: l.name,
    summary: l.summary,
    description: l.description,
    tags: l.tags,
    access: l.access,
    license: l.license,
    licenseText: l.licenseText,
    buyUrl: l.buyUrl,
    gumroadProductId: l.gumroadProductId,
    lemonSqueezyProductId: l.lemonSqueezyProductId,
    status: l.status === 'published' ? 'published' : 'draft',
    latestVersion: l.latestVersion,
    // LR-51: the version buyers see; a newer latestVersion waits for review.
    liveVersion: l.approvedVersion,
    buyers: l.buyers ?? 0,
    copies: l.copies ?? 0,
    updatedAt: l.updatedAt.toISOString(),
  }) satisfies SellerListing;

/** A new Dotpane key: `DP-` and four groups of four (MARKET.keyPattern). */
export function newKey(): string {
  const body = randomFromAlphabet(MARKET.keyAlphabet, 16);
  return `DP-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}-${body.slice(12)}`;
}

@Injectable()
export class StudioService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #clock: Clock;
  readonly #billing: BillingService;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(CLOCK) clock: Clock,
    @Inject(BillingService) billing: BillingService,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#db = db;
    this.#repos = repos;
    this.#clock = clock;
    this.#billing = billing;
    this.#limiter = limiter;
  }

  /** FR-15.1: the Seller studio is Ultra's. A seller who leaves Ultra keeps what is published. */
  async #requireUltra(user: User): Promise<void> {
    if ((await this.#billing.plan(user)) !== 'ultra')
      throw new AppError(403, 'FORBIDDEN', 'Selling on the Marketplace is on the Ultra plan.');
  }

  // --- profile ---------------------------------------------------------------------------------

  async profile(user: User): Promise<SellerProfile | null> {
    sellingOpen(user);
    const p = await profileOf(this.#db, user.id);
    return p === undefined
      ? null
      : { handle: p.handle, displayName: p.displayName, bio: p.bio, storeUrl: p.storeUrl };
  }

  async saveProfile(
    user: User,
    body: z.infer<typeof SaveSellerProfileRequestSchema>,
  ): Promise<SellerProfile> {
    sellingOpen(user);
    await this.#requireUltra(user);
    try {
      const p = await saveProfile(this.#db, user.id, body);
      return { handle: p.handle, displayName: p.displayName, bio: p.bio, storeUrl: p.storeUrl };
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      throw new AppError(409, 'VALIDATION_FAILED', 'That handle is taken.', {
        errors: [{ path: 'handle', message: 'taken' }],
      });
    }
  }

  // --- listings --------------------------------------------------------------------------------

  async listings(user: User): Promise<SellerListing[]> {
    sellingOpen(user);
    return (await sellerListings(this.#db, user.id)).map(toSellerListing);
  }

  /**
   * OQ-116: where each listing stands against its pane, for "Publish version N" and for what a
   * new version would change. Hashes stay here; the answer says only whether they differ.
   */
  async sources(user: User): Promise<z.infer<typeof StudioSourcesResponseSchema>> {
    sellingOpen(user);
    const rows = await listingSources(this.#db, user.id);
    return {
      listings: rows.map((r) => ({
        listingId: r.listingId,
        paneVersion: r.paneVersion,
        changed: r.paneHash !== null && r.paneHash !== r.listedHash,
        reaches: r.listedHash === null ? null : reachOf(r.listedManifest).hosts,
      })),
    };
  }

  async create(
    user: User,
    body: z.infer<typeof CreateListingRequestSchema>,
  ): Promise<SellerListing> {
    sellingOpen(user);
    await this.#requireUltra(user);
    await this.#publishable(user, body.paneId);
    const { paneId, ...input } = body;
    try {
      return toSellerListing(
        await createListing(this.#db, user.id, paneId, input, { limit: MARKET.maxListings }),
      );
    } catch (e) {
      if (e instanceof MarketConflict && e.reason === 'listing_limit_reached')
        throw new AppError(
          409,
          'LIMIT_REACHED',
          `You can have up to ${String(MARKET.maxListings)} listings.`,
        );
      throw e;
    }
  }

  async update(
    user: User,
    listingId: string,
    body: z.infer<typeof UpdateListingRequestSchema>,
  ): Promise<SellerListing> {
    sellingOpen(user);
    await this.#requireUltra(user);
    const current = await sellerListing(this.#db, user.id, listingId);
    if (current === undefined) throw notFound();
    if (body.paneId !== undefined) await this.#publishable(user, body.paneId);
    const { paneId, ...input } = body;
    const license = input.license ?? current.license;
    const text = input.licenseText ?? current.licenseText;
    if (license === 'custom' && text === '')
      throw new AppError(422, 'VALIDATION_FAILED', 'Write your license.', {
        errors: [{ path: 'licenseText', message: 'write your license' }],
      });
    const row = await updateListing(this.#db, user.id, listingId, {
      ...input,
      ...(paneId === undefined ? {} : { sourcePaneId: paneId }),
    });
    if (row === undefined) throw notFound();
    return toSellerListing(row);
  }

  async remove(user: User, listingId: string, ip: string | null): Promise<void> {
    sellingOpen(user);
    if (!(await removeListing(this.#db, listingId, user.id))) throw notFound();
    await authRepository(this.#db).audit.record({
      userId: user.id,
      action: 'listing.remove',
      targetType: 'listing',
      targetId: listingId,
      ip,
    });
  }

  /**
   * FR-15.3: publishes the source pane's latest saved version as the listing's next version.
   * Needs a profile (buyers find sellers by it), and code no other seller published.
   */
  async publish(
    user: User,
    listingId: string,
    notes: string,
    ip: string | null,
  ): Promise<{ listing: SellerListing; version: number }> {
    sellingOpen(user);
    await this.#requireUltra(user);
    if ((await profileOf(this.#db, user.id)) === undefined)
      throw new AppError(409, 'VALIDATION_FAILED', 'Set up your seller profile first.');
    const listing = await sellerListing(this.#db, user.id, listingId);
    if (listing === undefined) throw notFound();
    if (listing.sourcePaneId === null)
      throw new AppError(409, 'VALIDATION_FAILED', 'Choose the pane to publish.');
    const pane = await this.#publishable(user, listing.sourcePaneId);
    const version = await this.#repos.versions.get(user.id, pane.id, pane.latestVersionNumber ?? 0);
    if (version === undefined)
      throw new AppError(409, 'VALIDATION_FAILED', 'Save a version of the pane first.');
    if (await codeTakenByAnotherSeller(this.#db, user.id, version.contentHash))
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'Another seller already published this code. Only publish panes you made.',
      );
    const published = await publishVersion(this.#db, user.id, listingId, {
      html: version.html,
      css: version.css,
      js: version.js,
      manifestText: JSON.stringify(version.manifest, null, 2),
      manifest: version.manifest,
      codeHash: version.contentHash,
      notes,
    });
    if (published === undefined) throw notFound();
    if (published === 'unchanged')
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'This code is already published. Save a new version of the pane first.',
      );
    await authRepository(this.#db).audit.record({
      userId: user.id,
      action: 'listing.publish',
      targetType: 'listing',
      targetId: listingId,
      meta: { version: published.number },
      ip,
    });
    return { listing: toSellerListing(published.listing), version: published.number };
  }

  // --- pictures (FR-15.10, OQ-117, SEC-33) -----------------------------------------------------

  /**
   * One picture of the version that waits for review. What the bytes are is read from the bytes:
   * a still PNG or WebP within the limits, or the picture is refused.
   */
  async setPicture(
    user: User,
    listingId: string,
    kind: ListingPictureKind,
    data: string,
  ): Promise<z.infer<typeof ListingPictureSavedSchema>> {
    sellingOpen(user);
    await this.#requireUltra(user);
    await enforce(() =>
      this.#limiter.slidingWindow(
        `rl:market:pictures:${user.id}`,
        MARKET.pictureWritesPerHour,
        3_600_000,
      ),
    );
    const refused = (message: string) =>
      new AppError(422, 'VALIDATION_FAILED', message, { errors: [{ path: 'data', message }] });
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length === 0 || bytes.length > MARKET.pictureMaxBytes)
      throw refused(`A picture can be at most ${String(MARKET.pictureMaxBytes / 1024)} KB.`);
    const info = readImage(bytes);
    if (info === undefined) throw refused('That is not a PNG or WebP picture.');
    const sides = [info.width, info.height];
    if (sides.some((s) => s < MARKET.pictureMinSide || s > MARKET.pictureMaxSide))
      throw refused(
        `A picture is between ${String(MARKET.pictureMinSide)} and ${String(MARKET.pictureMaxSide)} pixels on each side.`,
      );
    const saved = await setListingPicture(this.#db, user.id, listingId, kind, {
      ...info,
      bytes,
      sha256: sha256Hex(bytes),
    });
    if (saved === undefined) throw notFound();
    if (saved === 'not_waiting')
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'Pictures belong to a version in review. Publish a new version to change them.',
      );
    return { version: saved.version, kind, width: info.width, height: info.height };
  }

  /** The seller's own pictures of their newest version, in review or live. */
  async pictures(user: User, listingId: string) {
    sellingOpen(user);
    const listing = await sellerListing(this.#db, user.id, listingId);
    if (listing === undefined) throw notFound();
    return listing.latestVersion === null
      ? []
      : versionPictures(this.#db, listingId, listing.latestVersion);
  }

  /** The seller's own pane with a saved version, made by them (not copied from Dotpane or another seller). */
  async #publishable(user: User, paneId: string) {
    const pane = await this.#repos.panes.get(user.id, paneId);
    if (pane === undefined) throw notFound();
    if (pane.gallerySlug !== null)
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'Gallery panes are Dotpane’s and can’t be sold.',
      );
    if (isMarketplaceCopy(pane)) {
      // A copy of the user's own listing is theirs to publish. A copy whose listing is gone
      // (its seller closed their account) never was.
      const own =
        pane.listingId === null
          ? undefined
          : await sellerListing(this.#db, user.id, pane.listingId);
      if (own === undefined)
        throw new AppError(
          409,
          'VALIDATION_FAILED',
          'This pane came from another seller. Only publish panes you made.',
        );
    }
    if (pane.latestVersionNumber === null)
      throw new AppError(409, 'VALIDATION_FAILED', 'Save a version of the pane first.');
    return pane;
  }

  // --- keys ------------------------------------------------------------------------------------

  /** FR-15.5: a batch of keys, returned once; only their hashes are kept. */
  async createKeys(
    user: User,
    body: z.infer<typeof CreateKeysRequestSchema>,
    ip: string | null,
  ): Promise<{ keys: string[] }> {
    sellingOpen(user);
    await this.#requireUltra(user);
    const keys = Array.from({ length: body.count }, newKey);
    const ok = await createKeys(
      this.#db,
      user.id,
      {
        listingIds: [...new Set(body.listingIds)],
        keys: keys.map((k) => ({ hash: sha256Hex(k), prefix: k.slice(0, MARKET.keyPrefixLength) })),
        maxAccounts: body.maxAccounts,
        expiresAt:
          body.expiresInDays === null
            ? null
            : new Date(this.#clock.now().getTime() + body.expiresInDays * DAY_MS),
      },
      MARKET.keysPerSeller,
    );
    if (ok === 'limit_reached')
      throw new AppError(
        409,
        'LIMIT_REACHED',
        `A seller can hold ${MARKET.keysPerSeller.toLocaleString('en')} keys in all, revoked ones included. Write to support@dotpane.com for more.`,
      );
    if (!ok)
      throw new AppError(
        422,
        'VALIDATION_FAILED',
        'Keys are for your own listings that need a key.',
        {
          errors: [{ path: 'listingIds', message: 'not your key listings' }],
        },
      );
    await authRepository(this.#db).audit.record({
      userId: user.id,
      action: 'key.create',
      targetType: 'listing',
      targetId: body.listingIds.join(','),
      meta: { count: body.count, maxAccounts: body.maxAccounts },
      ip,
    });
    return { keys };
  }

  async keys(user: User, listingId: string | undefined) {
    sellingOpen(user);
    const rows = await sellerKeys(this.#db, user.id, { listingId, limit: 1000 });
    return rows.map((k) => ({
      id: k.id,
      prefix: k.prefix,
      listingIds: k.listingIds,
      maxAccounts: k.maxAccounts,
      redemptions: k.redemptions,
      expiresAt: k.expiresAt?.toISOString() ?? null,
      revokedAt: k.revokedAt?.toISOString() ?? null,
      createdAt: k.createdAt.toISOString(),
      lastRedeemedAt: k.lastRedeemedAt?.toISOString() ?? null,
    }));
  }

  async revokeKey(user: User, keyId: string, ip: string | null): Promise<void> {
    sellingOpen(user);
    if (!(await revokeKey(this.#db, user.id, keyId, this.#clock.now()))) throw notFound();
    await authRepository(this.#db).audit.record({
      userId: user.id,
      action: 'key.revoke',
      targetType: 'key',
      targetId: keyId,
      ip,
    });
  }

  // --- stats -----------------------------------------------------------------------------------

  async stats(user: User) {
    sellingOpen(user);
    const now = this.#clock.now();
    const since = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (STATS_MONTHS - 1), 1),
    );
    return sellerStats(this.#db, user.id, since);
  }
}
