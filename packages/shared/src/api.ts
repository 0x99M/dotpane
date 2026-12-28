// HTTP DTOs for every endpoint in TDD §5.2. Request schemas are strict (unknown keys rejected).
import * as z from 'zod';

import {
  ALERTS,
  BILLING,
  BOARD,
  CANVAS,
  EXTENDED,
  GRID,
  MANIFEST,
  isStorageKey,
  MCP,
  OAUTH,
  PANE,
  PANE_FILE,
  PROXY,
  REFERRALS,
  SECRET_NAME_RE,
  STORAGE,
  SHARING,
} from './constants.ts';
import { ErrorCodeSchema } from './errors.ts';
import { AlertParamsSchema } from './frame-protocol.ts';
import { HOST_PATTERN_MESSAGES, hostPatternError } from './hosts.ts';
import { JsonValueSchema, utf8ByteLength } from './json.ts';
import { PLANS } from './limits.ts';
import { PaneListingSchema } from './market.ts';
import { LayoutItemSchema, SectionSchema } from './layout/index.ts';
import { ManifestSchema } from './manifest/schema.ts';
import { DEFAULT_LIMITS } from './limits.ts';

const Id = z.uuid();
const Timestamp = z.iso.datetime({ offset: true });
const Dim = z.int().min(1).max(GRID.maxCoordinate);
/** Dashboards keep x, y >= 0 (a layout rule, FR-03.3); a board's may be negative (FR-03.7). */
const Pos = z.int().min(-GRID.maxCoordinate).max(GRID.maxCoordinate);

export const SecretNameSchema = z
  .string()
  .regex(SECRET_NAME_RE, 'must match ^[A-Z][A-Z0-9_]{0,63}$');

/** Exact hostname, no wildcard (secret allowedHosts, TASKS T-09). */
export const ExactHostSchema = z.string().superRefine((value, ctx) => {
  const error = hostPatternError(value, { allowWildcard: false });
  if (error !== null) ctx.addIssue({ code: 'custom', message: HOST_PATTERN_MESSAGES[error] });
});

export const PaginationQuerySchema = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

// --- auth & account ------------------------------------------------------------------------
export const MagicLinkRequestSchema = z.strictObject({ email: z.email().max(254) });
/**
 * LR-74: the emailed link opens a page that signs in only on a click, with this POST; the page
 * first shows which account the link is for (`peek`).
 */
export const MagicLinkTokenSchema = z.strictObject({
  token: z
    .string()
    .min(43)
    .max(43)
    .regex(/^[A-Za-z0-9_-]+$/),
});
export const MagicLinkPeekResponseSchema = z.strictObject({
  email: z.string(),
  /**
   * LR-36 (OQ-114): for an address with no account yet, whose browser holds an invite link's
   * code, the inviter's masked address. Left out otherwise.
   */
  invitedBy: z.string().max(260).optional(),
});
/**
 * OQ-115: signing in with the code from the email, typed on the sign-in page. `invite: false` as
 * for the link (LR-36).
 */
export const MagicLinkCodeSchema = z.strictObject({
  email: z.email().max(254),
  code: z.string().regex(/^\d{6}$/u, 'the code is 6 digits'),
  invite: z.boolean().optional(),
});
/** The sign-in click; `invite: false` is "Not invited by them": no inviter is recorded (LR-36). */
export const MagicLinkVerifySchema = z.strictObject({
  token: MagicLinkTokenSchema.shape.token,
  invite: z.boolean().optional(),
});
/** Which sign-in methods the api is configured for; email links always work (OQ-85). */
export const AuthProvidersResponseSchema = z.strictObject({ github: z.boolean() });
export const DeleteMeRequestSchema = z.strictObject({ confirm: z.string().min(1).max(254) });

