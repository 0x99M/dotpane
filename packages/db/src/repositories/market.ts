// The Marketplace (FR-15, SEC-26). Seller reads and writes are scoped by the seller's user id;
// public reads return published listings only, and never their code (the code goes only into a
// buyer's own copy). A key is known only by its SHA-256.
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';

import type { Db, DbOrTx } from '../client.ts';
import {
  keyRedemptions,
  licenseKeyListings,
  licenseKeys,
  listingPictures,
  listingReports,
  listings,
  listingVersions,
  panes,
  paneVersions,
  previewBindings,
  sellerProfiles,
  users,
} from '../schema.ts';

export type SellerProfile = typeof sellerProfiles.$inferSelect;
export type Listing = typeof listings.$inferSelect;
export type ListingVersion = typeof listingVersions.$inferSelect;

/** LR-01: a switched-off seller's listings are not served. */
const sellerActive = sql`not exists (select 1 from users u where u.id = ${listings.sellerId} and u.disabled_at is not null)`;

/**
 * LR-51: what buyers see of a listing: its approved version stands for its latest, so the public
 * routes, adding a copy and updates name only what the operator approved.
 */
const live = (listing: Listing): Listing => ({
  ...listing,
  latestVersion: listing.approvedVersion,
});
export type LicenseKey = typeof licenseKeys.$inferSelect;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** A Marketplace rule checked inside the transaction; the api maps `reason` to its answer. */
export class MarketConflict extends Error {
  readonly reason:
    | 'limit_reached'
    | 'listing_limit_reached'
    | 'key_used_up'
    | 'already_redeemed'
    | 'store_key_used';
  constructor(reason: MarketConflict['reason']) {
    super(reason);
    this.name = 'MarketConflict';
    this.reason = reason;
  }
}

async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
}

/** The SQL LIKE pattern for a search word, with its own wildcards escaped. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// --- profiles ----------------------------------------------------------------------------------

export async function profileOf(db: Db, userId: string): Promise<SellerProfile | undefined> {
  const [row] = await db.select().from(sellerProfiles).where(eq(sellerProfiles.userId, userId));
  return row;
}

export async function profileByHandle(db: Db, handle: string): Promise<SellerProfile | undefined> {
  const [row] = await db.select().from(sellerProfiles).where(eq(sellerProfiles.handle, handle));
  return row;
}

/** Creates or replaces the seller's profile; a taken handle throws the unique violation. */
export async function saveProfile(
  db: Db,
  userId: string,
  input: { handle: string; displayName: string; bio: string; storeUrl: string | null },
): Promise<SellerProfile> {
  const [row] = await db
    .insert(sellerProfiles)
    .values({ userId, ...input })
    .onConflictDoUpdate({
      target: sellerProfiles.userId,
      set: { ...input, updatedAt: new Date() },
    })
    .returning();
  if (row === undefined) throw new Error('upsert returned nothing');
  return row;
}

// --- a seller's listings -----------------------------------------------------------------------

export interface SellerListingRow extends Listing {
  buyers: number;
  copies: number;
}

export async function sellerListings(db: Db, sellerId: string): Promise<SellerListingRow[]> {
  // LR-32: count only this seller's listings' buyers and copies, by the indexes, not every
  // redemption and pane in the system.
  const own = db.select({ id: listings.id }).from(listings).where(eq(listings.sellerId, sellerId));
  const buyers = db
    .select({ listingId: keyRedemptions.listingId, n: count().as('buyer_count') })
    .from(keyRedemptions)
    .where(inArray(keyRedemptions.listingId, own))
    .groupBy(keyRedemptions.listingId)
    .as('b');
  const copies = db
    .select({ listingId: panes.listingId, n: count().as('copy_count') })
    .from(panes)
    .where(inArray(panes.listingId, own))
    .groupBy(panes.listingId)
    .as('c');
  const rows = await db
    .select({ l: listings, buyers: buyers.n, copies: copies.n })
    .from(listings)
    .leftJoin(buyers, eq(buyers.listingId, listings.id))
    .leftJoin(copies, eq(copies.listingId, listings.id))
    .where(and(eq(listings.sellerId, sellerId), ne(listings.status, 'removed')))
    .orderBy(desc(listings.updatedAt));
  // A listing nobody bought has no row in the joined counts: null, not 0, at run time.
  const n = (v: number | null) => v ?? 0;
  return rows.map((r) => ({ ...r.l, buyers: n(r.buyers), copies: n(r.copies) }));
}

/**
 * OQ-116: each of the seller's listings beside the pane it is published from: the pane's newest
 * saved version and its code's hash, and the hash and manifest of the listing's newest version.
 * The pane is joined only when it is the seller's own.
 */
