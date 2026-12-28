// Drizzle schema, TDD §4. Every row a user owns is reachable from `users` through ON DELETE CASCADE
// (FR-01.5); proxy_logs, usage_monthly and audit_log have no FK by design and are deleted
// explicitly on account deletion (OQ-03).
import type { Section } from '@dotpane/shared';
import { sql } from 'drizzle-orm';
import {
  foreignKey,
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
/** UUID v7 from Postgres 18's built-in uuidv7(); secrets pass their own (their id is part of the AAD). */
const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();

/** OQ-61: emails are stored lowercased in plain text (no citext extension needed). */
const email = (name: string) => text(name).notNull();
const lowercase = (table: string, column: string) =>
  check(`${table}_${column}_lowercase`, sql.raw(`"${column}" = lower("${column}")`));

export const users = pgTable(
  'users',
  {
    id: id(),
    email: email('email').unique(),
    name: text('name'),
    avatarUrl: text('avatar_url'),
    githubId: text('github_id').unique(),
    wrappedDek: text('wrapped_dek'),
    kmsKeyId: text('kms_key_id'),
    lastCanvasId: uuid('last_canvas_id').references((): AnyPgColumn => canvases.id, {
      onDelete: 'set null',
    }),
    /**
     * Unused since FR-19.3 changed (alerts aren't emailed). Kept until a later release drops it, so
     * the api still running the version before can read users while a deploy switches over.
     */
    alertsByEmail: boolean('alerts_by_email').notNull().default(true),
    /**
     * LR-01 (FR-01.7): switched off by the operator. Such an account can't sign in, its
     * sessions and tokens stop working, and nothing it shared or sells is served.
     */
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    /**
     * FR-21.15: when the account was last seen signed in, to the day (set with a new session and
     * each time a session is extended, which is at most once a day). Its public pane is shown
     * while this is within WALL.inactiveDays. A default, like every column added here, so the api
     * still running the version before can write users while a deploy switches over; an account
     * from before the column counts as seen on the day it was added.
     */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * LR-36 (FR-16.8): how many invitees ever counted for this user's free months. Kept here
     * because a counted invitee who deletes their account takes their referral row with them.
     */
    referralsCounted: integer('referrals_counted').notNull().default(0),
    /**
     * LR-51 (OQ-114): the operator stopped this account selling. Its studio is closed and its
     * listings are off the Marketplace; the rest of the account works.
     */
    sellingBlockedAt: timestamp('selling_blocked_at', { withTimezone: true }),
    /** OQ-116 (screen 18): when the user last opened Settings → Alerts; later ones are new. */
    alertsSeenAt: timestamp('alerts_seen_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    lowercase('users', 'email'),
    // LR-69: GitHub's display name, which the api cuts to this length.
    check('users_name_length', sql`${t.name} IS NULL OR length(${t.name}) <= 100`),
    check('users_referrals_counted', sql`${t.referralsCounted} >= 0`),
    // LR-36: the invites job reads the users with counted invitees every night.
    index('users_referrals_counted_idx')
      .on(t.referralsCounted)
      .where(sql`${t.referralsCounted} > 0`),
    // LR-32: deleting a canvas looks this up.
    index('users_last_canvas_idx')
      .on(t.lastCanvasId)
      .where(sql`${t.lastCanvasId} IS NOT NULL`),
  ],
);

export const invites = pgTable(
  'invites',
  {
    email: email('email').primaryKey(),
    invitedBy: text('invited_by'),
    createdAt: createdAt(),
    usedAt: ts('used_at'),
  },
  () => [lowercase('invites', 'email')],
);

/**
 * Plans given without a subscription (FR-12.7), by address, so a grant can come before the account
 * (like an invite): the owner's grants from the plan CLI, and Pro for every account and invite
 * that existed before the Free plan (migration 0006). A subscription's plan, when better, wins.
 * `expires_at` is null for a permanent grant; a free month earned by inviting friends (FR-16.8)
 * is a grant that ends by itself, and an expired grant counts as no grant.
 */
export const planGrants = pgTable(
  'plan_grants',
  {
    email: email('email').primaryKey(),
    plan: text('plan', { enum: ['pro', 'max', 'ultra'] }).notNull(),
    grantedBy: text('granted_by'),
    createdAt: createdAt(),
    expiresAt: ts('expires_at'),
  },
  (t) => [
    lowercase('plan_grants', 'email'),
    check('plan_grants_plan_valid', sql`${t.plan} IN ('pro', 'max', 'ultra')`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    /** sha256(token) hex; the raw token only ever lives in the cookie (SEC-12). */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    userAgent: text('user_agent'),
    ip: inet('ip'),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

export const magicLinks = pgTable(
  'magic_links',
  {
    tokenHash: text('token_hash').primaryKey(),
    email: email('email'),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: createdAt(),
    requestIp: inet('request_ip'),
    /**
     * OQ-115: the email's sign-in code, as HMAC-SHA256 under AUTH_COOKIE_SECRET of the address
     * and the code (a 6-digit code is too small to keep as a plain hash). It dies with the link.
     */
    codeHash: text('code_hash'),
  },
  (t) => [
    index('magic_links_created_idx').on(t.createdAt),
    // LR-69: an account deletion removes the address's links.
    index('magic_links_email_idx').on(t.email),
    lowercase('magic_links', 'email'),
  ],
);

export const canvases = pgTable(
  'canvases',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    columns: integer('columns').notNull().default(12),
    cellHeight: integer('cell_height').notNull().default(64),
    position: integer('position').notNull(),
    layoutVersion: integer('layout_version').notNull().default(0),
    /** FR-03.7: 'dashboard' (the column grid) or 'board' (the endless canvas). */
    kind: text('kind').$type<'dashboard' | 'board'>().notNull().default('dashboard'),
    /** A board's sections (FR-03.10), validated by @dotpane/shared before every write. */
    sections: jsonb('sections').$type<Section[]>().notNull().default([]),
    /** FR-23.2: how panes' extended views open here: when the pointer rests, from a button, or never. */
    extendedOpens: text('extended_opens')
      .$type<'hover' | 'button' | 'off'>()
      .notNull()
      .default('hover'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('canvases_user_position_idx').on(t.userId, t.position),
    check('canvases_kind', sql`${t.kind} in ('dashboard', 'board')`),
    check('canvases_extended_opens', sql`${t.extendedOpens} in ('hover', 'button', 'off')`),
    check('canvases_sections_array', sql`jsonb_typeof(${t.sections}) = 'array'`),
    // LR-69: the api's limits (BOARD.maxSections; a section is ~200 bytes) held by the database too.
    check(
      'canvases_sections_size',
      // CASE: jsonb_array_length raises on a non-array, which canvases_sections_array reports.
      sql`case when jsonb_typeof(${t.sections}) = 'array' then jsonb_array_length(${t.sections}) <= 50 and length(${t.sections}::text) <= 20000 else true end`,
    ),
    check('canvases_name_length', sql`length(${t.name}) between 1 and 60`),
    check('canvases_columns_range', sql`${t.columns} between 6 and 24`),
    check('canvases_cell_height_range', sql`${t.cellHeight} between 40 and 120`),
  ],
);

export const panes = pgTable(
  'panes',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    draftHtml: text('draft_html').notNull().default(''),
    draftCss: text('draft_css').notNull().default(''),
    draftJs: text('draft_js').notNull().default(''),
    /** Always `{ raw: <exact editor text> }` (OQ-26). */
    draftManifest: jsonb('draft_manifest').$type<{ raw: string }>().notNull(),
    draftUpdatedAt: ts('draft_updated_at'),
    latestVersionNumber: integer('latest_version_number'),
    /** The Gallery pane this one was copied from (FR-13), or null for the user's own. */
    gallerySlug: text('gallery_slug'),
    /**
     * A Marketplace copy (FR-15): the listing and version it came from, and the redemption that
     * gave access (null for a free listing). The listing may be gone; the copy stays.
     */
    listingId: uuid('listing_id').references((): AnyPgColumn => listings.id, {
      onDelete: 'set null',
    }),
    listingVersion: integer('listing_version'),
    redemptionId: uuid('redemption_id').references((): AnyPgColumn => keyRedemptions.id, {
      onDelete: 'set null',
    }),
    /**
     * SEC-32: the pane came from a file (FR-04.10), so its code is someone else's. Its frame then
     * loads pictures only from its declared hosts. Set on import and never cleared.
     */
    imported: boolean('imported').notNull().default(false),
    /**
     * LR-51 (OQ-114): a Marketplace copy whose listing the operator removed. It doesn't run until
     * the buyer chooses to keep it, which clears this.
     */
    heldAt: timestamp('held_at', { withTimezone: true }),
    /**
     * LR-64 (OQ-114): for a pane someone else wrote (a Marketplace copy, a file's, an agent's), the
     * hosts the user let it change things at; everywhere else it only reads (GET, HEAD).
     */
    writeHosts: jsonb('write_hosts').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // LR-69: plain ascending, so `order by updated_at desc` reads it backwards; a `DESC NULLS LAST`
    // index can't serve that order (DESC means NULLS FIRST) and the rows were sorted every time.
    index('panes_user_updated_idx').on(t.userId, t.updatedAt),
    // LR-32: deleting a listing or a key redemption looks these up; mostly empty, so partial.
    index('panes_listing_idx')
      .on(t.listingId)
      .where(sql`${t.listingId} IS NOT NULL`),
    index('panes_redemption_idx')
      .on(t.redemptionId)
      .where(sql`${t.redemptionId} IS NOT NULL`),
    check('panes_name_length', sql`length(${t.name}) between 1 and 80`),
    check('panes_gallery_slug_length', sql`length(${t.gallerySlug}) between 1 and 64`),
    check(
      'panes_write_hosts',
      sql`jsonb_typeof(${t.writeHosts}) = 'array' AND jsonb_array_length(${t.writeHosts}) <= 20`,
    ),
  ],
);

export const paneVersions = pgTable(
  'pane_versions',
  {
    id: id(),
    paneId: uuid('pane_id')
      .notNull()
      .references(() => panes.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    html: text('html').notNull(),
    css: text('css').notNull(),
    js: text('js').notNull(),
    manifest: jsonb('manifest').notNull(),
    contentHash: text('content_hash').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('pane_versions_pane_number_unique').on(t.paneId, t.number),
    check('pane_versions_number_positive', sql`${t.number} >= 1`),
  ],
);

export const instances = pgTable(
  'instances',
  {
    id: id(),
    canvasId: uuid('canvas_id')
      .notNull()
      .references(() => canvases.id, { onDelete: 'cascade' }),
    /** RESTRICT: a pane in use cannot be deleted (FR-04.8). */
    paneId: uuid('pane_id')
      .notNull()
      .references(() => panes.id, { onDelete: 'restrict' }),
    pinnedVersionNumber: integer('pinned_version_number'),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    w: integer('w').notNull(),
    h: integer('h').notNull(),
    props: jsonb('props').$type<Record<string, unknown>>().notNull().default({}),
    /** FR-23.3: the owner switched this placement's extended view off. */
    extendedOff: boolean('extended_off').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('instances_canvas_idx').on(t.canvasId),
    index('instances_pane_idx').on(t.paneId),
    // A board's positions may be negative (FR-03.7); a dashboard's x, y >= 0 is a layout rule
    // the api applies (FR-03.3). Bounded like every request coordinate (GRID.maxCoordinate).
    check(
      'instances_geometry',
      sql`${t.x} between -10000 and 10000 and ${t.y} between -10000 and 10000 and ${t.w} >= 1 and ${t.h} >= 1`,
    ),
  ],
);

export const secrets = pgTable(
  'secrets',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    iv: bytea('iv').notNull(),
    ciphertext: bytea('ciphertext').notNull(),
    authTag: bytea('auth_tag').notNull(),
    hint: text('hint').notNull(),
    /** Under 8 characters: not scrubbed from responses (OQ-13). Set at write time, like the hint. */
    weak: boolean('weak').notNull().default(false),
    allowedHosts: text('allowed_hosts').array().notNull(),
    /**
     * LR-64 (OQ-114): where in a request the value may go. 'header' (the default): one header
     * only; 'anywhere': also the address or the body, which the owner allows for an API that
     * takes its key there.
     */
    placement: text('placement', { enum: ['header', 'anywhere'] })
      .notNull()
      .default('header'),
    lastUsedAt: ts('last_used_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('secrets_user_name_unique').on(t.userId, t.name),
    check('secrets_name_format', sql`${t.name} ~ '^[A-Z][A-Z0-9_]{0,63}$'`),
    check('secrets_allowed_hosts_count', sql`cardinality(${t.allowedHosts}) between 1 and 10`),
    check('secrets_placement', sql`${t.placement} IN ('header', 'anywhere')`),
  ],
);

export const instanceSecretBindings = pgTable(
  'instance_secret_bindings',
  {
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instances.id, { onDelete: 'cascade' }),
    slot: text('slot').notNull(),
    secretId: uuid('secret_id')
      .notNull()
      .references(() => secrets.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.slot] }),
    index('instance_bindings_secret_idx').on(t.secretId),
  ],
);

export const previewBindings = pgTable(
  'preview_bindings',
  {
    paneId: uuid('pane_id')
      .notNull()
      .references(() => panes.id, { onDelete: 'cascade' }),
    slot: text('slot').notNull(),
    secretId: uuid('secret_id')
      .notNull()
      .references(() => secrets.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.paneId, t.slot] }),
    index('preview_bindings_secret_idx').on(t.secretId),
  ],
);