export const MeResponseSchema = z.strictObject({
  user: z.strictObject({
    id: Id,
    email: z.email(),
    name: z.string().nullable(),
    avatarUrl: z.url().nullable(),
    githubLinked: z.boolean(),
  }),
  lastCanvasId: Id.nullable(),
  /** The plan the user is on now (FR-12.7): a subscription's or a grant's, otherwise Free. */
  plan: z.enum(PLANS),
  /** The user's plan's limits (FR-12.7). */
  limits: z.strictObject({
    minRefreshSeconds: z.int().min(1),
    proxyMonthly: z.int().min(1),
    proxyPerMinute: z.int().min(1),
    canvasesPerUser: z.int().min(1),
    panesPerUser: z.int().min(1),
    secretsPerUser: z.int().min(1),
  }),
  usage: z.strictObject({ month: z.string().regex(/^\d{4}-\d{2}$/), proxyCalls: z.int().min(0) }),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

// --- billing (OQ-83) -----------------------------------------------------------------------
export const BillingPeriodSchema = z.enum(BILLING.periods);
export const BillingPlanSchema = z.enum(BILLING.plans);
export const SubscriptionStatusSchema = z.enum(BILLING.statuses);

export const BillingResponseSchema = z.strictObject({
  /** False until the api has its Paddle configuration; the app then offers nothing to buy. */
  available: z.boolean(),
  /** The plan the user has now: a live subscription's plan, otherwise none. */
  plan: z.enum(['none', ...BILLING.plans]),
  subscription: z
    .strictObject({
      status: SubscriptionStatusSchema,
      /** The subscription's plan; null for a price this api doesn't know. */
      plan: BillingPlanSchema.nullable(),
      period: BillingPeriodSchema.nullable(),
      /** End of the period that has been paid for; null while paused or after cancelling. */
      currentPeriodEndsAt: Timestamp.nullable(),
      /** When a scheduled cancellation takes effect. */
      cancelsAt: Timestamp.nullable(),
    })
    .nullable(),
});

export const StartCheckoutRequestSchema = z.strictObject({
  plan: BillingPlanSchema,
  period: BillingPeriodSchema,
});
/** Switch a live subscription to the other plan, keeping its period (FR-12.6). */
export const ChangePlanRequestSchema = z.strictObject({ plan: BillingPlanSchema });
/** Where the browser goes next: the site's checkout page or Paddle's customer portal. */
export const BillingRedirectSchema = z.strictObject({ url: z.url({ protocol: /^https$/ }) });
export const OpenPortalRequestSchema = z.strictObject({});

// --- invite friends (FR-16.7, FR-16.8, OQ-100) ------------------------------------------------
/** `free`: on Free; `paid`: on a paid plan now; `counted`: stayed a month, so they count. */
export const InviteStatusSchema = z.enum(['free', 'paid', 'counted']);

export const InvitesResponseSchema = z.strictObject({
  /** `{APP_ORIGIN}/i/<code>`. */
  link: z.url({ protocol: /^https?$/ }),
  code: z.string().regex(REFERRALS.codePattern),
  /** False while sign-up is invite-only: the link then works only for people on the invite list. */
  signupOpen: z.boolean(),
  signedUp: z.int().min(0),
  qualified: z.int().min(0),
  monthsEarned: z.int().min(0),
  /** Qualified people still needed for the next free month (1–3). */
  nextIn: z.int().min(1).max(REFERRALS.perFreeMonth),
  /** The year's free months are used up; later ones wait. */
  capReached: z.boolean(),
  /** Newest first. `who` is the first letter of the address and its domain: `a•••@example.com`. */
  people: z
    .array(z.strictObject({ who: z.string(), joinedAt: Timestamp, status: InviteStatusSchema }))
    .max(REFERRALS.peopleShown),
});

/**
 * OQ-116 (screen 16): how far each invited person is toward counting. An answer of its own:
 * `InvitesResponseSchema` keeps its shape for a web build from before.
 */
export const InviteProgressResponseSchema = z.strictObject({
  /** Days in a row on a paid plan that make a person count. */
  daysNeeded: z.int().min(1),
  /** Newest first, as `InvitesResponseSchema.people`. */
  people: z
    .array(
      z.strictObject({
        who: z.string(),
        joinedAt: Timestamp,
        status: InviteStatusSchema,
        /**
         * For someone on a paid plan: which day of their paid run this is, from 1. Null for
         * anyone else, and until the daily check has seen them paying.
         */
        paidDay: z.int().min(1).nullable(),
      }),
    )
    .max(REFERRALS.peopleShown),
});
export type InviteProgress = z.infer<typeof InviteProgressResponseSchema>;

export type BillingResponse = z.infer<typeof BillingResponseSchema>;
export type AuthProvidersResponse = z.infer<typeof AuthProvidersResponseSchema>;
export type BillingPeriod = z.infer<typeof BillingPeriodSchema>;
export type BillingPlan = z.infer<typeof BillingPlanSchema>;

// --- canvases & layout ---------------------------------------------------------------------
const CanvasName = z.string().trim().min(1).max(CANVAS.maxNameLength);
const Columns = z.int().min(CANVAS.minColumns).max(CANVAS.maxColumns);
const CellHeight = z.int().min(CANVAS.minCellHeight).max(CANVAS.maxCellHeight);

export const CanvasKindSchema = z.enum(BOARD.kinds);
const CanvasKind = CanvasKindSchema;

export const CreateCanvasRequestSchema = z.strictObject({
  name: CanvasName,
  kind: CanvasKind.default('dashboard'),
  columns: Columns.default(CANVAS.defaultColumns),
  cellHeight: CellHeight.default(CANVAS.defaultCellHeight),
});
export const UpdateCanvasRequestSchema = z
  .strictObject({
    name: CanvasName,
    columns: Columns,
    cellHeight: CellHeight,
    position: z.int().min(0),
    /** FR-03.7: a dashboard can become a board, and back when every pane fits the columns. */
    kind: CanvasKind,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');

/**
 * FR-23.2: how panes' extended views open on a canvas. `hover`: when the pointer rests on a pane;
 * `button`: only from the pane's corner button; `off`: not at all.
 */
export const ExtendedOpensSchema = z.enum(EXTENDED.opens);
export type ExtendedOpens = z.infer<typeof ExtendedOpensSchema>;
/**
 * FR-23.2, FR-23.3: a canvas's view settings. An answer of its own, so `CanvasDetailSchema`,
 * `SharedCanvasSchema` and `ViewerCanvasSchema` keep their shape for a web build from before.
 * `off`: the placements whose extended view their owner switched off (ids on this canvas only).
 */
export const CanvasViewSchema = z.strictObject({
  extended: z.strictObject({ opens: ExtendedOpensSchema, off: z.array(Id) }),
});
export type CanvasView = z.infer<typeof CanvasViewSchema>;
/** What a canvas has until its owner says otherwise, and what the app uses if the answer fails. */
export const DEFAULT_CANVAS_VIEW: CanvasView = {
  extended: { opens: EXTENDED.defaultOpens, off: [] },
};
/** PUT /v1/canvases/:id/view: the canvas's way of opening, and/or placements switched on or off. */
export const PutCanvasViewRequestSchema = z
  .strictObject({
    opens: ExtendedOpensSchema,
    /** Placement id → whether its extended view may open. At most 100 in one request. */
    panes: z.record(Id, z.boolean()).refine((v) => Object.keys(v).length <= 100, 'too many panes'),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');

export const CanvasSummarySchema = z.strictObject({
  id: Id,
  name: z.string(),
  kind: CanvasKind,
  columns: Columns,
  cellHeight: CellHeight,
  position: z.int().min(0),
  instanceCount: z.int().min(0),
  layoutVersion: z.int().min(0),
});

export const InstanceSummarySchema = z.strictObject({
  id: Id,
  paneId: Id,
  paneName: z.string(),
  versionNumber: z.int().min(1).nullable(),
  x: Pos,
  y: Pos,
  w: Dim,
  h: Dim,
  /** Stored props (the runtime payload applies OQ-30 on top). */
  props: z.record(z.string(), JsonValueSchema),
  /** Slot → bound secret id, for the settings panel (FR-05.2). Ids only, never values. */
  bindings: z.record(SecretNameSchema, Id),
});

export const CanvasDetailSchema = CanvasSummarySchema.extend({
  instances: z.array(InstanceSummarySchema),
  /** A board's sections (FR-03.10); always empty on a dashboard. */
  sections: z.array(SectionSchema),
});

export const PutLayoutRequestSchema = z.strictObject({
  layoutVersion: z.int().min(0),
  items: z.array(LayoutItemSchema).max(1000), // sanity cap; the real per-canvas limit is enforced by the api
  /** A board only (FR-03.10): replaces every section. Absent: the sections stay as they are. */
  sections: z.array(SectionSchema).max(BOARD.maxSections).optional(),
});
export const PutLayoutResponseSchema = z.strictObject({ layoutVersion: z.int().min(0) });

// --- instances, bindings, runtime, storage -------------------------------------------------
export const CreateInstanceRequestSchema = z
  .strictObject({
    paneId: Id,
    x: Pos.optional(),
    y: Pos.optional(),
    w: Dim.optional(),
    h: Dim.optional(),
    /**
     * A board only, without x/y (FR-03.7): the cell to put the pane's centre nearest to (the
     * middle of the user's screen). Ignored on a dashboard.
     */
    near: z.strictObject({ x: Pos, y: Pos }).optional(),
  })
  .refine((v) => (v.x === undefined) === (v.y === undefined), 'x and y must be given together');
export const UpdateInstanceRequestSchema = z.strictObject({
  props: z.record(z.string(), JsonValueSchema),
});
export const PutBindingsRequestSchema = z.strictObject({
  slots: z.record(SecretNameSchema, Id.nullable()),
});
/** The bindings after a PUT: every bound slot → secret id. */
export const BindingsResponseSchema = z.strictObject({ slots: z.record(SecretNameSchema, Id) });
/**
 * LR-59 (OQ-114): a placement with keys runs the version they were connected to. `version` is the
 * pane's newer version waiting for the user, or null; with it, what it adds: hosts it may call
 * and secret slots it asks for that the running version doesn't have.
 */
export const InstanceUpdateSchema = z.strictObject({
  version: z.int().min(1).nullable(),
  addedHosts: z.array(z.string()),
  addedSlots: z.array(SecretNameSchema),
});
/**
 * LR-64 (OQ-114): a pane someone else wrote only reads (GET, HEAD) except at these hosts, which
 * the user switched on. `applies` is false for the user's own panes and Gallery copies.
 */
export const WriteHostsSchema = z.strictObject({
  applies: z.boolean(),
  hosts: z.array(z.string()).max(MANIFEST.maxNetworkEntries),
});
export const PutWriteHostsRequestSchema = z.strictObject({
  hosts: z.array(z.string().max(255)).max(MANIFEST.maxNetworkEntries),
});
/** Accepting it: the version the user saw, so a newer one since is refused (409). */
export const AcceptInstanceUpdateRequestSchema = z.strictObject({ version: z.int().min(1) });

export const InstanceRuntimeSchema = z.strictObject({
  versionNumber: z.int().min(1),
  html: z.string(),
  css: z.string(),
  js: z.string(),
  manifest: ManifestSchema,
  props: z.record(z.string(), JsonValueSchema),
  boundSlots: z.array(SecretNameSchema),
});

/**
 * SEC-32: where a pane's frame may load pictures from. `declared`: only `data:`, `blob:` and the
 * manifest's `network` hosts. `any`: any https address, for code that is the user's own or
 * Dotpane's (the Gallery).
 */
export const PicturesSchema = z.enum(['declared', 'any']);
export type Pictures = z.infer<typeof PicturesSchema>;

/**
 * A pane added from the Marketplace (FR-15): a seller's code in a buyer's account. It is told by
 * the version it was copied at, never by `listingId`: that goes to null when the listing's row is
 * deleted with its seller's account, and the copy is still a seller's code then (SEC-26, SEC-29,
 * SEC-30, SEC-31, SEC-32).
 */
export function isMarketplaceCopy(pane: { readonly listingVersion: number | null }): boolean {
  return pane.listingVersion !== null;
}

/**
 * SEC-32: a pane someone else wrote gets `declared`: a Marketplace copy and a pane that came from
 * a file. Everything else is the user's own code or a Gallery copy.
 */
export function picturesFor(pane: {
  readonly listingVersion: number | null;
  readonly imported: boolean;
}): Pictures {
  return isMarketplaceCopy(pane) || pane.imported ? 'declared' : 'any';
}

/**
 * `?frame=1` on a runtime route or on a pane: the answer also says what the frame may load. An
 * opt-in, so the web app from before a release keeps getting the shape it knows (OQ-106).
 */
export const FrameQuerySchema = z.strictObject({ frame: z.literal('1').optional() });

/** The runtime payload with what its frame may load (`?frame=1`). */
export const InstanceFrameRuntimeSchema = InstanceRuntimeSchema.extend({
  pictures: PicturesSchema,
});

export const StorageKeySchema = z
  .string()
  .min(1)
  .max(STORAGE.maxKeyLength)
  .refine(isStorageKey, 'not . or ..');
export const StorageKeysResponseSchema = z.strictObject({ keys: z.array(StorageKeySchema) });
export const PutStorageRequestSchema = z.strictObject({ value: JsonValueSchema });
export const StorageValueResponseSchema = z.strictObject({ value: JsonValueSchema });

// --- panes ---------------------------------------------------------------------------------
export const PANE_TEMPLATES = ['blank', 'fetch-json', 'chart'] as const;
const PaneName = z.string().trim().min(1).max(PANE.maxNameLength);

export const CreatePaneRequestSchema = z.strictObject({
  name: PaneName,
  template: z.enum(PANE_TEMPLATES),
});
export const UpdatePaneRequestSchema = z.strictObject({ name: PaneName });

/** OQ-26: the draft manifest is always stored and sent as the exact editor text. */
/** A pane's four files as the editor has them. */
export const DraftFilesSchema = z.strictObject({
  html: z.string(),
  css: z.string(),
  js: z.string(),
  manifest: z.string(),
});

/**
 * PUT /panes/:id/draft. LR-71: `basedOn` is the `draftUpdatedAt` the editor last loaded or saved
 * (null: none yet); when the stored draft has changed since, the answer is 409 DRAFT_CONFLICT and
 * nothing is saved. Left out (an agent's update), the draft is saved whatever is there.
 */
export const PutDraftRequestSchema = DraftFilesSchema.extend({
  basedOn: Timestamp.nullable().optional(),
});

/** A Gallery pane's slug (FR-13), as in /gallery/<slug>. */
export const GallerySlugSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u);

export const PaneSummarySchema = z.strictObject({
  id: Id,
  name: z.string(),
  latestVersionNumber: z.int().min(1).nullable(),
  updatedAt: Timestamp,
  usedOnCanvases: z.int().min(0),
  /** The Gallery pane it was copied from, or null for the user's own (FR-13.3). */
  gallerySlug: GallerySlugSchema.nullable(),
  /** A Gallery copy whose code the user can't see or change (FR-13.5). */
  locked: z.boolean(),
  /** A Marketplace copy (FR-15): its listing and whether a newer version is there. */
  listing: PaneListingSchema.nullable(),
});

/**
 * OQ-116 (screen 10): for My panes, the canvases each pane is on, by name, and one line on what
 * it does where the pane didn't come from the user (a Gallery pane's summary, a bought pane's).
 * An answer of its own, so `PaneSummarySchema` keeps its shape for a web build from before.
 */
export const PanePlacesResponseSchema = z.strictObject({
  panes: z.array(
    z.strictObject({
      paneId: Id,
      summary: z.string().nullable(),
      canvases: z.array(z.strictObject({ id: Id, name: z.string() })),
    }),
  ),
});
export type PanePlaces = z.infer<typeof PanePlacesResponseSchema>['panes'][number];

export const PaneVersionSummarySchema = z.strictObject({
  number: z.int().min(1),
  createdAt: Timestamp,
  sizeBytes: z.int().min(0),
});

export const PaneDetailSchema = z.strictObject({
  id: Id,
  name: z.string(),
  gallerySlug: GallerySlugSchema.nullable(),
  locked: z.boolean(),
  /** Null when the pane is locked (FR-13.5). */
  draft: DraftFilesSchema.nullable(),
  draftUpdatedAt: Timestamp.nullable(),
  versions: z.array(PaneVersionSummarySchema),
  usages: z.array(z.strictObject({ canvasId: Id, canvasName: z.string() })),
  /** Editor preview bindings (FR-04.4): slot → secret id. */
  previewBindings: z.record(SecretNameSchema, Id),
  listing: PaneListingSchema.nullable(),
});

/** A pane with what its preview's frame may load (`?frame=1`, SEC-32). */
export const PaneFrameDetailSchema = PaneDetailSchema.extend({ pictures: PicturesSchema });

export const SaveDraftResponseSchema = z.strictObject({ draftUpdatedAt: Timestamp });

export const PaneVersionSchema = z.strictObject({
  number: z.int().min(1),
  html: z.string(),
  css: z.string(),
  js: z.string(),
  manifest: ManifestSchema,
  createdAt: Timestamp,
});

// --- MCP access tokens (FR-14) --------------------------------------------------------------
export const AccessTokenScopeSchema = z.enum(['read', 'build']);
/** A token as Account lists it: never the token or its hash. */
export const AccessTokenSummarySchema = z.strictObject({
  id: Id,
  name: z.string(),
  /** The token's first characters, e.g. "dp_mcp_Ab3x9". */
  prefix: z.string(),
  scope: AccessTokenScopeSchema,
  createdAt: Timestamp,
  expiresAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
});
export const CreateAccessTokenRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(MCP.maxNameLength),
  scope: AccessTokenScopeSchema,
  expiresInDays: z.union([z.literal(MCP.expiryDays[0]), z.literal(MCP.expiryDays[1])]),
});
/** The only time the token itself is sent: right after it is made. */
export const CreateAccessTokenResponseSchema = z.strictObject({
  token: z.string().regex(MCP.tokenPattern),
  accessToken: AccessTokenSummarySchema,
});
export const McpActivitySchema = z.array(
  z.strictObject({
    action: z.enum(['mcp.call', 'token.create', 'token.revoke', 'oauth.grant', 'oauth.revoke']),
    /** The tool called, for mcp.call. */
    tool: z.string().nullable(),
    /** Whether the call succeeded, for mcp.call. */
    ok: z.boolean().nullable(),
    tokenName: z.string().nullable(),
    createdAt: Timestamp,
  }),
);

// --- OAuth for agents (FR-14.6) ---------------------------------------------------------------
const OAuthParam = z.string().max(OAUTH.maxUrlLength).optional();
/** The authorization request's parameters, as the client put them in the consent page's URL. */
export const AuthorizeParamsSchema = z.object({
  response_type: OAuthParam,
  client_id: OAuthParam,
  redirect_uri: OAuthParam,
  code_challenge: OAuthParam,
  code_challenge_method: OAuthParam,
  state: OAuthParam,
  scope: OAuthParam,
  resource: OAuthParam,
});
/** What the consent page shows, or (redirect set) where to send the browser instead. */
export const AuthorizeRequestResponseSchema = z.union([
  z.strictObject({ redirect: z.url() }),
  z.strictObject({
    redirect: z.null(),
    client: z.strictObject({ name: z.string(), redirectHost: z.string() }),
    maxAccess: AccessTokenScopeSchema,
    onMax: z.boolean(),
  }),
]);
export const AuthorizeDecisionRequestSchema = z.strictObject({
  params: AuthorizeParamsSchema,
  decision: z.enum(['allow', 'deny']),
  access: AccessTokenScopeSchema,
});
export const AuthorizeDecisionResponseSchema = z.strictObject({ redirect: z.url() });
/** A connected app as Account lists it. Never a token. */
export const OAuthGrantSummarySchema = z.strictObject({
  id: Id,
  clientName: z.string(),
  scope: AccessTokenScopeSchema,
  createdAt: Timestamp,
  expiresAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
});

// --- export and import (FR-04.10) -----------------------------------------------------------
/** One pane in an export file: its name, its four files as the editor has them, and the Gallery
 * pane it was copied from (kept on import only if that Gallery pane exists). Never secrets. */
export const ExportedPaneSchema = z.strictObject({
  name: PaneName,
  gallerySlug: GallerySlugSchema.nullable(),
  ...DraftFilesSchema.shape,
});
/** The file a user downloads and imports. Anything else, or anything more, is refused. */
export const PanesFileSchema = z.strictObject({
  format: z.literal(PANE_FILE.format),
  version: z.literal(PANE_FILE.version),
  exportedAt: Timestamp,
  panes: z.array(ExportedPaneSchema).min(1).max(PANE.maxPerFile),
});
export const ExportPanesRequestSchema = z.strictObject({
  paneIds: z
    .array(Id)
    .min(1)
    .max(PANE.maxPerFile)
    .refine((ids) => new Set(ids).size === ids.length, 'each pane at most once'),
});
export const ImportPanesResponseSchema = z.strictObject({
  /** In the file's order. `versioned`: its manifest was valid, so it was saved as version 1. */
  panes: z.array(z.strictObject({ id: Id, name: z.string(), versioned: z.boolean() })),
});

// --- gallery (FR-13) -------------------------------------------------------------------------
/** What the Gallery shows about a pane. Never its code (FR-13.5). */
export const GalleryEntrySchema = z.strictObject({
  slug: GallerySlugSchema,
  name: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  /** How often it calls out, for people; null if it never does. */
  refresh: z.string().nullable(),
  steps: z.array(z.strictObject({ head: z.string(), text: z.string() })),
  manifest: ManifestSchema,
  /** "max": an extended pane that only Max users can add (FR-13.7, OQ-88). */
  plan: z.enum(['pro', 'max']),
  /** For a Max pane, the Pro pane it extends; null otherwise. */
  extends: GallerySlugSchema.nullable(),
  /** What to know about the service it uses (a plan, limit, terms or end date), or null (OQ-98). */
  note: z.string().nullable(),
  /** The Max panes that extend this one. */
  extendedBy: z.array(GallerySlugSchema),
  /** Whether this user can add it now: false for a Max pane when they aren't on Max. */
  available: z.boolean(),
});
export const UseGalleryPaneRequestSchema = z.strictObject({
  name: PaneName,
  /** The canvas to place it on, or null to only add it to My panes. */
  canvasId: Id.nullable(),
  /** Settings, checked against the pane's manifest (missing ones take its defaults). */
  props: z.record(z.string(), JsonValueSchema).optional(),
  /** Secret slot → one of the user's secrets. */
  slots: z.record(SecretNameSchema, Id).optional(),
});
export const UseGalleryPaneResponseSchema = z.strictObject({
  paneId: Id,
  instanceId: Id.nullable(),
});

export const SaveVersionResponseSchema = z.strictObject({
  number: z.int().min(1),
  created: z.boolean(),
});

export const PaneInUseSchema = z.strictObject({
  code: z.literal('PANE_IN_USE'),
  canvases: z.array(z.strictObject({ id: Id, name: z.string() })),
});

// --- secrets -------------------------------------------------------------------------------
const SecretValue = z
  .string()
  .min(1)
  .refine(
    (v) => utf8ByteLength(v) <= DEFAULT_LIMITS.secretValueBytes,
    `must be at most ${DEFAULT_LIMITS.secretValueBytes} bytes`,
  );
const AllowedHosts = z
  .array(ExactHostSchema)
  .min(1)
  .max(DEFAULT_LIMITS.hostsPerSecret)
  .refine((h) => new Set(h).size === h.length, 'duplicate host');

/**
 * LR-64 (OQ-114): where a secret's value may go in a request. 'header': one header only (the
 * default); 'anywhere': also the address or the body, for an API that takes its key there.
 */
export const SecretPlacementSchema = z.enum(['header', 'anywhere']);
export const CreateSecretRequestSchema = z.strictObject({
  name: SecretNameSchema,
  value: SecretValue,
  allowedHosts: AllowedHosts,
  placement: SecretPlacementSchema.optional(),
});
export const UpdateSecretRequestSchema = z
  .strictObject({
    value: SecretValue.optional(),
    allowedHosts: AllowedHosts.optional(),
    placement: SecretPlacementSchema.optional(),
  })
  .refine(
    (v) => v.value !== undefined || v.allowedHosts !== undefined || v.placement !== undefined,
    'nothing to update',
  );

/** FR-08.4: deleting a bound secret needs `?confirm=true`. */
export const DeleteSecretQuerySchema = z.strictObject({ confirm: z.literal('true').optional() });

/** FR-08.2/08.3, OQ-13. Never contains the value (SEC-03). */
export const SecretSummarySchema = z.strictObject({
  id: Id,
  name: SecretNameSchema,
  hint: z.string(),
  weak: z.boolean(),
  allowedHosts: z.array(z.string()),
  placement: SecretPlacementSchema,
  bindingCount: z.int().min(0),
  lastUsedAt: Timestamp.nullable(),
});

/**
 * OQ-116 (screen 14): for the Keys page, when each secret was added and which panes on which
 * canvases use it. An answer of its own, so the list (`SecretSummarySchema`) keeps its shape for
 * a web build from before. Never contains a value (SEC-03).
 */
export const SecretUsageSchema = z.strictObject({
  secretId: Id,
  createdAt: Timestamp,
  panes: z.array(
    z.strictObject({
      paneId: Id,
      paneName: z.string(),
      /** The Gallery pane it was made from, for its picture; null for the user's own. */
      gallerySlug: z.string().nullable(),
      canvasId: Id,
      canvasName: z.string(),
    }),
  ),
});
export const SecretUsagesResponseSchema = z.strictObject({ secrets: z.array(SecretUsageSchema) });

/**
 * OQ-116 (screen 14): a service the Gallery's panes take a key for, offered when a user adds a
 * key: the name and hosts those panes expect, so the user types neither. The same for everyone.
 */
export const KeyServiceSchema = z.strictObject({
  name: z.string(),
  hosts: z.array(z.string()),
  slots: z.array(
    z.strictObject({
      name: SecretNameSchema,
      /** What to paste, in the panes' own words. */
      label: z.string(),
      /** Panes ask for different access, so `label` is only what their labels share. */
      varies: z.boolean(),
    }),
  ),
  /** How many Gallery panes use it. */
  panes: z.int().min(1),
  /** A few of them. */
  slugs: z.array(z.string()),
});
export const KeyServicesResponseSchema = z.strictObject({ services: z.array(KeyServiceSchema) });
export type KeyService = z.infer<typeof KeyServiceSchema>;
export type SecretUsage = z.infer<typeof SecretUsageSchema>;

export const SecretInUseSchema = z.strictObject({
  code: z.literal('SECRET_IN_USE'),
  usages: z.array(z.strictObject({ paneName: z.string(), canvasId: Id, canvasName: z.string() })),
});

// --- proxy ---------------------------------------------------------------------------------
export const ProxyContextSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('instance'), instanceId: Id }),
  z.strictObject({ type: z.literal('preview'), paneId: Id }),
]);