export async function listingSources(db: Db, sellerId: string) {
  return db
    .select({
      listingId: listings.id,
      paneVersion: paneVersions.number,
      paneHash: paneVersions.contentHash,
      listedHash: listingVersions.codeHash,
      listedManifest: listingVersions.manifest,
    })
    .from(listings)
    .leftJoin(
      listingVersions,
      and(
        eq(listingVersions.listingId, listings.id),
        eq(listingVersions.number, listings.latestVersion),
      ),
    )
    .leftJoin(panes, and(eq(panes.id, listings.sourcePaneId), eq(panes.userId, sellerId)))
    .leftJoin(
      paneVersions,
      and(eq(paneVersions.paneId, panes.id), eq(paneVersions.number, panes.latestVersionNumber)),
    )
    .where(and(eq(listings.sellerId, sellerId), ne(listings.status, 'removed')));
}

export async function sellerListing(
  db: Db,
  sellerId: string,
  listingId: string,
): Promise<Listing | undefined> {
  const [row] = await db
    .select()
    .from(listings)
    .where(
      and(
        eq(listings.id, listingId),
        eq(listings.sellerId, sellerId),
        ne(listings.status, 'removed'),
      ),
    );
  return row;
}

export type ListingInput = Pick<
  Listing,
  | 'name'
  | 'summary'
  | 'description'
  | 'tags'
  | 'access'
  | 'license'
  | 'licenseText'
  | 'buyUrl'
  | 'gumroadProductId'
  | 'lemonSqueezyProductId'
>;

/** A draft listing; `limit` counts the seller's listings that aren't removed, under a lock. */
export async function createListing(
  db: Db,
  sellerId: string,
  sourcePaneId: string,
  input: ListingInput,
  options: { limit: number },
): Promise<Listing> {
  return db.transaction(async (tx) => {
    await lockUser(tx, sellerId);
    const [n] = await tx
      .select({ n: count() })
      .from(listings)
      .where(and(eq(listings.sellerId, sellerId), ne(listings.status, 'removed')));
    if ((n?.n ?? 0) >= options.limit) throw new MarketConflict('listing_limit_reached');
    const [row] = await tx
      .insert(listings)
      .values({ sellerId, sourcePaneId, ...input, status: 'draft' })
      .returning();
    if (row === undefined) throw new Error('insert returned nothing');
    return row;
  });
}

export async function updateListing(
  db: Db,
  sellerId: string,
  listingId: string,
  input: { [K in keyof ListingInput]?: ListingInput[K] | undefined } & {
    sourcePaneId?: string | undefined;
  },
): Promise<Listing | undefined> {
  // Only the fields given change.
  const set = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  const [row] = await db
    .update(listings)
    .set({ ...set, updatedAt: new Date() })
    .where(
      and(
        eq(listings.id, listingId),
        eq(listings.sellerId, sellerId),
        ne(listings.status, 'removed'),
      ),
    )
    .returning();
  return row;
}

/** Appends the next version and publishes the listing, serialised per listing (row lock). */
export async function publishVersion(
  db: Db,
  sellerId: string,
  listingId: string,
  version: Omit<ListingVersion, 'listingId' | 'number' | 'createdAt'>,
): Promise<{ listing: Listing; number: number } | 'unchanged' | undefined> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.id, listingId),
          eq(listings.sellerId, sellerId),
          ne(listings.status, 'removed'),
        ),
      )
      .for('update');
    if (current === undefined) return undefined;
    // LR-52: the same code again is no new version (each one is a full copy of the code).
    if (current.latestVersion !== null && current.status === 'published') {
      const [latest] = await tx
        .select({ codeHash: listingVersions.codeHash })
        .from(listingVersions)
        .where(
          and(
            eq(listingVersions.listingId, listingId),
            eq(listingVersions.number, current.latestVersion),
          ),
        );
      if (latest?.codeHash === version.codeHash) return 'unchanged';
    }
    const number = (current.latestVersion ?? 0) + 1;
    await tx.insert(listingVersions).values({ listingId, number, ...version });
    const [listing] = await tx
      .update(listings)
      .set({ latestVersion: number, status: 'published', updatedAt: new Date() })
      .where(eq(listings.id, listingId))
      .returning();
    if (listing === undefined) throw new Error('update returned nothing');
    return { listing, number };
  });
}

/**
 * Takes a listing off the Marketplace. Buyers' copies stay; its keys stop working. LR-51: when the
 * operator removes it (no `sellerId`), every copy is held: it doesn't run until its buyer keeps
 * it, and its editor-preview keys are disconnected. A seller removing their own listing holds
 * nothing.
 */
export async function removeListing(
  db: Db,
  listingId: string,
  sellerId?: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(listings)
      .set({ status: 'removed', updatedAt: new Date() })
      .where(
        and(
          eq(listings.id, listingId),
          sellerId === undefined ? undefined : eq(listings.sellerId, sellerId),
          ne(listings.status, 'removed'),
        ),
      )
      .returning({ id: listings.id });
    if (rows.length !== 1) return false;
    if (sellerId === undefined) await holdCopies(tx, [listingId]);
    return true;
  });
}