export const instanceStorage = pgTable(
  'instance_storage',
  {
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instances.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.key] }),
    check('instance_storage_key_length', sql`length(${t.key}) between 1 and 128`),
  ],
);

export const proxyLogs = pgTable(
  'proxy_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').notNull(),
    instanceId: uuid('instance_id'),
    paneId: uuid('pane_id'),
    method: text('method').notNull(),
    host: text('host').notNull(),
    /** Placeholders kept, never values (SEC-05). */
    urlTemplate: text('url_template').notNull(),
    status: integer('status'),
    errorCode: text('error_code'),
    durationMs: integer('duration_ms').notNull(),
    responseBytes: integer('response_bytes'),
    cacheHit: boolean('cache_hit').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    // LR-69: serves the Usage page's last calls (`created_at desc, id desc`) read backwards.
    index('proxy_logs_user_created_idx').on(t.userId, t.createdAt, t.id),
    index('proxy_logs_created_idx').on(t.createdAt),
  ],
);

export const usageMonthly = pgTable(
  'usage_monthly',
  {
    userId: uuid('user_id').notNull(),
    month: date('month').notNull(),
    proxyCalls: integer('proxy_calls').notNull().default(0),
    cacheHits: integer('cache_hits').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.month] }),
    // LR-49: the rollup reads one month's rows to restore lost Redis counters.
    index('usage_monthly_month_idx').on(t.month, t.userId),
  ],
);