export const HttpMethodSchema = z.enum(PROXY.methods);
export const HeaderPairsSchema = z.array(
  z.tuple([z.string().min(1).max(256), z.string().max(PROXY.maxSubstitutedHeaderBytes)]),
);

export const ProxyRequestSchema = z.strictObject({
  context: ProxyContextSchema,
  request: z
    .strictObject({
      method: HttpMethodSchema,
      url: z
        .string()
        .min(1)
        .max(PROXY.maxUrlLength * 2),
      headers: HeaderPairsSchema.max(PROXY.maxHeaders),
      body: z.string().nullable().default(null),
      bodyEncoding: z.enum(['text', 'base64']).default('text'),
      cache: z.int().min(0).max(PROXY.maxCacheSeconds).default(0),
    })
    .refine((r) => r.cache === 0 || r.method === 'GET', {
      path: ['cache'],
      message: 'cache is only allowed with GET (OQ-37)',
    }),
});

export const ProxyResponseSchema = z.strictObject({
  status: z.int().min(100).max(599),
  statusText: z.string(),
  headers: HeaderPairsSchema,
  body: z.string(),
  bodyEncoding: z.enum(['text', 'base64']),
  fromCache: z.boolean(),
  durationMs: z.int().min(0),
});

// --- read-only links (FR-17, OQ-103) ---------------------------------------------------------
/** A link's token: the share id's 32 hex digits, then 22 characters of its HMAC (base64url). */
export const ShareTokenSchema = z.string().regex(/^[0-9a-f]{32}[A-Za-z0-9_-]{22}$/u);