async function holdCopies(tx: DbOrTx, listingIds: readonly string[]): Promise<void> {
  if (listingIds.length === 0) return;
  const held = await tx
    .update(panes)
    .set({ heldAt: new Date() })
    .where(and(inArray(panes.listingId, [...listingIds]), isNull(panes.heldAt)))
    .returning({ id: panes.id });
  if (held.length > 0)
    await tx.delete(previewBindings).where(
      inArray(
        previewBindings.paneId,
        held.map((p) => p.id),
      ),
    );
}

/** LR-51: the buyer keeps a held copy; it runs again. False: no such held copy of theirs. */
export async function keepCopy(db: Db, userId: string, paneId: string): Promise<boolean> {
  const rows = await db
    .update(panes)
    .set({ heldAt: null, updatedAt: new Date() })
    .where(and(eq(panes.id, paneId), eq(panes.userId, userId), sql`${panes.heldAt} is not null`))
    .returning({ id: panes.id });
  return rows.length === 1;
}

/** LR-51: listings with a version waiting for the operator, oldest wait first. */
export async function pendingListings(db: Db, limit: number) {
  return db
    .select({
      id: listings.id,
      name: listings.name,
      access: listings.access,
      latestVersion: listings.latestVersion,
      approvedVersion: listings.approvedVersion,
      handle: sellerProfiles.handle,
      email: users.email,
      at: listingVersions.createdAt,
      manifest: listingVersions.manifest,
    })
    .from(listings)
    .innerJoin(users, eq(users.id, listings.sellerId))
    .leftJoin(sellerProfiles, eq(sellerProfiles.userId, listings.sellerId))
    .innerJoin(
      listingVersions,
      and(
        eq(listingVersions.listingId, listings.id),
        eq(listingVersions.number, listings.latestVersion),
      ),
    )
    .where(
      and(
        eq(listings.status, 'published'),
        sql`(${listings.approvedVersion} is null or ${listings.approvedVersion} < ${listings.latestVersion})`,
      ),
    )
    .orderBy(asc(listingVersions.createdAt))
    .limit(limit);
}

/** LR-51: one version's code and manifest, for the operator to read before approving it. */
export async function listingVersion(db: Db, listingId: string, number: number) {
  const [row] = await db
    .select({ listing: listings, version: listingVersions })
    .from(listingVersions)
    .innerJoin(listings, eq(listings.id, listingVersions.listingId))
    .where(and(eq(listingVersions.listingId, listingId), eq(listingVersions.number, number)));
  return row;
}

/**
 * LR-51: the operator approves `version`, which must be the listing's newest (the one they read);
 * the Marketplace then shows it. False: not a published listing, or a newer version came since.
 */
export async function approveListing(db: Db, listingId: string, version: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(listings)
      .set({ approvedVersion: version, updatedAt: new Date() })
      .where(
        and(
          eq(listings.id, listingId),
          eq(listings.status, 'published'),
          eq(listings.latestVersion, version),
        ),
      )
      .returning({ id: listings.id });
    if (rows.length !== 1) return false;
    // OQ-117: only the approved version's pictures are ever shown, so older ones go.
    await tx
      .delete(listingPictures)
      .where(and(eq(listingPictures.listingId, listingId), lt(listingPictures.version, version)));
    return true;
  });
}

// --- Pictures (FR-15.10, OQ-117, SEC-33) ---------------------------------------------------------

export type ListingPictureKind = (typeof listingPictures.$inferSelect)['kind'];
export type ListingPicture = typeof listingPictures.$inferSelect;

/**
 * Sets one picture of the seller's listing: of its newest version, and only while that version
 * waits for review, so what the Marketplace shows is always what the operator saw. Returns the
 * version, 'not_waiting' when there is nothing in review, or undefined when the listing isn't
 * this seller's (SEC-11).
 */
export async function setListingPicture(
  db: Db,
  sellerId: string,
  listingId: string,
  kind: ListingPictureKind,
  picture: Pick<ListingPicture, 'mime' | 'width' | 'height' | 'bytes' | 'sha256'>,
): Promise<{ version: number } | 'not_waiting' | undefined> {
  return db.transaction(async (tx) => {
    const [listing] = await tx
      .select({
        latestVersion: listings.latestVersion,
        approvedVersion: listings.approvedVersion,
      })
      .from(listings)
      .where(
        and(
          eq(listings.id, listingId),
          eq(listings.sellerId, sellerId),
          eq(listings.status, 'published'),
        ),
      )
      .for('update');
    if (listing === undefined) return undefined;
    const version = listing.latestVersion;
    if (version === null || (listing.approvedVersion ?? 0) >= version) return 'not_waiting';
    await tx
      .insert(listingPictures)
      .values({ listingId, version, kind, ...picture })
      .onConflictDoUpdate({
        target: [listingPictures.listingId, listingPictures.version, listingPictures.kind],
        set: { ...picture, createdAt: new Date() },
      });
    return { version };
  });
}