export const AUDIT_ACTIONS = [
  'login',
  'logout',
  'secret.create',
  'secret.update',
  'secret.delete',
  'account.delete',
  // Switched off or on by the operator (LR-01, FR-01.7).
  'account.disable',
  'account.enable',
  'invite.add',
  'invite.remove',
  // Plans given with the plan CLI (FR-12.7).
  'plan.grant',
  'plan.revoke',
  // The Marketplace (FR-15).
  'listing.publish',
  'listing.remove',
  /** LR-51: the operator approved a listing's version for the Marketplace. */
  'listing.approve',
  /** LR-51: the operator stopped an account selling, or let it sell again. */
  'seller.block',
  'seller.unblock',
  'listing.add',
  'listing.report',
  // The public canvas (FR-21): the operator's review of a pane.
  'wall.approve',
  'wall.reject',
  'wall.remove',
  'key.create',
  'key.revoke',
  'key.redeem',
  // MCP access tokens and the calls made with them (FR-14, SEC-21).
  'token.create',
  'token.revoke',
  'mcp.call',
  // OAuth connections (FR-14.6, SEC-25).
  'oauth.grant',
  'oauth.revoke',
  // A run of secrets:rewrap, with its counts and the key id (LR-66); no user.
  'secrets.rewrap',
  // A subscription read back from Paddle by `billing sync` (LR-36).
  'billing.sync',
  // The operator desk (FR-24, SEC-36): opened with a right code, and a code that was refused.
  'desk.unlock',
  'desk.refused',
] as const;

