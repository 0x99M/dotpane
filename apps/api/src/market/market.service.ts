// The Marketplace for buyers (FR-15, SEC-26): public reads of published listings (never their
// code), free adds, keys (Dotpane's, or a store's checked with the store), reports, and updates
// of a buyer's copy. Every copy is one of the buyer's own panes and counts against their limit.
import { sha256Hex } from '@dotpane/crypto';
import {
  addCopy,
  authRepository,
  type Db,
  keyByHash,
  type Listing,
  listingWithCode,
  type ListingVersion,
  MarketConflict,
  type Pane,
  profileByHandle,
  publishedListing,
  publishedListings,
  redemptionAccess,
  type Repositories,
  reportListing,
  setCopyVersion,
  shownPicture,
  shownPictureIndex,
  type User,
} from '@dotpane/db';
import {
  type AddCopiesResponseSchema,
  canonicalJson,
  LICENSE_TEXT,
  type ListingPictureKind,
  type ListingPicturesResponseSchema,
  type Manifest,
  ManifestSchema,
  MARKET,
  type MarketQuerySchema,
  type PublicListing,
  type PublicListingSummary,
  type RedeemCheckResponseSchema,
  type SellerPageSchema,
} from '@dotpane/shared';
import { Inject, Injectable } from '@nestjs/common';
import type * as z from 'zod';

import { BillingService } from '../billing/billing.service.ts';
import type { Clock } from '../clock.ts';
import type { Config } from '../config/env.ts';
import { notFound } from '../http/params.ts';
import { AppError } from '../http/problem.ts';
import { storedManifest } from '../panes/manifest.ts';
import { versionContent } from '../panes/panes.service.ts';
import { enforce, type RateLimiter } from '../ratelimit/rate-limiter.ts';
import { CLOCK, CONFIG, DB, RATE_LIMITER, REPOS, STORES } from '../tokens.ts';
import type { StoreName, StoreVerifier } from './stores.ts';

const HOUR_MS = 3_600_000;

type Resolved =
  | {
      kind: 'dotpane';
      keyId: string;
      maxAccounts: number;
      expiresAt: Date | null;
      found: { listing: Listing; version: ListingVersion }[];
    }
  | {
      kind: StoreName;
      storeKeyHash: string;
      found: { listing: Listing; version: ListingVersion }[];
    };

const keyRefused = (message: string) =>
  new AppError(422, 'VALIDATION_FAILED', message, { errors: [{ path: 'key', message }] });

/** What a pane reaches, from its manifest (SEC-26: shown before anyone adds it). */
export function reachOf(manifest: unknown): { hosts: string[]; secrets: string[] } {
  const m = storedManifest(manifest);
  return { hosts: [...m.network], secrets: Object.keys(m.secrets) };
}

export function summaryOf(
  listing: Listing,
  seller: { handle: string; displayName: string },
  manifest: unknown,
): PublicListingSummary {
  return {
    id: listing.id,
    name: listing.name,
    summary: listing.summary,
    tags: listing.tags,
    access: listing.access,
    seller,
    reach: reachOf(manifest),
    version: listing.latestVersion ?? 1,
    updatedAt: listing.updatedAt.toISOString(),
  };
}

/** The license text a buyer accepts. */
export const licenseTextOf = (listing: Pick<Listing, 'license' | 'licenseText'>) =>
  listing.license === 'custom' ? listing.licenseText : LICENSE_TEXT[listing.license];