/** The pictures the Marketplace may show: a published listing's, of its approved version. */
const shownPictures = (db: DbOrTx) =>
  db
    .select({
      listingId: listingPictures.listingId,
      version: listingPictures.version,
      kind: listingPictures.kind,
    })
    .from(listingPictures)
    .innerJoin(
      listings,
      and(
        eq(listings.id, listingPictures.listingId),
        eq(listings.status, 'published'),
        eq(listings.approvedVersion, listingPictures.version),
      ),
    )
    .innerJoin(sellerProfiles, eq(sellerProfiles.userId, listings.sellerId));

/** Which published listings have pictures (never their bytes). */
export async function shownPictureIndex(
  db: Db,
): Promise<{ listingId: string; version: number; kind: ListingPictureKind }[]> {
  return shownPictures(db).orderBy(asc(listingPictures.listingId), asc(listingPictures.kind));
}

/** One picture the Marketplace may show, with its bytes. */
export async function shownPicture(
  db: Db,
  listingId: string,
  kind: ListingPictureKind,
): Promise<Pick<ListingPicture, 'mime' | 'bytes' | 'sha256' | 'version'> | undefined> {
  const [row] = await db
    .select({
      mime: listingPictures.mime,
      bytes: listingPictures.bytes,
      sha256: listingPictures.sha256,
      version: listingPictures.version,
    })
    .from(listingPictures)
    .innerJoin(
      listings,
      and(
        eq(listings.id, listingPictures.listingId),
        eq(listings.status, 'published'),
        eq(listings.approvedVersion, listingPictures.version),
      ),
    )
    .innerJoin(sellerProfiles, eq(sellerProfiles.userId, listings.sellerId))
    .where(and(eq(listingPictures.listingId, listingId), eq(listingPictures.kind, kind)));
  return row;
}

/** A version's pictures, whatever its state: for the seller who made them and the operator's review. */
export async function versionPictures(
  db: Db,
  listingId: string,
  version: number,
): Promise<ListingPicture[]> {
  return db
    .select()
    .from(listingPictures)
    .where(and(eq(listingPictures.listingId, listingId), eq(listingPictures.version, version)))
    .orderBy(asc(listingPictures.kind));
}

/**
 * LR-51: stops an account selling: its studio closes, and every listing of its is removed as by
 * the operator (copies held). Returns how many listings were removed, or undefined for no such
 * account.
 */
export async function blockSeller(
  db: Db,
  email: string,
): Promise<{ userId: string; removed: number } | undefined> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .update(users)
      .set({ sellingBlockedAt: sql`coalesce(${users.sellingBlockedAt}, now())` })
      .where(eq(users.email, email))
      .returning({ id: users.id });
    if (user === undefined) return undefined;
    const removed = await tx
      .update(listings)
      .set({ status: 'removed', updatedAt: new Date() })
      .where(and(eq(listings.sellerId, user.id), ne(listings.status, 'removed')))
      .returning({ id: listings.id });
    await holdCopies(
      tx,
      removed.map((l) => l.id),
    );
    return { userId: user.id, removed: removed.length };
  });
}

/** LR-51: lets an account sell again. Its removed listings stay removed. */
export async function unblockSeller(db: Db, email: string): Promise<string | undefined> {
  const [row] = await db
    .update(users)
    .set({ sellingBlockedAt: null })
    .where(eq(users.email, email))
    .returning({ id: users.id });
  return row?.id;
}

/** True when another seller already published exactly this code (FR-15.3). */
export async function codeTakenByAnotherSeller(
  db: Db,
  sellerId: string,
  codeHash: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: listings.id })
    .from(listingVersions)
    .innerJoin(listings, eq(listings.id, listingVersions.listingId))
    .where(and(eq(listingVersions.codeHash, codeHash), ne(listings.sellerId, sellerId)))
    .limit(1);
  return row !== undefined;
}

// --- public reads ------------------------------------------------------------------------------

export interface PublicListingRow {
  listing: Listing;
  seller: Pick<SellerProfile, 'handle' | 'displayName'>;
  manifest: unknown;
}

/**
 * Published listings whose seller has a profile. LR-54: newest publish first (an edit that
 * publishes nothing doesn't move a listing up), a page at a time; every word of `q` must match the
 * name, summary, tags or the seller's handle or display name.
 */