export const CanvasShareSchema = z.strictObject({
  url: z.url(),
  blur: z.boolean(),
  createdAt: z.iso.datetime({ offset: true }),
});
/** The owner's view: the link if there is one, and whether their plan allows links (Pro and up). */
export const CanvasShareStateSchema = z.strictObject({
  share: CanvasShareSchema.nullable(),
  available: z.boolean(),
});
export const CreateShareRequestSchema = z.strictObject({
  blur: z.boolean().default(true),
  /** Whose keys the panes use (FR-20.3); a new link keeps the old one's choice when left out. */
  keys: z.enum(['owner', 'viewer']).optional(),
});
export const UpdateShareRequestSchema = z.strictObject({ blur: z.boolean() });

/** A placement as a viewer sees it: where it is, and whether it is shown at all (FR-17.4). */
export const SharedInstanceSchema = z.strictObject({
  id: Id,
  paneName: z.string(),
  versionNumber: z.int().min(1).nullable(),
  x: Pos,
  y: Pos,
  w: Dim,
  h: Dim,
  shown: z.boolean(),
});
/** What anyone with the link gets: no owner, no ids of secrets, no settings panel data. */
export const SharedCanvasSchema = z.strictObject({
  name: z.string(),
  kind: CanvasKind,
  columns: Columns,
  cellHeight: CellHeight,
  sections: z.array(SectionSchema),
  blur: z.boolean(),
  instances: z.array(SharedInstanceSchema),
});
export const ShareProxyRequestSchema = z.strictObject({
  instanceId: Id,
  request: ProxyRequestSchema.shape.request,
});