/**
 * MCP access tokens (FR-14, SEC-21): like sessions, only sha256(token) is stored; the token is
 * shown once when it is made. `scope` "read" can only call read-only tools. Revoking deletes it.
 */
export const accessTokens = pgTable(
  'access_tokens',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** sha256(token) hex. */
    tokenHash: text('token_hash').notNull().unique(),
    /** The first characters of the token, so the user can tell tokens apart. */
    prefix: text('prefix').notNull(),
    scope: text('scope', { enum: ['read', 'build'] }).notNull(),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [
    index('access_tokens_user_idx').on(t.userId),
    check('access_tokens_scope_valid', sql`${t.scope} IN ('read', 'build')`),
    check('access_tokens_name_length', sql`length(${t.name}) between 1 and 80`),
  ],
);

/**
 * OAuth for agents (FR-14.6, SEC-25). A client registers itself (RFC 7591; public clients only, so
 * no secret). A grant is one user's consent for one client: its scope, the resource (the MCP
 * server's URI) and a hard end 30 days later. Codes and tokens belong to a grant; only their
 * SHA-256 is stored. Revoking or disconnecting deletes the grant, and with it every code and token.
 */
export const oauthClients = pgTable(
  'oauth_clients',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
    createdAt: createdAt(),
    createdIp: inet('created_ip'),
  },
  (t) => [
    check('oauth_clients_name_length', sql`length(${t.name}) between 1 and 100`),
    // LR-69: OAUTH.maxRedirectUris addresses of at most OAUTH.maxUrlLength each (doubled for
    // characters JSON escapes).
    check(
      'oauth_clients_redirect_uris_size',
      sql`case when jsonb_typeof(${t.redirectUris}) = 'array' then jsonb_array_length(${t.redirectUris}) between 1 and 5 and length(${t.redirectUris}::text) <= 20100 else false end`,
    ),
  ],
);

export const oauthGrants = pgTable(
  'oauth_grants',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.id, { onDelete: 'cascade' }),
    scope: text('scope', { enum: ['read', 'build'] }).notNull(),
    resource: text('resource').notNull(),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [
    index('oauth_grants_user_idx').on(t.userId),
    // LR-32: deleting a client looks this up.
    index('oauth_grants_client_idx').on(t.clientId),
    check('oauth_grants_scope_valid', sql`${t.scope} IN ('read', 'build')`),
  ],
);

export const oauthCodes = pgTable(
  'oauth_codes',
  {
    /** sha256(code) hex. */
    codeHash: text('code_hash').primaryKey(),
    grantId: uuid('grant_id')
      .notNull()
      .references(() => oauthGrants.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
  },
  // LR-32: ending a grant looks this up.
  (t) => [index('oauth_codes_grant_idx').on(t.grantId)],
);

export const oauthTokens = pgTable(
  'oauth_tokens',
  {
    /** sha256(token) hex. */
    tokenHash: text('token_hash').primaryKey(),
    grantId: uuid('grant_id')
      .notNull()
      .references(() => oauthGrants.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['access', 'refresh'] }).notNull(),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    /** A refresh token is used once (rotation); its reuse ends the grant. */
    usedAt: ts('used_at'),
  },
  (t) => [
    index('oauth_tokens_grant_idx').on(t.grantId),
    check('oauth_tokens_kind_valid', sql`${t.kind} IN ('access', 'refresh')`),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id'),
    action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    ip: inet('ip'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_user_created_idx').on(t.userId, t.createdAt),
    index('audit_log_created_idx').on(t.createdAt),
    // LR-69: an account deletion removes the invite and plan CLIs' rows naming its address.
    index('audit_log_target_idx')
      .on(t.targetId)
      .where(sql`${t.targetType} IN ('invite', 'plan')`),
  ],
);

/** Paddle's subscription statuses (OQ-83); mirrors BILLING.statuses in @dotpane/shared. */
export const SUBSCRIPTION_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'paused',
  'canceled',
] as const;

/**
 * A user's Paddle customer and their latest subscription (OQ-83). The row is created when the
 * user first starts a checkout; Paddle's webhooks fill in the subscription. `event_at` is the
 * `occurred_at` of the last applied event, so an older event arriving late changes nothing.
 */
export const billing = pgTable(
  'billing',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    paddleCustomerId: text('paddle_customer_id').notNull().unique(),
    subscriptionId: text('subscription_id').unique(),
    status: text('status', { enum: SUBSCRIPTION_STATUSES }),
    priceId: text('price_id'),
    /** Paddle's billing_cycle.interval when the frequency is 1 ('month' or 'year'), else null. */
    period: text('period', { enum: ['month', 'year'] }),
    currentPeriodEndsAt: ts('current_period_ends_at'),
    cancelsAt: ts('cancels_at'),
    eventAt: ts('event_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'billing_status_valid',
      sql`${t.status} IS NULL OR ${t.status} IN ('active', 'trialing', 'past_due', 'paused', 'canceled')`,
    ),
    check('billing_period_valid', sql`${t.period} IS NULL OR ${t.period} IN ('month', 'year')`),
    check(
      'billing_subscription_has_status',
      sql`(${t.subscriptionId} IS NULL) = (${t.status} IS NULL)`,
    ),
  ],
);