export async function publishedListings(
  db: Db,
  filter: {
    q?: string | undefined;
    access?: 'free' | 'key' | undefined;
    handle?: string | undefined;
    limit: number;
    offset?: number;
  },
): Promise<PublicListingRow[]> {
  const words = (filter.q ?? '')
    .split(/\s+/u)
    .filter((w) => w !== '')
    .slice(0, 10);
  const rows = await db
    .select({
      listing: listings,
      handle: sellerProfiles.handle,
      displayName: sellerProfiles.displayName,
      manifest: listingVersions.manifest,
    })
    .from(listings)
    .innerJoin(sellerProfiles, eq(sellerProfiles.userId, listings.sellerId))
    .innerJoin(
      listingVersions,
      and(
        eq(listingVersions.listingId, listings.id),
        // LR-51: the Marketplace shows the version the operator approved, never a newer one.
        eq(listingVersions.number, listings.approvedVersion),
      ),
    )
    .where(
      and(
        eq(listings.status, 'published'),
        sellerActive,
        filter.access === undefined ? undefined : eq(listings.access, filter.access),
        filter.handle === undefined ? undefined : eq(sellerProfiles.handle, filter.handle),
        ...words.map((w) =>
          or(
            ilike(listings.name, like(w)),
            ilike(listings.summary, like(w)),
            ilike(sql`${listings.tags}::text`, like(w)),
            ilike(sellerProfiles.handle, like(w)),
            ilike(sellerProfiles.displayName, like(w)),
          ),
        ),
      ),
    )
    .orderBy(desc(listingVersions.createdAt), desc(listings.id))
    .limit(filter.limit)
    .offset(filter.offset ?? 0);
  return rows.map((r) => ({
    listing: live(r.listing),
    seller: { handle: r.handle, displayName: r.displayName },
    manifest: r.manifest,
  }));
}

export async function publishedListing(
  db: Db,
  listingId: string,
): Promise<
  | (PublicListingRow & {
      sellerProfile: SellerProfile;
      versions: Pick<ListingVersion, 'number' | 'notes' | 'createdAt'>[];
    })
  | undefined
> {
  const [row] = await db
    .select({ listing: listings, profile: sellerProfiles, manifest: listingVersions.manifest })
    .from(listings)
    .innerJoin(sellerProfiles, eq(sellerProfiles.userId, listings.sellerId))
    .innerJoin(
      listingVersions,
      and(
        eq(listingVersions.listingId, listings.id),
        // LR-51: the Marketplace shows the version the operator approved, never a newer one.
        eq(listingVersions.number, listings.approvedVersion),
      ),
    )
    .where(and(eq(listings.id, listingId), eq(listings.status, 'published'), sellerActive));
  if (row === undefined) return undefined;
  const versions = await db
    .select({
      number: listingVersions.number,
      notes: listingVersions.notes,
      createdAt: listingVersions.createdAt,
    })
    .from(listingVersions)
    .where(
      and(
        eq(listingVersions.listingId, listingId),
        lte(listingVersions.number, row.listing.approvedVersion ?? 0),
      ),
    )
    .orderBy(desc(listingVersions.number))
    .limit(10);
  return {
    listing: live(row.listing),
    seller: { handle: row.profile.handle, displayName: row.profile.displayName },
    sellerProfile: row.profile,
    manifest: row.manifest,
    versions,
  };
}

/** The listing and its latest version's code, for a buyer's copy (published listings only). */
export async function listingWithCode(
  db: Db,
  listingId: string,
): Promise<{ listing: Listing; version: ListingVersion } | undefined> {
  const [row] = await db
    .select({ listing: listings, version: listingVersions })
    .from(listings)
    .innerJoin(
      listingVersions,
      and(
        eq(listingVersions.listingId, listings.id),
        // LR-51: the Marketplace shows the version the operator approved, never a newer one.
        eq(listingVersions.number, listings.approvedVersion),
      ),
    )
    .where(and(eq(listings.id, listingId), eq(listings.status, 'published'), sellerActive));
  return row === undefined ? undefined : { listing: live(row.listing), version: row.version };
}

// --- keys --------------------------------------------------------------------------------------

