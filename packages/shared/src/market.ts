// The Marketplace (FR-15, SEC-26): Ultra sellers publish panes, with their source, under a
// license; buyers add free ones or redeem a key bought on the seller's own store. Dotpane never
// takes part in the sale.
import * as z from 'zod';

import { PANE } from './constants.ts';

/** Letters and digits without look-alikes (no 0/O, 1/I/L), for Dotpane's keys. */
const UNAMBIGUOUS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const MARKET = {
  /**
   * LR-54: listings per page of the Marketplace, newest publish first. More pages are asked for
   * with `page`, at most `browseMaxPage`.
   */
  browsePageSize: 120,
  browseMaxPage: 200,
  /** A seller's handle: their public address, dotpane.com/u/<handle>. */
  handlePattern: /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/u,
  /**
   * LR-53: words no seller's handle may contain as a word, after reading 0 as o and 1 as l
   * (`d0tpane`, `support-team`); "dotpane" not even inside one. Dotpane's own is the owner's.
   */
  reservedHandleWords: [
    'dotpane',
    'official',
    'support',
    'admin',
    'security',
    'gallery',
    'staff',
    'team',
    'help',
    'billing',
  ],
  /** Listings (published or draft) per Ultra seller. */
  maxListings: 25,
  maxTags: 8,
  /** Keys made in one batch, and accounts one key may serve. */
  maxKeysPerBatch: 500,
  maxAccountsPerKey: 100,
  /** LR-52: licence keys one seller may hold, all listings together, revoked ones included. */
  keysPerSeller: 10_000,
  /** Panes one key (a bundle) opens. */
  maxListingsPerKey: 10,
  /**
   * Dotpane's keys: `DP-` and four groups of four from an alphabet without look-alikes
   * (no 0/O, 1/I/L): 31^16 ≈ 2^79 possibilities. Only their SHA-256 is stored.
   */
  keyAlphabet: UNAMBIGUOUS,
  keyPattern: /^DP(?:-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}){4}$/u,
  /** Characters kept to tell keys apart: `DP-` and the first group. */
  keyPrefixLength: 7,
  /**
   * Key checks and redemptions, per user and per IP, per hour (SEC-26). Every attempt counts:
   * a buyer redeems a few keys, while guessing one (2^79) can't get anywhere at this rate.
   */
  redeemAttemptsPerHour: 20,
  redeemAttemptsPerHourPerIp: 60,
  /** Public Marketplace reads per IP per minute. */
  publicReadsPerMinute: 120,
  /**
   * A listing's pictures (FR-15.10, OQ-117, SEC-33): the pane at its usual size, wide, and as
   * narrow as a phone, taken in the seller's browser when a version is published. Each is a
   * still PNG or WebP within these limits.
   */
  pictureKinds: ['usual', 'wide', 'phone'] as const,
  pictureMaxBytes: 512 * 1024,
  pictureMinSide: 120,
  pictureMaxSide: 2400,
  /** Picture uploads per seller per hour: three a version, with room to take them again. */
  pictureWritesPerHour: 120,
  /** Pictures served per IP per minute: a page of the Marketplace shows many, and browsers keep them. */
  pictureReadsPerMinute: 900,
  /** Stores whose own license keys a listing can accept (FR-15.6). */
  stores: ['gumroad', 'lemonsqueezy'] as const,
} as const;

const Id = z.uuid();
const Timestamp = z.iso.datetime({ offset: true });
const HttpsUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && u.username === '' && u.password === '' && u.hostname !== '';
    } catch {
      return false;
    }
  }, 'must be an https:// link')
  // The scheme as the database's checks expect it: `HTTPS://…` is a valid link, but it was
  // stored as typed and the insert failed with a 500 (found by LR-23's tests).
  .transform((v) => v.replace(/^https:/iu, 'https:'));
const Tag = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{0,23}$/u, 'letters, digits and dashes');
const StoreProductId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_=-]{1,64}$/u, 'a store product id');

export const ListingAccessSchema = z.enum(['free', 'key']);
export const ListingLicenseSchema = z.enum(['personal', 'commercial', 'custom']);
export type ListingLicense = z.infer<typeof ListingLicenseSchema>;