// --- The Marketplace (FR-15, SEC-26) -----------------------------------------------------------

/** An Ultra seller's public profile, at dotpane's /u/<handle>. */
export const sellerProfiles = pgTable(
  'seller_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    handle: text('handle').notNull().unique(),
    displayName: text('display_name').notNull(),
    bio: text('bio').notNull().default(''),
    /** The "Get panes" link: https only (SEC-26). */
    storeUrl: text('store_url'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('seller_profiles_handle_format', sql`${t.handle} ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'`),
    check('seller_profiles_name_length', sql`length(${t.displayName}) between 1 and 60`),
    check('seller_profiles_bio_length', sql`length(${t.bio}) <= 400`),
    check(
      'seller_profiles_store_url',
      sql`${t.storeUrl} IS NULL OR (${t.storeUrl} LIKE 'https://%' AND length(${t.storeUrl}) <= 2048)`,
    ),
  ],
);

/** A pane an Ultra seller offers. Its code is in listing_versions; a draft has none yet. */
export const listings = pgTable(
  'listings',
  {
    id: id(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The seller's pane it is published from; the listing keeps its versions if that goes. */
    sourcePaneId: uuid('source_pane_id').references(() => panes.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    summary: text('summary').notNull().default(''),
    description: text('description').notNull().default(''),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    /** 'free': added in one click; 'key': needs a key from the seller. */
    access: text('access', { enum: ['free', 'key'] }).notNull(),
    license: text('license', { enum: ['personal', 'commercial', 'custom'] }).notNull(),
    licenseText: text('license_text').notNull().default(''),
    /** Where to buy it (https), or null for the profile's store link. */
    buyUrl: text('buy_url'),
    /** Store keys this listing accepts (FR-15.6): a Gumroad product id, a Lemon Squeezy product id. */
    gumroadProductId: text('gumroad_product_id'),
    lemonSqueezyProductId: text('lemon_squeezy_product_id'),
    status: text('status', { enum: ['draft', 'published', 'removed'] }).notNull(),
    latestVersion: integer('latest_version'),
    /**
     * LR-51 (OQ-114): the newest version the operator approved, the one the Marketplace shows,
     * adds and offers as an update. A newer `latest_version` waits for review; null: none yet.
     */
    approvedVersion: integer('approved_version'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('listings_seller_idx').on(t.sellerId),
    // LR-32: deleting a pane looks this up.
    index('listings_source_pane_idx')
      .on(t.sourcePaneId)
      .where(sql`${t.sourcePaneId} IS NOT NULL`),
    index('listings_status_idx').on(t.status, t.updatedAt),
    check('listings_name_length', sql`length(${t.name}) between 1 and 80`),
    check('listings_summary_length', sql`length(${t.summary}) <= 140`),
    check('listings_description_length', sql`length(${t.description}) <= 4000`),
    check('listings_license_text_length', sql`length(${t.licenseText}) <= 2000`),
    check(
      'listings_buy_url',
      sql`${t.buyUrl} IS NULL OR (${t.buyUrl} LIKE 'https://%' AND length(${t.buyUrl}) <= 2048)`,
    ),
    check(
      'listings_published_has_version',
      sql`${t.status} <> 'published' OR ${t.latestVersion} IS NOT NULL`,
    ),
    check(
      'listings_approved_version',
      sql`${t.approvedVersion} IS NULL OR (${t.approvedVersion} >= 1 AND ${t.approvedVersion} <= ${t.latestVersion})`,
    ),
  ],
);

/** A published version of a listing: the code, frozen. `codeHash` finds copies (FR-15.3). */
export const listingVersions = pgTable(
  'listing_versions',
  {
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    html: text('html').notNull(),
    css: text('css').notNull(),
    js: text('js').notNull(),
    manifestText: text('manifest_text').notNull(),
    manifest: jsonb('manifest').notNull(),
    codeHash: text('code_hash').notNull(),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.listingId, t.number] }),
    index('listing_versions_code_hash_idx').on(t.codeHash),
    check('listing_versions_notes_length', sql`length(${t.notes}) <= 500`),
  ],
);

/**
 * A picture of a listing's version (FR-15.10, OQ-117): the pane at one of three sizes, taken in
 * the seller's browser when the version is published. The bytes are a still PNG or WebP, checked
 * when they arrive (SEC-33); the Marketplace shows only those of the approved version.
 */
export const listingPictures = pgTable(
  'listing_pictures',
  {
    listingId: uuid('listing_id').notNull(),
    version: integer('version').notNull(),
    kind: text('kind', { enum: ['usual', 'wide', 'phone'] }).notNull(),
    mime: text('mime', { enum: ['image/png', 'image/webp'] }).notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: bytea('bytes').notNull(),
    /** Of the bytes, in hex: the picture's ETag. */
    sha256: text('sha256').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.listingId, t.version, t.kind] }),
    foreignKey({
      name: 'listing_pictures_version_fk',
      columns: [t.listingId, t.version],
      foreignColumns: [listingVersions.listingId, listingVersions.number],
    }).onDelete('cascade'),
    check('listing_pictures_kind', sql`${t.kind} in ('usual', 'wide', 'phone')`),
    check('listing_pictures_mime', sql`${t.mime} in ('image/png', 'image/webp')`),
    check('listing_pictures_bytes', sql`octet_length(${t.bytes}) between 1 and 524288`),
  ],
);