@Injectable()
export class MarketService {
  readonly #db: Db;
  readonly #repos: Repositories;
  readonly #clock: Clock;
  readonly #limiter: RateLimiter;
  readonly #stores: StoreVerifier;
  readonly #billing: BillingService;
  readonly #config: Config;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REPOS) repos: Repositories,
    @Inject(CLOCK) clock: Clock,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(STORES) stores: StoreVerifier,
    @Inject(BillingService) billing: BillingService,
    @Inject(CONFIG) config: Config,
  ) {
    this.#config = config;
    this.#db = db;
    this.#repos = repos;
    this.#clock = clock;
    this.#limiter = limiter;
    this.#stores = stores;
    this.#billing = billing;
  }

  // --- public ----------------------------------------------------------------------------------

  async publicRead(ip: string | null): Promise<void> {
    await enforce(() =>
      this.#limiter.slidingWindow(
        `rl:market:${ip ?? 'unknown'}`,
        MARKET.publicReadsPerMinute,
        60_000,
      ),
    );
  }

  /** Pictures are many to a page and kept by browsers: they have a limit of their own. */
  async pictureRead(ip: string | null): Promise<void> {
    await enforce(() =>
      this.#limiter.slidingWindow(
        `rl:market:pictures:${ip ?? 'unknown'}`,
        MARKET.pictureReadsPerMinute,
        60_000,
      ),
    );
  }

  /** FR-15.10: which published listings have pictures, of their approved version. */
  async pictures(): Promise<z.infer<typeof ListingPicturesResponseSchema>> {
    const byListing = new Map<string, { version: number; kinds: ListingPictureKind[] }>();
    for (const row of await shownPictureIndex(this.#db)) {
      const entry = byListing.get(row.listingId) ?? { version: row.version, kinds: [] };
      entry.kinds.push(row.kind);
      byListing.set(row.listingId, entry);
    }
    return { listings: [...byListing].map(([listingId, p]) => ({ listingId, ...p })) };
  }

  /** One picture of a published listing's approved version; anything else is not found. */
  async picture(listingId: string, kind: ListingPictureKind) {
    const picture = await shownPicture(this.#db, listingId, kind);
    if (picture === undefined) throw notFound();
    return picture;
  }

  async browse(query: z.infer<typeof MarketQuerySchema>): Promise<PublicListingSummary[]> {
    const { page, ...filter } = query;
    const rows = await publishedListings(this.#db, {
      ...filter,
      limit: MARKET.browsePageSize,
      offset: (page ?? 0) * MARKET.browsePageSize,
    });
    return rows.map((r) => summaryOf(r.listing, r.seller, r.manifest));
  }

  async listing(listingId: string): Promise<PublicListing> {
    const row = await publishedListing(this.#db, listingId);
    if (row === undefined) throw notFound();
    return this.#publicListing(row.listing, row.seller, row.manifest, {
      storeUrl: row.sellerProfile.storeUrl,
      versions: row.versions,
    });
  }

  async seller(handle: string): Promise<z.infer<typeof SellerPageSchema>> {
    const profile = await profileByHandle(this.#db, handle.toLowerCase());
    if (profile === undefined) throw notFound();
    const rows = await publishedListings(this.#db, {
      handle: profile.handle,
      limit: MARKET.browsePageSize,
    });
    return {
      handle: profile.handle,
      displayName: profile.displayName,
      bio: profile.bio,
      storeUrl: profile.storeUrl,
      since: profile.createdAt.toISOString(),
      listings: rows.map((r) => summaryOf(r.listing, r.seller, r.manifest)),
    };
  }

  #publicListing(
    listing: Listing,
    seller: { handle: string; displayName: string },
    manifest: unknown,
    extra: {
      storeUrl: string | null;
      versions: { number: number; notes: string; createdAt: Date }[];
    },
  ): PublicListing {
    return {
      ...summaryOf(listing, seller, manifest),
      description: listing.description,
      license: listing.license,
      licenseText: licenseTextOf(listing),
      buyUrl: listing.buyUrl ?? extra.storeUrl,
      storeKeys: [
        ...(listing.gumroadProductId === null ? [] : (['gumroad'] as const)),
        ...(listing.lemonSqueezyProductId === null ? [] : (['lemonsqueezy'] as const)),
      ],
      versions: extra.versions.map((v) => ({
        number: v.number,
        notes: v.notes,
        at: v.createdAt.toISOString(),
      })),
    };
  }

  // --- buying ----------------------------------------------------------------------------------

  /** FR-15.4: a free listing, added in one click once its license is accepted. */
  async addFree(
    user: User,
    listingId: string,
    acceptedLicense: true,
    ip: string | null,
  ): Promise<z.infer<typeof AddCopiesResponseSchema>> {
    const found = await listingWithCode(this.#db, listingId);
    if (found?.listing.access !== 'free') throw notFound();
    const paneId = await this.#add(user, found, { kind: 'free' });
    await authRepository(this.#db).audit.record({
      userId: user.id,
      action: 'listing.add',
      targetType: 'listing',
      targetId: listingId,
      meta: { acceptedLicense, license: found.listing.license },
      ip,
    });
    return { panes: [{ paneId, listingId, name: found.listing.name }] };
  }

  async check(
    user: User,
    ip: string | null,
    key: string,
    listingId: string | undefined,
  ): Promise<z.infer<typeof RedeemCheckResponseSchema>> {
    const r = await this.#resolve(user, ip, key, listingId);
    const listings = await Promise.all(r.found.map((f) => this.listing(f.listing.id)));
    return {
      listings,
      kind: r.kind,
      expiresAt: r.kind === 'dotpane' ? (r.expiresAt?.toISOString() ?? null) : null,
    };
  }

  /** FR-15.5/15.6: every pane the key opens, as the buyer's own panes, in one go each. */
  async redeem(
    user: User,
    ip: string | null,
    key: string,
    listingId: string | undefined,
  ): Promise<z.infer<typeof AddCopiesResponseSchema>> {
    const r = await this.#resolve(user, ip, key, listingId);
    const added: { paneId: string; listingId: string; name: string }[] = [];
    let already = 0;
    for (const f of r.found) {
      try {
        const paneId = await this.#add(
          user,
          f,
          r.kind === 'dotpane'
            ? { kind: 'key', keyId: r.keyId, maxAccounts: r.maxAccounts }
            : { kind: 'store', store: r.kind, storeKeyHash: r.storeKeyHash },
        );
        added.push({ paneId, listingId: f.listing.id, name: f.listing.name });
      } catch (e) {
        if (e instanceof AppError && e.code === 'VALIDATION_FAILED' && e.status === 409) {
          already += 1;
          continue;
        }
        throw e;
      }
    }
    if (added.length === 0 && already > 0)
      throw new AppError(409, 'VALIDATION_FAILED', 'You already added these panes with this key.');
    await authRepository(this.#db)
      .audit.record({
        userId: user.id,
        action: 'key.redeem',
        targetType: 'listing',
        targetId: r.found[0]?.listing.id ?? '',
        meta: { kind: r.kind, listings: added.map((a) => a.listingId) },
        ip,
      })
      .catch(() => undefined);
    return { panes: added };
  }

  async #add(
    user: User,
    found: { listing: Listing; version: ListingVersion },
    access: Parameters<typeof addCopy>[2]['access'],
  ): Promise<string> {
    const { listing, version } = found;
    const manifest = storedManifest(version.manifest);
    const code = { html: version.html, css: version.css, js: version.js };
    const paneLimit = (await this.#billing.limits(user)).limits.panesPerUser;
    try {
      const { paneId } = await addCopy(
        this.#db,
        user.id,
        {
          listingId: listing.id,
          listingVersion: version.number,
          copy: {
            name: listing.name,
            ...code,
            manifestText: version.manifestText,
            version: versionContent(code, manifest),
          },
          access,
        },
        { paneLimit },
      );
      return paneId;
    } catch (e) {
      if (!(e instanceof MarketConflict)) throw e;
      switch (e.reason) {
        case 'limit_reached':
          throw new AppError(409, 'LIMIT_REACHED', 'You have reached the pane limit of your plan.');
        case 'key_used_up':
          throw keyRefused('This key has been used by as many accounts as it allows.');
        case 'store_key_used':
          throw keyRefused('This key has already been used on another Dotpane account.');
        default:
          throw new AppError(
            409,
            'VALIDATION_FAILED',
            'You already added this pane with this key.',
          );
      }
    }
  }

  /** Every check and redemption counts against the user and the IP (SEC-26). */
  async #resolve(
    user: User,
    ip: string | null,
    raw: string,
    listingId: string | undefined,
  ): Promise<Resolved> {
    await enforce(() =>
      this.#limiter.slidingWindow(`rl:redeem:${user.id}`, MARKET.redeemAttemptsPerHour, HOUR_MS),
    );
    await enforce(() =>
      this.#limiter.slidingWindow(
        `rl:redeem-ip:${ip ?? 'unknown'}`,
        MARKET.redeemAttemptsPerHourPerIp,
        HOUR_MS,
      ),
    );
    const key = raw.trim();
    const upper = key.toUpperCase();
    if (MARKET.keyPattern.test(upper)) {
      const row = await keyByHash(this.#db, sha256Hex(upper));
      if (row === undefined) throw keyRefused('This key isn’t valid.');
      if (row.revokedAt !== null) throw keyRefused('The seller revoked this key.');
      if (row.expiresAt !== null && row.expiresAt <= this.#clock.now())
        throw keyRefused('This key has expired.');
      const ids =
        listingId === undefined ? row.listingIds : row.listingIds.filter((id) => id === listingId);
      const found = (await Promise.all(ids.map((id) => listingWithCode(this.#db, id)))).filter(
        (f) => f !== undefined,
      );
      if (found.length === 0) throw keyRefused('This key isn’t valid for this pane.');
      return {
        kind: 'dotpane',
        keyId: row.id,
        maxAccounts: row.maxAccounts,
        expiresAt: row.expiresAt,
        found,
      };
    }
    if (listingId === undefined)
      throw keyRefused('This isn’t a Dotpane key. Open the pane’s page and enter it there.');
    const found = await listingWithCode(this.#db, listingId);
    if (found?.listing.access !== 'key') throw notFound();
    const stores: [StoreName, string | null][] = [
      ['gumroad', found.listing.gumroadProductId],
      ['lemonsqueezy', found.listing.lemonSqueezyProductId],
    ];
    let unavailable = false;
    for (const [store, productId] of stores) {
      if (productId === null) continue;
      // One budget per store across every user: all checks leave from the api's address, and
      // the stores limit by address (SEC-19).
      const budget = await this.#limiter
        .slidingWindow(`rl:store:${store}`, this.#config.limits.storeChecksPerMinute, 60_000)
        .catch(() => ({ allowed: false as const, retryAfterSeconds: 60 }));
      if (!budget.allowed)
        throw new AppError(
          503,
          'BILLING_UNAVAILABLE',
          'Many keys are being checked with this store right now. Try again in a minute.',
        );
      const answer = await this.#stores.check(store, productId, key);
      if (answer === 'valid')
        return {
          kind: store,
          // The key itself is never kept: its hash makes one key serve one account.
          storeKeyHash: sha256Hex(canonicalJson({ store, productId, key })),
          found: [found],
        };
      if (answer === 'unavailable') unavailable = true;
    }
    if (unavailable)
      throw new AppError(503, 'BILLING_UNAVAILABLE', 'The store didn’t answer. Try again soon.');
    throw keyRefused('This key isn’t valid for this pane.');
  }

  async report(user: User, listingId: string, reason: string, ip: string | null): Promise<void> {
    const row = await publishedListing(this.#db, listingId);
    if (row === undefined) throw notFound();
    if (await reportListing(this.#db, listingId, user.id, reason))
      await authRepository(this.#db).audit.record({
        userId: user.id,
        action: 'listing.report',
        targetType: 'listing',
        targetId: listingId,
        ip,
      });
  }

  // --- a buyer's copy --------------------------------------------------------------------------

  /**
   * FR-15.7: the newest version of the listing into a buyer's copy, as its next pane version.
   * Earlier versions stay in the pane's history; unsaved changes block it so nothing is lost.
   */
  /** LR-50: the newer version on offer, and what it adds to the copy (hosts, key slots). */
  async updateOffer(user: User, paneId: string) {
    const pane = await this.#repos.panes.get(user.id, paneId);
    if (pane?.listingId === null || pane?.listingId === undefined || pane.listingVersion === null)
      throw notFound();
    const found = await listingWithCode(this.#db, pane.listingId);
    if (found === undefined || found.version.number <= pane.listingVersion)
      throw new AppError(409, 'VALIDATION_FAILED', 'There is no newer version of this pane.');
    const latest =
      pane.latestVersionNumber === null
        ? undefined
        : await this.#repos.versions.get(user.id, pane.id, pane.latestVersionNumber);
    const now = latest === undefined ? undefined : storedManifest(latest.manifest);
    const next = storedManifest(found.version.manifest);
    const had = new Set(now?.network ?? []);
    const hadSlots = new Set(Object.keys(now?.secrets ?? {}));
    return {
      version: pane.listingVersion,
      latestVersion: found.version.number,
      addedHosts: next.network.filter((h) => !had.has(h)).sort(),
      addedSlots: Object.keys(next.secrets)
        .filter((s) => !hadSlots.has(s))
        .sort(),
    };
  }

  async updateCopy(
    user: User,
    paneId: string,
    seen?: number,
  ): Promise<{ version: number; paneVersion: number }> {
    const pane = await this.#repos.panes.get(user.id, paneId);
    if (pane?.listingId === null || pane?.listingId === undefined || pane.listingVersion === null)
      throw notFound();
    const found = await listingWithCode(this.#db, pane.listingId);
    if (found === undefined || found.version.number <= pane.listingVersion)
      throw new AppError(409, 'VALIDATION_FAILED', 'There is no newer version of this pane.');
    // LR-50: the buyer agreed to the version they were shown, not to one published since.
    if (seen !== undefined && seen !== found.version.number)
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'The seller published another version since. Look at what it adds first.',
      );
    await this.#mayUpdate(user, pane);
    if (await this.#hasUnsavedChanges(user, pane))
      throw new AppError(
        409,
        'VALIDATION_FAILED',
        'This pane has changes that aren’t saved as a version. Save them first, then update.',
      );
    const { version } = found;
    const code = { html: version.html, css: version.css, js: version.js };
    await this.#repos.panes.saveDraft(user.id, paneId, {
      ...code,
      manifestText: version.manifestText,
    });
    const saved = await this.#repos.versions.create(user.id, paneId, {
      ...code,
      ...versionContent(code, storedManifest(version.manifest)),
    });
    if (saved === undefined) throw notFound();
    await setCopyVersion(this.#db, user.id, paneId, version.number);
    // LR-59, LR-50: the buyer accepted it after the dialog showed what it adds.
    await this.#repos.instances.followLatest(user.id, paneId);
    return { version: version.number, paneVersion: saved.number };
  }

  /** A revoked or expired Dotpane key ends updates; a free listing and a store key don't. */
  async #mayUpdate(user: User, pane: Pane): Promise<void> {
    if (pane.redemptionId === null) return;
    const access = await redemptionAccess(this.#db, user.id, pane.redemptionId);
    const key = access?.key;
    if (key?.revokedAt !== null && key?.revokedAt !== undefined)
      throw new AppError(403, 'FORBIDDEN', 'The seller revoked the key for this pane.');
    if (
      key?.expiresAt !== null &&
      key?.expiresAt !== undefined &&
      key.expiresAt <= this.#clock.now()
    )
      throw new AppError(403, 'FORBIDDEN', 'The key for this pane has expired.');
  }

  /** True when the draft isn't exactly the latest version (compared as Save version would). */
  async #hasUnsavedChanges(user: User, pane: Pane): Promise<boolean> {
    if (pane.latestVersionNumber === null) return true;
    const latest = await this.#repos.versions.get(user.id, pane.id, pane.latestVersionNumber);
    if (latest === undefined) return true;
    let manifest: Manifest;
    try {
      const parsed = ManifestSchema.safeParse(JSON.parse(pane.draftManifest.raw));
      if (!parsed.success) return true;
      manifest = parsed.data;
    } catch {
      return true;
    }
    const draft = { html: pane.draftHtml, css: pane.draftCss, js: pane.draftJs };
    return versionContent(draft, manifest).contentHash !== latest.contentHash;
  }
}