/** The text a buyer accepts for the two standard licenses (FR-15.4). */
export const LICENSE_TEXT: Record<Exclude<ListingLicense, 'custom'>, string> = {
  personal:
    'You get the source. Use and change it on your own canvases. Don’t share, resell or re-publish the code. One key serves the accounts it was sold for.',
  commercial:
    'You get the source. Use and change it on your own canvases and in work for your clients. Don’t resell, share or re-publish the code as a pane.',
};

// --- seller profile ----------------------------------------------------------------------------

export const SellerProfileSchema = z.strictObject({
  handle: z.string().regex(MARKET.handlePattern),
  displayName: z.string(),
  bio: z.string(),
  storeUrl: z.string().nullable(),
});
export type SellerProfile = z.infer<typeof SellerProfileSchema>;

/** GET /studio/profile: null until the seller sets one up. */
export const StudioProfileResponseSchema = z.strictObject({
  profile: SellerProfileSchema.nullable(),
});

export const SaveSellerProfileRequestSchema = z.strictObject({
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(MARKET.handlePattern, '3–30 letters, digits and dashes, not starting or ending with one')
    .refine((h) => !isReservedHandle(h), 'This handle is reserved.'),
  displayName: z.string().trim().min(1).max(60),
  bio: z.string().trim().max(400),
  storeUrl: HttpsUrl.nullable(),
});

// --- listings ----------------------------------------------------------------------------------

const ListingFields = {
  name: z.string().trim().min(1).max(PANE.maxNameLength),
  summary: z.string().trim().max(140),
  description: z.string().trim().max(4000),
  tags: z.array(Tag).max(MARKET.maxTags),
  access: ListingAccessSchema,
  license: ListingLicenseSchema,
  licenseText: z.string().trim().max(2000),
  buyUrl: HttpsUrl.nullable(),
  gumroadProductId: StoreProductId.nullable(),
  lemonSqueezyProductId: StoreProductId.nullable(),
};

const customNeedsText = (v: { license?: ListingLicense; licenseText?: string }) =>
  v.license !== 'custom' || (v.licenseText ?? '').length > 0;

export const CreateListingRequestSchema = z
  .strictObject({ paneId: Id, ...ListingFields })
  .refine(customNeedsText, { path: ['licenseText'], message: 'write your license' });