/** A key a seller hands out (FR-15.5). Only its SHA-256 is kept; `prefix` tells keys apart. */
export const licenseKeys = pgTable(
  'license_keys',
  {
    id: id(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    keyHash: text('key_hash').notNull().unique(),
    prefix: text('prefix').notNull(),
    maxAccounts: integer('max_accounts').notNull().default(1),
    expiresAt: ts('expires_at'),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('license_keys_seller_idx').on(t.sellerId, t.createdAt),
    check('license_keys_max_accounts', sql`${t.maxAccounts} between 1 and 100`),
  ],
);

/** The listings a key opens: one, or several for a bundle. */
export const licenseKeyListings = pgTable(
  'license_key_listings',
  {
    keyId: uuid('key_id')
      .notNull()
      .references(() => licenseKeys.id, { onDelete: 'cascade' }),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.keyId, t.listingId] }),
    index('license_key_listings_listing_idx').on(t.listingId),
  ],
);

/**
 * A buyer's use of a key for a listing: a Dotpane key (`keyId`) or a store's key (`storeKeyHash`,
 * its SHA-256, so one store key serves one account). Free adds have no row.
 */
export const keyRedemptions = pgTable(
  'key_redemptions',
  {
    id: id(),
    keyId: uuid('key_id').references(() => licenseKeys.id, { onDelete: 'cascade' }),
    store: text('store', { enum: ['gumroad', 'lemonsqueezy'] }),
    storeKeyHash: text('store_key_hash'),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    redeemedAt: createdAt(),
  },
  (t) => [
    unique('key_redemptions_key_user_listing').on(t.keyId, t.userId, t.listingId),
    unique('key_redemptions_store_key_listing').on(t.storeKeyHash, t.listingId),
    index('key_redemptions_listing_idx').on(t.listingId, t.redeemedAt),
    // LR-32: deleting an account looks this up.
    index('key_redemptions_user_idx').on(t.userId),
    check(
      'key_redemptions_one_kind',
      sql`(${t.keyId} IS NULL) <> (${t.storeKeyHash} IS NULL) AND (${t.storeKeyHash} IS NULL) = (${t.store} IS NULL)`,
    ),
  ],
);

/** "Report this pane" (FR-15.8): read by the owner with the marketplace CLI. */
export const listingReports = pgTable(
  'listing_reports',
  {
    id: id(),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('listing_reports_once').on(t.listingId, t.reporterId),
    // LR-32: deleting an account looks this up.
    index('listing_reports_reporter_idx').on(t.reporterId),
    check('listing_reports_reason_length', sql`length(${t.reason}) between 1 and 1000`),
  ],
);

// --- Invite friends (FR-16.7, FR-16.8, OQ-100) -------------------------------------------------

/** A user's invite link is `{APP_ORIGIN}/i/<code>`; made the first time they open Invite friends. */
export const referralCodes = pgTable(
  'referral_codes',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [check('referral_codes_code_format', sql`${t.code} ~ '^[a-z0-9]{8}$'`)],
);

/**
 * Who invited whom: one row per invited account, made when the account is created through a link.
 * `paid_since` is when the invitee's current unbroken run on a paid plan started (null while not
 * paying); `qualified_at` is when that run reached 30 days, after which the row counts for good.
 */
export const referrals = pgTable(
  'referrals',
  {
    id: id(),
    inviterId: uuid('inviter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    inviteeId: uuid('invitee_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    paidSince: ts('paid_since'),
    qualifiedAt: ts('qualified_at'),
  },
  (t) => [
    index('referrals_inviter_idx').on(t.inviterId, t.createdAt),
    // LR-69: the invites job reads the ones that don't count yet, and counts those that do.
    index('referrals_unqualified_idx')
      .on(t.createdAt)
      .where(sql`${t.qualifiedAt} IS NULL`),
    index('referrals_qualified_idx')
      .on(t.inviterId)
      .where(sql`${t.qualifiedAt} IS NOT NULL`),
    check('referrals_not_self', sql`${t.inviterId} <> ${t.inviteeId}`),
  ],
);

/**
 * A free month owed to an inviter: one per three qualified invitees, at most 12 a year. The
 * referrals job applies it; `how` says whether the next Paddle payment moved a month later or a
 * month of Pro was granted, and both stay null while it waits.
 */
export const referralRewards = pgTable(
  'referral_rewards',
  {
    id: id(),
    inviterId: uuid('inviter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    appliedAt: ts('applied_at'),
    how: text('how', { enum: ['billing_date', 'grant'] }),
    /**
     * LR-35: a subscriber's next payment as read from Paddle, and the date it is being moved to,
     * saved before Paddle is asked to move it. A retry that finds Paddle already at `bill_to`
     * marks the month applied instead of moving the payment a second month.
     */
    billFrom: ts('bill_from'),
    billTo: ts('bill_to'),
  },
  (t) => [
    index('referral_rewards_inviter_idx').on(t.inviterId, t.createdAt),
    // LR-69: the free months still to apply, read by every run of the invites job.
    index('referral_rewards_pending_idx')
      .on(t.createdAt, t.id)
      .where(sql`${t.appliedAt} IS NULL`),
    check(
      'referral_rewards_how_valid',
      sql`${t.how} IS NULL OR ${t.how} IN ('billing_date', 'grant')`,
    ),
    check('referral_rewards_applied_how', sql`(${t.appliedAt} IS NULL) = (${t.how} IS NULL)`),
    check(
      'referral_rewards_bill_dates',
      sql`(${t.billFrom} IS NULL) = (${t.billTo} IS NULL) AND (${t.billTo} IS NULL OR ${t.billTo} > ${t.billFrom})`,
    ),
  ],
);

/**
 * Read-only links to a canvas (FR-17, OQ-103): at most one per canvas. The link's token is the
 * row's id plus an HMAC of it under the api's AUTH_COOKIE_SECRET, so nothing secret is stored
 * here; a new link is a new row, which ends the old one.
 */
export const canvasShares = pgTable(
  'canvas_shares',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    canvasId: uuid('canvas_id')
      .notNull()
      .unique()
      .references(() => canvases.id, { onDelete: 'cascade' }),
    /** Blur values a pane marks private (FR-16.3) for viewers. */
    blur: boolean('blur').notNull().default(true),
    /**
     * Whose keys the panes use (FR-20.3): the owner's (viewers repeat the owner's GETs, FR-17.3) or
     * each viewer's own (viewers sign in and add their keys).
     */
    keys: text('keys', { enum: ['owner', 'viewer'] })
      .notNull()
      .default('owner'),
    createdAt: createdAt(),
  },
  (t) => [
    index('canvas_shares_user_idx').on(t.userId),
    check('canvas_shares_keys_valid', sql`${t.keys} IN ('owner', 'viewer')`),
  ],
);

/**
 * A Max or Ultra owner's saved groups of addresses to share canvases with (FR-20.2, OQ-107). By
 * address, so a group can name people who have no account yet.
 */
export const shareGroups = pgTable(
  'share_groups',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('share_groups_user_name_unique').on(t.userId, t.name),
    check('share_groups_name_length', sql`length(${t.name}) between 1 and 60`),
  ],
);