// --- sharing with people (FR-20, OQ-107) ------------------------------------------------------
/** Whose keys a shared canvas's panes use: the owner's, or each viewer's own (FR-20.3). */
export const ShareKeysSchema = z.enum(['owner', 'viewer']);
const ShareEmail = z.email().max(254);
const GroupName = z.string().trim().min(1).max(SHARING.groupNameMaxLength);
const MostPeople = Math.max(SHARING.people.max, SHARING.people.ultra);

export const ShareGroupSchema = z.strictObject({
  id: Id,
  name: z.string(),
  /** `opened`: has opened something the owner shares with people. Never whether they have an account. */
  members: z.array(z.strictObject({ email: z.email(), opened: z.boolean() })),
});
/** The owner's groups and what their plan allows (none below Max). */
export const ShareGroupsResponseSchema = z.strictObject({
  available: z.boolean(),
  maxGroups: z.int().min(0),
  maxPeople: z.int().min(0),
  groups: z.array(ShareGroupSchema),
});
/**
 * OQ-116 (screen 18): the canvases each of the owner's groups sees. An answer of its own:
 * `ShareGroupsResponseSchema` keeps its shape for a web build from before.
 */
export const ShareGroupCanvasesResponseSchema = z.strictObject({
  groups: z.array(
    z.strictObject({
      groupId: Id,
      canvases: z.array(z.strictObject({ id: Id, name: z.string() })),
    }),
  ),
});