/** Stores a batch of keys (hashes only) for the seller's own key listings. */
export async function createKeys(
  db: Db,
  sellerId: string,
  input: {
    listingIds: readonly string[];
    keys: readonly { hash: string; prefix: string }[];
    maxAccounts: number;
    expiresAt: Date | null;
  },
  /** LR-52: keys a seller may hold in all; past it nothing is created. */
  maxKeys: number = Number.POSITIVE_INFINITY,
): Promise<boolean | 'limit_reached'> {
  return db.transaction(async (tx) => {
    // Serialised per seller, so two batches at once can't both pass the total.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`keys:${sellerId}`}))`);
    const [held] = await tx
      .select({ n: count() })
      .from(licenseKeys)
      .where(eq(licenseKeys.sellerId, sellerId));
    if ((held?.n ?? 0) + input.keys.length > maxKeys) return 'limit_reached';
    const owned = await tx
      .select({ id: listings.id })
      .from(listings)
      .where(
        and(
          inArray(listings.id, [...input.listingIds]),
          eq(listings.sellerId, sellerId),
          eq(listings.access, 'key'),
          ne(listings.status, 'removed'),
        ),
      );
    if (owned.length !== new Set(input.listingIds).size) return false;
    const rows = await tx
      .insert(licenseKeys)
      .values(
        input.keys.map((k) => ({
          sellerId,
          keyHash: k.hash,
          prefix: k.prefix,
          maxAccounts: input.maxAccounts,
          expiresAt: input.expiresAt,
        })),
      )
      .returning({ id: licenseKeys.id });
    await tx
      .insert(licenseKeyListings)
      .values(
        rows.flatMap((r) => input.listingIds.map((listingId) => ({ keyId: r.id, listingId }))),
      );
    return true;
  });
}

export interface SellerKeyRow extends LicenseKey {
  listingIds: string[];
  redemptions: number;
  lastRedeemedAt: Date | null;
}

export async function sellerKeys(
  db: Db,
  sellerId: string,
  options: { listingId?: string | undefined; limit: number },
): Promise<SellerKeyRow[]> {
  const keys = await db
    .select()
    .from(licenseKeys)
    .where(
      and(
        eq(licenseKeys.sellerId, sellerId),
        options.listingId === undefined
          ? undefined
          : inArray(
              licenseKeys.id,
              db
                .select({ id: licenseKeyListings.keyId })
                .from(licenseKeyListings)
                .where(eq(licenseKeyListings.listingId, options.listingId)),
            ),
      ),
    )
    .orderBy(desc(licenseKeys.createdAt), asc(licenseKeys.prefix))
    .limit(options.limit);
  if (keys.length === 0) return [];
  const ids = keys.map((k) => k.id);
  const links = await db
    .select()
    .from(licenseKeyListings)
    .where(inArray(licenseKeyListings.keyId, ids));
  const used = await db
    .select({
      keyId: keyRedemptions.keyId,
      users: sql<number>`count(distinct ${keyRedemptions.userId})::int`,
      last: sql<Date | null>`max(${keyRedemptions.redeemedAt})`,
    })
    .from(keyRedemptions)
    .where(inArray(keyRedemptions.keyId, ids))
    .groupBy(keyRedemptions.keyId);
  return keys.map((k) => {
    const u = used.find((x) => x.keyId === k.id);
    return {
      ...k,
      listingIds: links.filter((l) => l.keyId === k.id).map((l) => l.listingId),
      redemptions: u?.users ?? 0,
      lastRedeemedAt: u?.last === null || u?.last === undefined ? null : new Date(u.last),
    };
  });
}

export async function revokeKey(
  db: Db,
  sellerId: string,
  keyId: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(licenseKeys)
    .set({ revokedAt: now })
    .where(
      and(
        eq(licenseKeys.id, keyId),
        eq(licenseKeys.sellerId, sellerId),
        isNull(licenseKeys.revokedAt),
      ),
    )
    .returning({ id: licenseKeys.id });
  return rows.length === 1;
}

export async function keyByHash(
  db: Db,
  keyHash: string,
): Promise<(LicenseKey & { listingIds: string[] }) | undefined> {
  const [key] = await db.select().from(licenseKeys).where(eq(licenseKeys.keyHash, keyHash));
  if (key === undefined) return undefined;
  const links = await db
    .select({ listingId: licenseKeyListings.listingId })
    .from(licenseKeyListings)
    .where(eq(licenseKeyListings.keyId, key.id));
  return { ...key, listingIds: links.map((l) => l.listingId) };
}

/** The access a buyer's copy came with, to decide whether it may still be updated. */
export async function redemptionAccess(
  db: Db,
  userId: string,
  redemptionId: string,
): Promise<
  | {
      store: 'gumroad' | 'lemonsqueezy' | null;
      key: Pick<LicenseKey, 'revokedAt' | 'expiresAt'> | null;
    }
  | undefined
> {
  const [row] = await db
    .select({
      store: keyRedemptions.store,
      revokedAt: licenseKeys.revokedAt,
      expiresAt: licenseKeys.expiresAt,
      keyId: keyRedemptions.keyId,
    })
    .from(keyRedemptions)
    .leftJoin(licenseKeys, eq(licenseKeys.id, keyRedemptions.keyId))
    .where(and(eq(keyRedemptions.id, redemptionId), eq(keyRedemptions.userId, userId)));
  if (row === undefined) return undefined;
  return {
    store: row.store,
    key:
      row.keyId === null
        ? null
        : { revokedAt: row.revokedAt ?? null, expiresAt: row.expiresAt ?? null },
  };
}