export const shareGroupMembers = pgTable(
  'share_group_members',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => shareGroups.id, { onDelete: 'cascade' }),
    email: email('email'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.email] }),
    index('share_group_members_email_idx').on(t.email),
    lowercase('share_group_members', 'email'),
  ],
);

/**
 * A canvas shared read-only with people (FR-20, OQ-107): at most one per canvas, with its
 * audience (groups and single addresses) in the two tables below.
 */
export const peopleShares = pgTable(
  'people_shares',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    canvasId: uuid('canvas_id')
      .notNull()
      .unique()
      .references(() => canvases.id, { onDelete: 'cascade' }),
    keys: text('keys', { enum: ['owner', 'viewer'] })
      .notNull()
      .default('owner'),
    blur: boolean('blur').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index('people_shares_user_idx').on(t.userId),
    check('people_shares_keys_valid', sql`${t.keys} IN ('owner', 'viewer')`),
  ],
);

export const peopleShareGroups = pgTable(
  'people_share_groups',
  {
    shareId: uuid('share_id')
      .notNull()
      .references(() => peopleShares.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => shareGroups.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.shareId, t.groupId] }),
    index('people_share_groups_group_idx').on(t.groupId),
  ],
);

export const peopleShareEmails = pgTable(
  'people_share_emails',
  {
    shareId: uuid('share_id')
      .notNull()
      .references(() => peopleShares.id, { onDelete: 'cascade' }),
    email: email('email'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.shareId, t.email] }),
    index('people_share_emails_email_idx').on(t.email),
    lowercase('people_share_emails', 'email'),
  ],
);

/**
 * A signed-in viewer of a share (FR-20.4): someone a people share names, or someone who joined a
 * link on viewers' own keys. Exactly one of the two share ids is set. `approved_hosts` are the
 * hosts the viewer saw when they chose to use their keys (FR-20.6); `left_at` hides the share
 * from them until the owner adds them again.
 */
export const shareViewers = pgTable(
  'share_viewers',
  {
    id: id(),
    peopleShareId: uuid('people_share_id').references(() => peopleShares.id, {
      onDelete: 'cascade',
    }),
    linkShareId: uuid('link_share_id').references(() => canvasShares.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    approvedHosts: text('approved_hosts').array(),
    openedAt: ts('opened_at'),
    leftAt: ts('left_at'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('share_viewers_people_user_unique').on(t.peopleShareId, t.userId),
    unique('share_viewers_link_user_unique').on(t.linkShareId, t.userId),
    index('share_viewers_user_idx').on(t.userId),
    check(
      'share_viewers_one_share',
      sql`(${t.peopleShareId} IS NULL) <> (${t.linkShareId} IS NULL)`,
    ),
  ],
);

/** The viewer's own secret for a slot of a share's panes (FR-20.5). Never the owner's. */
export const shareViewerKeys = pgTable(
  'share_viewer_keys',
  {
    viewerId: uuid('viewer_id')
      .notNull()
      .references(() => shareViewers.id, { onDelete: 'cascade' }),
    slot: text('slot').notNull(),
    secretId: uuid('secret_id')
      .notNull()
      .references(() => secrets.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.viewerId, t.slot] }),
    index('share_viewer_keys_secret_idx').on(t.secretId),
  ],
);

/**
 * Alerts from panes (FR-19, OQ-105). The pane's and canvas's names are copied when it is sent,
 * so an alert still reads right after a rename or a delete; the cleanup job deletes them after
 * ALERTS.retentionDays.
 */
