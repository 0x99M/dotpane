// Fixed protocol constants. Anything the owner may tune per environment lives in limits.ts instead.

export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const PROP_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

export const CANVAS = {
  minColumns: 6,
  maxColumns: 24,
  defaultColumns: 12,
  minCellHeight: 40,
  maxCellHeight: 120,
  defaultCellHeight: 64,
  maxNameLength: 60,
} as const;

/**
 * FR-23 (OQ-157): a pane's extended view. `restMs`: how long the pointer rests on a pane before
 * it opens; `graceMs`: how long after the pointer leaves before it closes; `stepPx`: what an
 * arrow key moves a pinned one by (with Shift it is one cell).
 */
export const EXTENDED = {
  opens: ['hover', 'button', 'off'],
  defaultOpens: 'hover',
  restMs: 400,
  graceMs: 250,
  stepPx: 16,
} as const;

export const PANE = {
  maxNameLength: 80,
  /** FR-04.10: panes in one export file, and the file's size (the api's request body limit). */
  maxPerFile: 100,
  maxFileBytes: 2_000_000,
} as const;

/** FR-04.10: what an export file says it is, so an import can refuse anything else. */
export const PANE_FILE = { format: 'dotpane.panes', version: 1 } as const;

/** Grid coordinates in requests (cells). Far beyond any real canvas, well inside Postgres int. */
export const GRID = { maxCoordinate: 10_000 } as const;

/**
 * FR-03.7–03.10: a Board, the endless canvas. Its cells have a fixed width (a Dashboard's columns
 * stretch to the screen), its zoom runs from minZoom to maxZoom, and below lightZoom every pane
 * rests as a light card with no frame (FR-03.9).
 */
export const BOARD = {
  kinds: ['dashboard', 'board'] as const,
  cellWidth: 96,
  minZoom: 0.1,
  maxZoom: 2,
  lightZoom: 0.45,
  /** Where a pane goes on a board when no position is given: the first free spot this wide. */
  placementColumns: 24,
  maxSections: 50,
  maxSectionNameLength: 40,
  sectionColors: ['lime', 'blue', 'violet', 'orange', 'gray'] as const,
} as const;

export const MANIFEST = {
  maxDescriptionLength: 500,
  maxProps: 30,
  maxSlots: 10,
  maxHostsPerSlot: 10,
  maxNetworkEntries: 20,
  maxWidth: 24,
  maxHeight: 40,
  maxLabelLength: 80,
  maxSelectOptions: 50,
} as const;

export const STORAGE = { maxKeyLength: 128 } as const;

/**
 * LR-57: `.` and `..` can't be storage keys: in a URL path the browser resolves them, so a key
 * `..` turned DELETE /instances/<id>/storage/.. into DELETE /instances/<id>, the placement itself.
 */
export const isStorageKey = (key: unknown): key is string =>
  typeof key === 'string' &&
  key.length >= 1 &&
  key.length <= STORAGE.maxKeyLength &&
  key !== '.' &&
  key !== '..';

/** TDD §6.4, OQ-18, OQ-19. */
export const FRAME = {
  protocol: 1,
  /** A zoom gesture's largest step (OQ-96); bigger wheel deltas are clamped by the SDK. */
  zoomDeltaMax: 1000,
  /** Zoom gestures the host takes from one frame a second (a trackpad sends about 60). */
  zoomPerSecond: 120,
  frameToHostMaxBytes: 300 * 1024,
  hostToFrameMaxBytes: 3 * 1024 * 1024,
  logMaxBytes: 16 * 1024,
  emitPayloadMaxBytes: 16 * 1024,
  eventNameMaxLength: 64,
  fetchInflight: 10,
  fetchPerMinute: 60,
  /** Storage calls one canvas frame may have in flight to the api (OQ-74). */
  storageInflight: 10,
  /** LR-88: storage calls that wait for one of those slots before any is refused. */
  storageQueued: 200,
  /**
   * LR-56: messages the host may refuse from one frame in a minute (invalid, too large, over a
   * limit) before it stops the frame, so a pane can't keep the page busy validating its messages.
   */
  refusalsPerMinute: 100,
  messagesPerSecond: 200,
  logsPerSecond: 50,
  /** Distinct event names one frame may subscribe to (OQ-68). */
  maxSubscriptions: 100,
  /** dash.openLink (FR-06.5, SEC-24): link length, and requests a frame may make a minute. */
  linkMaxLength: 2048,
  openLinkPerMinute: 10,
  /** A pane's picture for sharing (FR-16.2, OQ-100): time to answer, PNG size, scale, sides. */
  snapshotTimeoutMs: 5000,
  snapshotMaxBytes: 8 * 1024 * 1024,
  snapshotMaxScale: 3,
  snapshotMaxSide: 4096,
} as const;