export const CreateShareGroupRequestSchema = z.strictObject({
  name: GroupName,
  emails: z.array(ShareEmail).max(MostPeople),
});
export const UpdateShareGroupRequestSchema = z
  .strictObject({
    name: GroupName.optional(),
    emails: z.array(ShareEmail).max(MostPeople).optional(),
  })
  .refine((b) => b.name !== undefined || b.emails !== undefined, { message: 'Nothing to change.' });

export const PeopleShareSchema = z.strictObject({
  keys: ShareKeysSchema,
  blur: z.boolean(),
  groupIds: z.array(Id),
  emails: z.array(z.email()),
  /** Everyone it reaches: the addresses and the groups' members, once each. */
  people: z.int().min(0),
  createdAt: Timestamp,
});
export const PeopleShareStateSchema = z.strictObject({
  share: PeopleShareSchema.nullable(),
  /** Max and Ultra share with people. */
  available: z.boolean(),
  maxPeople: z.int().min(0),
});
export const PutPeopleShareRequestSchema = z.strictObject({
  keys: ShareKeysSchema,
  blur: z.boolean().default(true),
  groupIds: z.array(Id).max(Math.max(SHARING.groups.max, SHARING.groups.ultra)),
  emails: z.array(ShareEmail).max(MostPeople),
});
/** A read-only link's key choice; null when the canvas has no link. */
export const LinkKeysSchema = z.strictObject({ keys: ShareKeysSchema.nullable() });
export const PutLinkKeysRequestSchema = z.strictObject({ keys: ShareKeysSchema });