// --- copies (installs) -------------------------------------------------------------------------

export interface CopyInput {
  name: string;
  html: string;
  css: string;
  js: string;
  manifestText: string;
  version: { manifest: unknown; contentHash: string; sizeBytes: number };
}

/**
 * LR-54: the buyer's own earlier redemption, when no pane holds it any more (they deleted the copy
 * it gave them). While a pane still holds it, the copy is already there: `already_redeemed`.
 */
async function reusableRedemption(tx: DbOrTx, redemptionId: string): Promise<string> {
  const [held] = await tx
    .select({ id: panes.id })
    .from(panes)
    .where(eq(panes.redemptionId, redemptionId))
    .limit(1);
  if (held !== undefined) throw new MarketConflict('already_redeemed');
  return redemptionId;
}

/**
 * Adds a buyer's copy of a listing as one of their panes, at version 1, with the redemption that
 * gives access, in one transaction: the pane limit under the user lock; a Dotpane key's account
 * limit under a lock on the key; a store key used once per listing.
 */
export async function addCopy(
  db: Db,
  userId: string,
  input: {
    listingId: string;
    listingVersion: number;
    copy: CopyInput;
    access:
      | { kind: 'free' }
      | { kind: 'key'; keyId: string; maxAccounts: number }
      | { kind: 'store'; store: 'gumroad' | 'lemonsqueezy'; storeKeyHash: string };
  },
  options: { paneLimit: number },
): Promise<{ paneId: string }> {
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [n] = await tx.select({ n: count() }).from(panes).where(eq(panes.userId, userId));
    if ((n?.n ?? 0) >= options.paneLimit) throw new MarketConflict('limit_reached');

    let redemptionId: string | null = null;
    const access = input.access;
    if (access.kind === 'key') {
      await tx
        .select({ id: licenseKeys.id })
        .from(licenseKeys)
        .where(eq(licenseKeys.id, access.keyId))
        .for('update');
      const [mine] = await tx
        .select({ id: keyRedemptions.id })
        .from(keyRedemptions)
        .where(
          and(
            eq(keyRedemptions.keyId, access.keyId),
            eq(keyRedemptions.userId, userId),
            eq(keyRedemptions.listingId, input.listingId),
          ),
        );
      if (mine !== undefined) {
        // LR-54: the buyer deleted the copy this key gave them; adding it again reuses their own
        // redemption, so it takes no more of the key's accounts.
        redemptionId = await reusableRedemption(tx, mine.id);
      } else {
        const [others] = await tx
          .select({ n: sql<number>`count(distinct ${keyRedemptions.userId})::int` })
          .from(keyRedemptions)
          .where(and(eq(keyRedemptions.keyId, access.keyId), ne(keyRedemptions.userId, userId)));
        if ((others?.n ?? 0) >= access.maxAccounts) throw new MarketConflict('key_used_up');
        const [r] = await tx
          .insert(keyRedemptions)
          .values({ keyId: access.keyId, listingId: input.listingId, userId })
          .returning({ id: keyRedemptions.id });
        redemptionId = r?.id ?? null;
      }
    } else if (access.kind === 'store') {
      const [r] = await tx
        .insert(keyRedemptions)
        .values({
          store: access.store,
          storeKeyHash: access.storeKeyHash,
          listingId: input.listingId,
          userId,
        })
        .onConflictDoNothing()
        .returning({ id: keyRedemptions.id });
      if (r !== undefined) redemptionId = r.id;
      else {
        // LR-54: a store key is used once per listing; the buyer who used it may add it again.
        const [own] = await tx
          .select({ id: keyRedemptions.id })
          .from(keyRedemptions)
          .where(
            and(
              eq(keyRedemptions.storeKeyHash, access.storeKeyHash),
              eq(keyRedemptions.listingId, input.listingId),
              eq(keyRedemptions.userId, userId),
            ),
          );
        if (own === undefined) throw new MarketConflict('store_key_used');
        redemptionId = await reusableRedemption(tx, own.id);
      }
    }

    const c = input.copy;
    const [pane] = await tx
      .insert(panes)
      .values({
        userId,
        name: c.name,
        draftHtml: c.html,
        draftCss: c.css,
        draftJs: c.js,
        draftManifest: { raw: c.manifestText },
        latestVersionNumber: 1,
        listingId: input.listingId,
        listingVersion: input.listingVersion,
        redemptionId,
      })
      .returning({ id: panes.id });
    if (pane === undefined) throw new Error('insert returned nothing');
    await tx.insert(paneVersions).values({
      paneId: pane.id,
      number: 1,
      html: c.html,
      css: c.css,
      js: c.js,
      ...c.version,
    });
    return { paneId: pane.id };
  });
}