export const UpdateListingRequestSchema = z
  .strictObject({
    paneId: Id.optional(),
    name: ListingFields.name.optional(),
    summary: ListingFields.summary.optional(),
    description: ListingFields.description.optional(),
    tags: ListingFields.tags.optional(),
    access: ListingFields.access.optional(),
    license: ListingFields.license.optional(),
    licenseText: ListingFields.licenseText.optional(),
    buyUrl: ListingFields.buyUrl.optional(),
    gumroadProductId: ListingFields.gumroadProductId.optional(),
    lemonSqueezyProductId: ListingFields.lemonSqueezyProductId.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');

export const PublishListingRequestSchema = z.strictObject({
  notes: z.string().trim().max(500),
});

export const SellerListingSchema = z.strictObject({
  id: Id,
  paneId: Id.nullable(),
  name: z.string(),
  summary: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  access: ListingAccessSchema,
  license: ListingLicenseSchema,
  licenseText: z.string(),
  buyUrl: z.string().nullable(),
  gumroadProductId: z.string().nullable(),
  lemonSqueezyProductId: z.string().nullable(),
  status: z.enum(['draft', 'published']),
  latestVersion: z.int().min(1).nullable(),
  /**
   * LR-51 (OQ-114): the version buyers see, approved by Dotpane; a newer `latestVersion` waits
   * for review. Null: none approved yet, so the listing isn't on the Marketplace.
   */
  liveVersion: z.int().min(1).nullable(),
  /** Accounts that redeemed a key or a store key for it. */
  buyers: z.int().min(0),
  /** Copies in buyers' panes that still exist. */
  copies: z.int().min(0),
  updatedAt: Timestamp,
});
export type SellerListing = z.infer<typeof SellerListingSchema>;

/**
 * OQ-116 (screens 19 and 22): for the studio's rows and its publishing dialog, where each of the
 * seller's listings stands against the pane it is published from. An answer of its own, so
 * `SellerListingSchema` keeps its shape for a web build from before.
 */
export const StudioSourcesResponseSchema = z.strictObject({
  listings: z.array(
    z.strictObject({
      listingId: Id,
      /** The pane's newest saved version; null without a pane or a saved version. */
      paneVersion: z.int().min(1).nullable(),
      /** That version's code isn't what the listing's newest version holds: it can be published. */
      changed: z.boolean(),
      /** The hosts the listing's newest version reaches; null before its first version. */
      reaches: z.array(z.string()).nullable(),
    }),
  ),
});

export const ListingPictureKindSchema = z.enum(MARKET.pictureKinds);
export type ListingPictureKind = z.infer<typeof ListingPictureKindSchema>;

/**
 * One picture, as JSON like every other request (SEC-13): its bytes in base64. What kind of
 * file it is comes from the bytes themselves (SEC-33), so no type is sent.
 */
export const PutListingPictureRequestSchema = z.strictObject({
  data: z
    .string()
    .min(1)
    .max(Math.ceil(MARKET.pictureMaxBytes / 3) * 4)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/u, 'must be base64'),
});

export const ListingPictureSavedSchema = z.strictObject({
  version: z.int().min(1),
  kind: ListingPictureKindSchema,
  width: z.int().min(1),
  height: z.int().min(1),
});

/** The seller's pictures of their listing's newest version (in review or live), by size. */
export const SellerListingPicturesSchema = z.strictObject({
  version: z.int().min(1).nullable(),
  pictures: z.array(
    z.strictObject({
      kind: ListingPictureKindSchema,
      width: z.int().min(1),
      height: z.int().min(1),
    }),
  ),
});

/**
 * Which published listings have pictures, and of which version (it changes the pictures'
 * address, so a browser never shows an old one). An answer of its own: the listings' own
 * answers keep their shape for a web build from before (OQ-116).
 */
export const ListingPicturesResponseSchema = z.strictObject({
  listings: z.array(
    z.strictObject({
      listingId: Id,
      version: z.int().min(1),
      kinds: z.array(ListingPictureKindSchema),
    }),
  ),
});
export type ListingPictures = z.infer<typeof ListingPicturesResponseSchema>['listings'][number];

export const PublishListingResponseSchema = z.strictObject({
  listing: SellerListingSchema,
  version: z.int().min(1),
});

/** What a pane reaches, from its manifest: shown before anyone adds it (SEC-26). */
export const ListingReachSchema = z.strictObject({
  hosts: z.array(z.string()),
  secrets: z.array(z.string()),
});

export const PublicListingSummarySchema = z.strictObject({
  id: Id,
  name: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  access: ListingAccessSchema,
  seller: z.strictObject({ handle: z.string(), displayName: z.string() }),
  reach: ListingReachSchema,
  version: z.int().min(1),
  updatedAt: Timestamp,
});
export type PublicListingSummary = z.infer<typeof PublicListingSummarySchema>;

export const PublicListingSchema = PublicListingSummarySchema.extend({
  description: z.string(),
  license: ListingLicenseSchema,
  licenseText: z.string(),
  /** The listing's buy link, or the seller's store link; null when there is neither. */
  buyUrl: z.string().nullable(),
  /** The stores whose own keys this listing accepts. */
  storeKeys: z.array(z.enum(MARKET.stores)),
  versions: z.array(z.strictObject({ number: z.int().min(1), notes: z.string(), at: Timestamp })),
});
export type PublicListing = z.infer<typeof PublicListingSchema>;

export const SellerPageSchema = z.strictObject({
  handle: z.string(),
  displayName: z.string(),
  bio: z.string(),
  storeUrl: z.string().nullable(),
  since: Timestamp,
  listings: z.array(PublicListingSummarySchema),
});

export const MarketQuerySchema = z.strictObject({
  /** Every word must appear in the name, summary, tags or the seller's handle or name. */
  q: z.string().trim().max(80).optional(),
  access: ListingAccessSchema.optional(),
  /** LR-54: which page of `MARKET.browsePageSize`, from 0. */
  page: z.coerce.number().int().min(0).max(MARKET.browseMaxPage).optional(),
});

// --- buying ------------------------------------------------------------------------------------

const KeyText = z.string().trim().min(1).max(200);

export const RedeemCheckRequestSchema = z.strictObject({
  key: KeyText,
  /** The listing the key is for: needed for a store's key, optional for Dotpane's. */
  listingId: Id.optional(),
});

export const RedeemCheckResponseSchema = z.strictObject({
  /** The panes the key opens (more than one for a bundle). */
  listings: z.array(PublicListingSchema).min(1),
  kind: z.enum(['dotpane', 'gumroad', 'lemonsqueezy']),
  expiresAt: Timestamp.nullable(),
});

export const RedeemRequestSchema = z.strictObject({
  key: KeyText,
  listingId: Id.optional(),
  /** The buyer accepts the seller's license (FR-15.4); anything but true is refused. */
  acceptLicense: z.literal(true),
});

export const AddCopiesResponseSchema = z.strictObject({
  panes: z.array(z.strictObject({ paneId: Id, listingId: Id, name: z.string() })),
});

export const AddFreeRequestSchema = z.strictObject({ acceptLicense: z.literal(true) });

export const ReportListingRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
});