export const alerts = pgTable(
  'alerts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    instanceId: uuid('instance_id').references(() => instances.id, { onDelete: 'set null' }),
    canvasId: uuid('canvas_id').references(() => canvases.id, { onDelete: 'set null' }),
    paneName: text('pane_name').notNull(),
    canvasName: text('canvas_name').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    /** Unused, always false: alerts aren't emailed (FR-19.3). Dropped in a later release. */
    emailed: boolean('emailed').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('alerts_user_created_idx').on(t.userId, t.createdAt),
    index('alerts_created_idx').on(t.createdAt),
    // LR-32: deleting a placed pane or a canvas looks these up.
    index('alerts_instance_idx').on(t.instanceId),
    index('alerts_canvas_idx').on(t.canvasId),
    check('alerts_title_length', sql`length(${t.title}) between 1 and 80`),
    check('alerts_body_length', sql`length(${t.body}) <= 300`),
  ],
);

// --- The public canvas (FR-21, OQ-145, SEC-35) --------------------------------------------------

/** What is frozen when a public pane is sent for review: what it says and the code it runs. */
export interface WallSnapshot {
  name: string;
  by: string;
  tagline: string;
  link: string;
  categories: string[];
  html: string;
  css: string;
  js: string;
}

/**
 * An account's one pane on the public canvas. The plain columns are what its owner is editing.
 * `pending` is the version sent and waiting for the operator; `live` is the one approved, which
 * is all anyone else ever sees (SEC-35). A newer `pending` leaves `live` up until it is approved.
 */
export const wallPanes = pgTable(
  'wall_panes',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The owner's pane it is made from; the entry keeps what was sent if that pane goes. */
    sourcePaneId: uuid('source_pane_id').references(() => panes.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    by: text('by').notNull(),
    tagline: text('tagline').notNull().default(''),
    link: text('link').notNull(),
    categories: jsonb('categories').$type<string[]>().notNull(),
    pending: jsonb('pending').$type<WallSnapshot>(),
    pendingAt: ts('pending_at'),
    live: jsonb('live').$type<WallSnapshot>(),
    liveAt: ts('live_at'),
    /** The operator's words when the last one sent was sent back, or when it was taken down. */
    note: text('note'),
    rejectedAt: ts('rejected_at'),
    /** Taken down by the operator: shown to nobody until a new version is approved. */
    removedAt: ts('removed_at'),
    /** The owner's plan at the last draw: the size the list shows the pane at. */
    sizePlan: text('size_plan', { enum: ['free', 'pro', 'max', 'ultra'] })
      .notNull()
      .default('free'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // FR-21.1: one for each account.
    unique('wall_panes_one_per_user').on(t.userId),
    index('wall_panes_source_pane_idx')
      .on(t.sourcePaneId)
      .where(sql`${t.sourcePaneId} IS NOT NULL`),
    // The operator's queue, oldest first.
    index('wall_panes_pending_idx')
      .on(t.pendingAt)
      .where(sql`${t.pending} IS NOT NULL`),
    check('wall_panes_name_length', sql`length(${t.name}) between 1 and 80`),
    check('wall_panes_by_length', sql`length(${t.by}) between 1 and 40`),
    check('wall_panes_tagline_length', sql`length(${t.tagline}) <= 140`),
    check('wall_panes_link', sql`${t.link} LIKE 'https://%' AND length(${t.link}) <= 2048`),
    check('wall_panes_note_length', sql`${t.note} IS NULL OR length(${t.note}) <= 500`),
    check('wall_panes_size_plan', sql`${t.sizePlan} in ('free', 'pro', 'max', 'ultra')`),
    check('wall_panes_pending_at', sql`(${t.pending} IS NULL) = (${t.pendingAt} IS NULL)`),
    check('wall_panes_live_at', sql`(${t.live} IS NULL) = (${t.liveAt} IS NULL)`),
  ],
);

/** A day's wall (FR-21.5): drawn once, on the day's first visit, and never changed after. */
export const wallDraws = pgTable('wall_draws', {
  day: date('day').primaryKey(),
  placements: jsonb('placements')
    .$type<{ id: string; plan: string; x: number; y: number; w: number; h: number }[]>()
    .notNull(),
  createdAt: createdAt(),
});

/** A visitor's report of a public pane; `reporterId` is null for a visitor who is not signed in. */
export const wallReports = pgTable(
  'wall_reports',
  {
    id: id(),
    wallPaneId: uuid('wall_pane_id')
      .notNull()
      .references(() => wallPanes.id, { onDelete: 'cascade' }),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('wall_reports_pane_idx').on(t.wallPaneId, t.createdAt),
    index('wall_reports_reporter_idx')
      .on(t.reporterId)
      .where(sql`${t.reporterId} IS NOT NULL`),
    check('wall_reports_reason_length', sql`length(${t.reason}) between 1 and 1000`),
  ],
);

/**
 * FR-21.10: how often a public pane was shown, opened and its link followed, a day at a time.
 * Counts only: no visitor, address or time of day is kept.
 */
export const wallStats = pgTable(
  'wall_stats',
  {
    wallPaneId: uuid('wall_pane_id')
      .notNull()
      .references(() => wallPanes.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    views: integer('views').notNull().default(0),
    opens: integer('opens').notNull().default(0),
    clicks: integer('clicks').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.wallPaneId, t.day] }),
    check('wall_stats_counts', sql`${t.views} >= 0 AND ${t.opens} >= 0 AND ${t.clicks} >= 0`),
  ],
);