/** One canvas shared with the signed-in user. */
export const SharedWithMeSchema = z.strictObject({
  id: Id,
  kind: z.enum(['people', 'link']),
  canvasName: z.string(),
  /** Who shared it; null for a link, which never names its owner (FR-17.2). */
  ownerEmail: z.email().nullable(),
  keys: ShareKeysSchema,
  /** Not opened yet. */
  isNew: z.boolean(),
  /** The owner's plan no longer allows this share (FR-20.10). */
  paused: z.boolean(),
});
export const SharedWithMeResponseSchema = z.strictObject({
  shares: z.array(SharedWithMeSchema),
});
/**
 * OQ-116 (screen 20): for the Shared with you list, whether each share is waiting for the
 * viewer: on viewers' own keys, with a slot that has no key yet or a host not approved yet. An
 * answer of its own, so `SharedWithMeSchema` keeps its shape for a web build from before.
 */
export const SharedNeedsResponseSchema = z.strictObject({
  shares: z.array(z.strictObject({ id: Id, needsKeys: z.boolean() })),
});
/** A secret slot the panes of a share on viewers' own keys need (FR-20.5). */
export const ViewerSlotSchema = z.strictObject({
  slot: SecretNameSchema,
  /** Where a secret in this slot may be sent: every pane's slot hosts. */
  hosts: z.array(z.string()),
  panes: z.array(z.string()),
  /** The viewer's secret for it, if they chose one. */
  secretId: Id.nullable(),
});
export const ViewerCanvasSchema = z.strictObject({
  id: Id,
  kind: z.enum(['people', 'link']),
  ownerEmail: z.email().nullable(),
  keys: ShareKeysSchema,
  /** Why nothing runs: the owner's plan no longer allows the share (FR-20.10). */
  paused: z.boolean(),
  /** Null while paused. */
  canvas: SharedCanvasSchema.nullable(),
  /** The fastest refresh the panes get: the viewer's plan on their keys, a minute on the owner's. */
  minRefreshSeconds: z.int().min(1),
  /** Viewers' own keys only (empty otherwise): the slots, every host data can reach, and what changed. */
  slots: z.array(ViewerSlotSchema),
  hosts: z.array(z.string()),
  /** Hosts the viewer hasn't approved yet (all of them before the first time). */
  newHosts: z.array(z.string()),
  /** The viewer's keys are in use: every slot has one and no host is new. */
  keysReady: z.boolean(),
});
export const PutViewerKeysRequestSchema = z.strictObject({
  keys: z.array(z.strictObject({ slot: SecretNameSchema, secretId: Id })).max(64),
  /** The hosts the viewer was shown and approves. */
  hosts: z.array(z.string().max(253)).max(512),
});
export const JoinLinkResponseSchema = z.strictObject({ id: Id });