/** A buyer's copy: its listing, the version it has and the newest one (null: none newer allowed). */
export const PaneListingSchema = z.strictObject({
  id: Id,
  version: z.int().min(1),
  latestVersion: z.int().min(1).nullable(),
  sellerHandle: z.string().nullable(),
});

export const ListingUpdateResponseSchema = z.strictObject({
  version: z.int().min(1),
  paneVersion: z.int().min(1),
});

/**
 * LR-50: what a seller's newer version adds to a buyer's copy, shown before the buyer updates:
 * hosts it can reach and key slots it asks for that the copy doesn't have.
 */
export const CopyUpdateOfferSchema = z.strictObject({
  version: z.int().min(1),
  latestVersion: z.int().min(1),
  addedHosts: z.array(z.string()),
  addedSlots: z.array(z.string()),
});

/** LR-50: the version the buyer saw; a newer one since is refused (409). */
export const UpdateCopyRequestSchema = z.strictObject({ version: z.int().min(1).optional() });

// --- keys --------------------------------------------------------------------------------------

export const CreateKeysRequestSchema = z.strictObject({
  listingIds: z.array(Id).min(1).max(MARKET.maxListingsPerKey),
  count: z.int().min(1).max(MARKET.maxKeysPerBatch),
  maxAccounts: z.int().min(1).max(MARKET.maxAccountsPerKey),
  /** Days until the keys stop opening the panes (subscriptions, trials), or null for never. */
  expiresInDays: z.int().min(1).max(3650).nullable(),
});

/** The only answer that ever holds the keys: the client turns them into a CSV for the store. */
export const CreateKeysResponseSchema = z.strictObject({ keys: z.array(z.string()) });

export const SellerKeySchema = z.strictObject({
  id: Id,
  prefix: z.string(),
  listingIds: z.array(Id),
  maxAccounts: z.int().min(1),
  redemptions: z.int().min(0),
  expiresAt: Timestamp.nullable(),
  revokedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  lastRedeemedAt: Timestamp.nullable(),
});

export const SellerStatsSchema = z.array(
  z.strictObject({
    listingId: Id,
    redemptionsByMonth: z.array(z.strictObject({ month: z.string(), n: z.int().min(0) })),
    copiesByVersion: z.array(z.strictObject({ version: z.int().min(1), n: z.int().min(0) })),
    freeAdds: z.int().min(0),
  }),
);

/** LR-53: a handle that reads as Dotpane's, or as a role (see MARKET.reservedHandleWords). */
export function isReservedHandle(handle: string): boolean {
  const plain = handle.toLowerCase().replace(/0/gu, 'o').replace(/1/gu, 'l');
  const joined = plain.replace(/-/gu, '');
  // "dotpane" anywhere (dotpaneteam, d0tpane); the others as a whole word (support-team).
  const words = plain.split('-');
  return joined.includes('dotpane') || MARKET.reservedHandleWords.some((w) => words.includes(w));
}