/** TDD §8, OQ-36. */
export const PROXY = {
  maxUrlLength: 2048,
  maxHeaders: 30,
  maxTemplatedHeaderBytes: 8 * 1024,
  maxSubstitutedHeaderBytes: 64 * 1024,
  maxCacheSeconds: 3600,
  minScrubLength: 8,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'],
} as const;

/** TDD §9. */
export const EGRESS = {
  maxRequestBytes: 512 * 1024,
  maxClockSkewMs: 30_000,
  nonceTtlMs: 60_000,
  nonceCacheSize: 50_000,
  maxTimeoutMs: 60_000,
  headers: {
    timestamp: 'x-dotpane-ts',
    nonce: 'x-dotpane-nonce',
    signature: 'x-dotpane-sig',
    requestId: 'x-request-id',
  },
} as const;

/** TDD §5.1, §12. */
export const AUTH = {
  sessionCookie: '__Host-dp_session',
  sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
  sessionSlideAfterMs: 24 * 60 * 60 * 1000,
  magicLinkTtlMs: 15 * 60 * 1000,
  clientHeader: 'x-dotpane-client',
  clientHeaderValue: 'web',
} as const;

/**
 * The MCP server (FR-14, SEC-21…23). Tokens are `dp_mcp_` + 32 random bytes in base64url; only
 * their SHA-256 is stored. The route takes a bearer token, never the session cookie.
 */
export const MCP = {
  path: '/v1/mcp',
  tokenPrefix: 'dp_mcp_',
  tokenPattern: /^dp_mcp_[A-Za-z0-9_-]{43}$/u,
  /** Characters of the token kept to tell tokens apart: the prefix and 5 more. */
  shownPrefixLength: 12,
  expiryDays: [30, 90] as const,
  maxNameLength: 80,
  /** Failed bearer checks per client IP per minute before 429 (SEC-19). */
  failedAuthPerMinute: 30,
  activityLimit: 50,
  /** Newest first; the first is offered when a client asks for an unknown version. */
  protocolVersions: ['2025-11-25', '2025-06-18', '2025-03-26'] as const,
} as const;

/**
 * Sign-in for agents with OAuth 2.1 (FR-14.6, SEC-25): Dotpane is its own authorization server for
 * its MCP server. Public clients only (PKCE S256, no client secret); every token is random and
 * stored as its SHA-256.
 */
export const OAUTH = {
  scopes: ['mcp:read', 'mcp:build'] as const,
  accessTokenPrefix: 'dp_oat_',
  refreshTokenPrefix: 'dp_ort_',
  codePrefix: 'dp_oac_',
  clientIdPrefix: 'dpc_',
  accessTokenPattern: /^dp_oat_[A-Za-z0-9_-]{43}$/u,
  accessTtlSeconds: 3600,
  codeTtlSeconds: 120,
  /** A connection ends this long after the user allowed it, however often it refreshes. */
  grantDays: 30,
  maxRedirectUris: 5,
  maxClientNameLength: 100,
  maxUrlLength: 2000,
  registrationsPerHourPerIp: 20,
  tokenRequestsPerMinutePerIp: 120,
} as const;

/**
 * Payments through Paddle (OQ-83). Two plans, Pro and Max (FR-12.6, OQ-87), each billed monthly
 * or yearly. Max is Pro plus the code of Gallery panes (FR-13.5).
 */
export const BILLING = {
  /** Paddle's subscription statuses (developer.paddle.com, subscription entity). */
  statuses: ['active', 'trialing', 'past_due', 'paused', 'canceled'] as const,
  /** Statuses that count as being on the plan; past_due keeps it while Paddle retries the payment. */
  liveStatuses: ['active', 'trialing', 'past_due'] as const,
  /** Statuses in which the plan can be switched; Paddle refuses item changes while past_due. */
  changeableStatuses: ['active', 'trialing'] as const,
  plans: ['pro', 'max', 'ultra'] as const,
  periods: ['month', 'year'] as const,
  /** What each plan costs, in words, as the Account page and the site say it (USD, before tax). */
  prices: {
    pro: { month: '$9', year: '$90' },
    max: { month: '$19', year: '$190' },
    ultra: { month: '$39', year: '$390' },
  },
  /** The site page that loads Paddle.js and opens the checkout for `?txn=` (SITE-P17). */
  checkoutPath: '/checkout',
  /** Where Paddle sends webhooks, on the api (through web's /api rewrite). */
  webhookPath: '/v1/billing/paddle/webhook',
  /** Accepted age of a webhook signature's timestamp, in seconds. */
  webhookToleranceSeconds: 300,
  /** Checkout, portal and plan-change requests a user may make per hour. */
  sessionsPerHour: 20,
} as const;