/**
 * For buyers' copies: each listing's newest version when it is still published (else null) and
 * its seller's handle, so My panes can offer an update.
 */
/** OQ-116: the one-line summary of each listing among `listingIds`, for a buyer's My panes. */
export async function listingSummaries(
  db: Db,
  listingIds: readonly string[],
): Promise<Map<string, string>> {
  if (listingIds.length === 0) return new Map();
  const rows = await db
    .select({ id: listings.id, summary: listings.summary })
    .from(listings)
    .where(inArray(listings.id, [...new Set(listingIds)]));
  return new Map(rows.map((r) => [r.id, r.summary]));
}

export async function copyListings(
  db: Db,
  listingIds: readonly string[],
): Promise<Map<string, { latestVersion: number | null; handle: string | null }>> {
  const out = new Map<string, { latestVersion: number | null; handle: string | null }>();
  if (listingIds.length === 0) return out;
  const rows = await db
    .select({
      id: listings.id,
      status: listings.status,
      approvedVersion: listings.approvedVersion,
      handle: sellerProfiles.handle,
    })
    .from(listings)
    .leftJoin(sellerProfiles, eq(sellerProfiles.userId, listings.sellerId))
    .where(inArray(listings.id, [...new Set(listingIds)]));
  for (const r of rows)
    out.set(r.id, {
      // LR-51: only an approved version is offered as an update.
      latestVersion: r.status === 'published' ? r.approvedVersion : null,
      handle: r.handle,
    });
  return out;
}

/** Records which listing version a buyer's copy now has (after an update). */
export async function setCopyVersion(
  db: Db,
  userId: string,
  paneId: string,
  listingVersion: number,
): Promise<void> {
  await db
    .update(panes)
    .set({ listingVersion })
    .where(and(eq(panes.id, paneId), eq(panes.userId, userId)));
}

// --- stats -------------------------------------------------------------------------------------

export interface ListingStats {
  listingId: string;
  /** Key and store redemptions per UTC month, `YYYY-MM`. */
  redemptionsByMonth: { month: string; n: number }[];
  /** Copies that still exist, by the listing version they have. */
  copiesByVersion: { version: number; n: number }[];
  freeAdds: number;
}

export async function sellerStats(db: Db, sellerId: string, since: Date): Promise<ListingStats[]> {
  const mine = await db
    .select({ id: listings.id })
    .from(listings)
    .where(and(eq(listings.sellerId, sellerId), ne(listings.status, 'removed')));
  if (mine.length === 0) return [];
  const ids = mine.map((m) => m.id);
  const month = sql<string>`to_char(${keyRedemptions.redeemedAt} at time zone 'UTC', 'YYYY-MM')`;
  const monthly = await db
    .select({ listingId: keyRedemptions.listingId, month, n: sql<number>`count(*)::int` })
    .from(keyRedemptions)
    .where(and(inArray(keyRedemptions.listingId, ids), gte(keyRedemptions.redeemedAt, since)))
    .groupBy(keyRedemptions.listingId, month)
    .orderBy(month);
  const copies = await db
    .select({
      listingId: panes.listingId,
      version: panes.listingVersion,
      free: sql<number>`count(*) filter (where ${panes.redemptionId} is null)::int`,
      n: sql<number>`count(*)::int`,
    })
    .from(panes)
    .where(inArray(panes.listingId, ids))
    .groupBy(panes.listingId, panes.listingVersion);
  return ids.map((listingId) => ({
    listingId,
    redemptionsByMonth: monthly
      .filter((m) => m.listingId === listingId)
      .map((m) => ({ month: m.month, n: m.n })),
    copiesByVersion: copies
      .filter((c) => c.listingId === listingId && c.version !== null)
      .map((c) => ({ version: c.version ?? 0, n: c.n }))
      .sort((a, b) => b.version - a.version),
    freeAdds: copies.filter((c) => c.listingId === listingId).reduce((t, c) => t + c.free, 0),
  }));
}

// --- reports -----------------------------------------------------------------------------------

/** Records a report once per reporter; returns false for a repeat or an unknown listing. */
export async function reportListing(
  db: Db,
  listingId: string,
  reporterId: string,
  reason: string,
): Promise<boolean> {
  const rows = await db
    .insert(listingReports)
    .values({ listingId, reporterId, reason })
    .onConflictDoNothing()
    .returning({ id: listingReports.id });
  return rows.length === 1;
}

export async function openReports(db: Db, limit: number) {
  return db
    .select({
      listingId: listingReports.listingId,
      name: listings.name,
      status: listings.status,
      reason: listingReports.reason,
      at: listingReports.createdAt,
    })
    .from(listingReports)
    .innerJoin(listings, eq(listings.id, listingReports.listingId))
    .orderBy(desc(listingReports.createdAt))
    .limit(limit);
}