// --- alerts from panes (FR-19, OQ-105) -------------------------------------------------------
export const CreateAlertRequestSchema = AlertParamsSchema.extend({ instanceId: Id });
// `emailed` and `email` below are left from when alerts were emailed (before FR-19.3 changed). The
// web app now ignores them; the api still sends them so a tab opened before a deploy keeps working
// (its stricter schemas require them). They go in the release after next, with the two columns.
/** POST /v1/alerts. The pane gets only `sent` (AlertResultSchema). */
export const CreateAlertResponseSchema = z.strictObject({
  sent: z.boolean(),
  /** Always false. */
  emailed: z.literal(false),
});
export const AlertSummarySchema = z.strictObject({
  id: Id,
  /** Kept as they were when it was sent, so an alert outlives a renamed or deleted pane. */
  paneName: z.string(),
  canvasName: z.string(),
  canvasId: Id.nullable(),
  title: z.string(),
  body: z.string(),
  /** Whether it was emailed, when alerts were (none are now). */
  emailed: z.boolean(),
  createdAt: z.iso.datetime({ offset: true }),
});
export const AlertsResponseSchema = z.strictObject({
  /** Always false: alerts aren't emailed. */
  email: z.literal(false),
  alerts: z.array(AlertSummarySchema).max(ALERTS.listLimit),
});
/**
 * OQ-116 (screen 18): which alerts are new. An answer of its own: `AlertsResponseSchema` keeps
 * its shape for a web build from before.
 */
export const AlertsSeenResponseSchema = z.strictObject({
  /** When the user last opened their alerts; null if never. */
  seenAt: z.iso.datetime({ offset: true }).nullable(),
  /** Alerts since then (kept 90 days, so it stays small). */
  newCount: z.int().min(0),
  /** For the latest alerts that came from a Gallery pane still on a canvas: its picture. */
  pictures: z.array(z.strictObject({ alertId: Id, gallerySlug: z.string() })).max(ALERTS.listLimit),
});
export type AlertsSeen = z.infer<typeof AlertsSeenResponseSchema>;

/** PATCH /v1/alerts/settings, which a tab from before a deploy may still send: changes nothing. */
export const UpdateAlertSettingsRequestSchema = z.strictObject({ email: z.boolean() });

// --- usage & health ------------------------------------------------------------------------
export const ProxyLogEntrySchema = z.strictObject({
  at: Timestamp,
  paneName: z.string().nullable(),
  method: HttpMethodSchema,
  host: z.string(),
  urlTemplate: z.string(),
  status: z.int().nullable(),
  errorCode: ErrorCodeSchema.nullable(),
  durationMs: z.int().min(0),
  cacheHit: z.boolean(),
});

export const UsageResponseSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  proxyCalls: z.int().min(0),
  cacheHits: z.int().min(0),
  limit: z.int().min(1),
  recent: z.array(ProxyLogEntrySchema).max(50),
});

/**
 * OQ-136: what Free gets once and how much of it is used: calls made with a key. Null on a paid
 * plan, which has no such count. An answer of its own, like the one below.
 */
export const UsageOnceResponseSchema = z.strictObject({
  callsWithKeys: z.strictObject({ used: z.int().min(0), limit: z.int().min(1) }).nullable(),
});

/**
 * OQ-116 (screen 15): which panes made this month's calls, the busiest first. From the call log
 * (kept 30 days, written best effort), so the numbers can be a little under the month's total.
 * An answer of its own: `UsageResponseSchema` keeps its shape for a web build from before.
 */
export const UsageByPaneResponseSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  panes: z
    .array(
      z.strictObject({
        /** Null for a pane that was since deleted. */
        paneId: Id.nullable(),
        paneName: z.string().nullable(),
        /** The Gallery pane it was made from, for its picture. */
        gallerySlug: z.string().nullable(),
        calls: z.int().min(0),
        cacheHits: z.int().min(0),
        /** Its first request this month: with `calls`, how often it asks. */
        firstCallAt: Timestamp,
      }),
    )
    .max(20),
});
export type UsageByPane = z.infer<typeof UsageByPaneResponseSchema>['panes'][number];

export const HealthResponseSchema = z.strictObject({
  status: z.enum(['ok', 'fail']),
  checks: z.record(z.string(), z.enum(['ok', 'fail'])).optional(),
});

export type CreateCanvasRequest = z.infer<typeof CreateCanvasRequestSchema>;
export type CanvasKind = z.infer<typeof CanvasKindSchema>;
export type CanvasDetail = z.infer<typeof CanvasDetailSchema>;
export type PutLayoutRequest = z.infer<typeof PutLayoutRequestSchema>;
export type InstanceRuntime = z.infer<typeof InstanceRuntimeSchema>;
export type InstanceFrameRuntime = z.infer<typeof InstanceFrameRuntimeSchema>;
export type PaneFrameDetail = z.infer<typeof PaneFrameDetailSchema>;
export type PaneDetail = z.infer<typeof PaneDetailSchema>;
export type PanesFile = z.infer<typeof PanesFileSchema>;
export type ExportedPane = z.infer<typeof ExportedPaneSchema>;
export type GalleryEntry = z.infer<typeof GalleryEntrySchema>;
export type UseGalleryPaneRequest = z.infer<typeof UseGalleryPaneRequestSchema>;
export type SecretSummary = z.infer<typeof SecretSummarySchema>;
export type ProxyRequest = z.infer<typeof ProxyRequestSchema>;
export type ProxyResponse = z.infer<typeof ProxyResponseSchema>;
export type UsageResponse = z.infer<typeof UsageResponseSchema>;
export type CanvasShareState = z.infer<typeof CanvasShareStateSchema>;
export type AlertSummary = z.infer<typeof AlertSummarySchema>;
export type SharedCanvas = z.infer<typeof SharedCanvasSchema>;
export type ShareKeys = z.infer<typeof ShareKeysSchema>;
export type ShareGroup = z.infer<typeof ShareGroupSchema>;
export type ShareGroupsResponse = z.infer<typeof ShareGroupsResponseSchema>;
export type PeopleShareState = z.infer<typeof PeopleShareStateSchema>;
export type SharedWithMe = z.infer<typeof SharedWithMeSchema>;
export type ViewerCanvas = z.infer<typeof ViewerCanvasSchema>;
export type InvitesResponse = z.infer<typeof InvitesResponseSchema>;
export type InviteStatus = z.infer<typeof InviteStatusSchema>;