/**
 * Invite friends (FR-16.7, FR-16.8, OQ-100). A user's link is `{APP_ORIGIN}/i/<code>`; opening it
 * sets the `dp_ref` cookie, and an account created while it is set is recorded as invited. While
 * sign-up is invite-only the cookie lets nobody in.
 */
export const REFERRALS = {
  codeAlphabet: 'abcdefghijklmnopqrstuvwxyz0123456789',
  codeLength: 8,
  codePattern: /^[a-z0-9]{8}$/,
  linkPath: '/i/',
  cookie: 'dp_ref',
  cookieMaxAgeSeconds: 30 * 24 * 60 * 60,
  /** Qualified invitees per free month. */
  perFreeMonth: 3,
  /** Days in a row on a live paid subscription that make an invitee count. */
  qualifyDays: 30,
  /** Free months an inviter can earn in any 365 days. */
  maxMonthsPerYear: 12,
  /** How long the Pro grant for an inviter without a subscription lasts. */
  grantDays: 30,
  /** People listed on the Invite page, newest first. */
  peopleShown: 50,
} as const;

/** Alerts from panes (FR-19, OQ-105). */
export const ALERTS = {
  titleMaxLength: 80,
  bodyMaxLength: 300,
  keyMaxLength: 64,
  /** One placement may send this many an hour (the api's limit). */
  perHourPerInstance: 10,
  /**
   * LR-52: and one account this many an hour, all placements together, so removing and placing
   * a pane again doesn't start a new allowance.
   */
  perHourPerUser: 100,
  /** A repeat with the same key within this long is not sent again. */
  repeatSeconds: 30 * 60,
  /** What one frame may send a minute (the host's own check, before the api's). */
  perMinutePerFrame: 5,
  /** Account shows this many of the latest. */
  listLimit: 50,
  /** Kept this long, then deleted by the cleanup job. */
  retentionDays: 90,
} as const;

/** Sharing canvases with people (FR-20, OQ-107): Max and Ultra owners, viewers on any plan. */
export const SHARING = {
  /** Groups an owner can save. */
  groups: { max: 5, ultra: 20 },
  /** People in one group, and people one canvas can be shared with (groups and addresses). */
  people: { max: 25, ultra: 100 },
  groupNameMaxLength: 60,
  /** Invitation emails one owner's changes send a day; past it, people find the share on sign-in. */
  emailsPerDay: 200,
  /** LR-41: invitation emails a day from everyone together. */
  emailsPerDayInTotal: 2000,
  /** With the owner's keys, viewers' panes refresh at most this often (answers are cached as long). */
  ownerKeysMinRefreshSeconds: 60,
} as const;

/** LR-52: changes to secrets an account may make in an hour (each writes an audit row). */
export const SECRET_WRITES_PER_HOUR = 120;

/**
 * LR-55: the version of the header rules usercontent sends with the runtime files. It is part of
 * the runtime's id, so a change of rules (SEC-32's `pic`) gives new immutable addresses, and no
 * browser keeps an answer the old rules made. 1: before SEC-32 (the id was the files alone).
 * 3: `pic=net` frames also run no inline script and nothing from the CDN (LR-13).
 */
export const RUNTIME_HEADER_RULES = 3;

/**
 * OQ-147: the wall window, the one page of the app that the public site may show inside its own
 * (under the landing page's headline). It tells the page around it one thing, in one message:
 * whether there is a wall worth showing yet, and how tall it is.
 */
export const WALL_WINDOW = {
  path: '/wall/window',
  /** The `type` of the message `{ type, show, height }` the window posts to the site. */
  message: 'dotpane:wall-window',
  /** With fewer public panes than this the window stays empty and the site keeps its demo. */
  minPanes: 20,
  /** The heights the site accepts from the window, in CSS px. */
  minHeight: 160,
  maxHeight: 1600,
} as const;

/**
 * LR-13: the Chart template's library, served by usercontent at an address that never changes
 * (it is written into panes' code), since a frame for someone else's pane can't use the CDN.
 */
export const CHART_JS_PATH = '/vendor/chart.js@4.6.1/chart.umd.min.js';
