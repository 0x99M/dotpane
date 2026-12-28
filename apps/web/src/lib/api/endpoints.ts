// Every api route the web client calls, with the shared zod schema its response must match
// (TDD §5.2). The client validates every response against these schemas, and TC-RT-003 runs
// each one against the real api, so the two can't drift apart unnoticed. Kept free of DOM and
// React so the api's contract test can import it.
import {
  AcceptInstanceUpdateRequestSchema,
  PutWallPaneRequestSchema,
  WallCardSchema,
  WallCodeSchema,
  WallGallerySchema,
  WallHitRequestSchema,
  WallListSchema,
  WallMineSchema,
  WallReportRequestSchema,
  WallTodaySchema,
  DeskApproveListingRequestSchema,
  DeskDecisionSchema,
  DeskLogSchema,
  DeskMarketQueueSchema,
  DeskMarketVersionSchema,
  DeskNoteRequestSchema,
  DeskReportsSchema,
  DeskStateSchema,
  DeskUnlockRequestSchema,
  DeskWallPaneSchema,
  DeskWallQueueSchema,
  PutWriteHostsRequestSchema,
  WriteHostsSchema,
  BillingRedirectSchema,
  AuthProvidersResponseSchema,
  BillingResponseSchema,
  BindingsResponseSchema,
  CanvasDetailSchema,
  CanvasShareStateSchema,
  CanvasViewSchema,
  PutCanvasViewRequestSchema,
  CreateShareRequestSchema,
  AlertsResponseSchema,
  CreateAlertRequestSchema,
  CreateAlertResponseSchema,
  UpdateAlertSettingsRequestSchema,
  SharedCanvasSchema,
  ShareProxyRequestSchema,
  CreateShareGroupRequestSchema,
  JoinLinkResponseSchema,
  LinkKeysSchema,
  PeopleShareStateSchema,
  PutLinkKeysRequestSchema,
  PutPeopleShareRequestSchema,
  PutViewerKeysRequestSchema,
  ShareGroupSchema,
  ShareGroupsResponseSchema,
  ShareKeysSchema,
  SharedNeedsResponseSchema,
  SharedWithMeResponseSchema,
  UpdateShareGroupRequestSchema,
  ViewerCanvasSchema,
  UpdateShareRequestSchema,
  CanvasSummarySchema,
  ChangePlanRequestSchema,
  CreateCanvasRequestSchema,
  CreateInstanceRequestSchema,
  AccessTokenSummarySchema,
  AuthorizeDecisionRequestSchema,
  AuthorizeDecisionResponseSchema,
  AuthorizeRequestResponseSchema,
  CreateAccessTokenRequestSchema,
  CreateAccessTokenResponseSchema,
  CreatePaneRequestSchema,
  ExportPanesRequestSchema,
  ImportPanesResponseSchema,
  CreateSecretRequestSchema,
  DeleteMeRequestSchema,
  GalleryEntrySchema,
  InstanceFrameRuntimeSchema,
  InstanceSummarySchema,
  InstanceUpdateSchema,
  InvitesResponseSchema,
  MagicLinkPeekResponseSchema,
  MagicLinkRequestSchema,
  MagicLinkCodeSchema,
  MagicLinkTokenSchema,
  MagicLinkVerifySchema,
  MeResponseSchema,
  OpenPortalRequestSchema,
  PaneDetailSchema,
  PaneFrameDetailSchema,
  PaneSummarySchema,
  McpActivitySchema,
  OAuthGrantSummarySchema,
  PaneVersionSchema,
  PanesFileSchema,
  ProxyRequestSchema,
  ProxyResponseSchema,
  PutBindingsRequestSchema,
  PutDraftRequestSchema,
  PutLayoutRequestSchema,
  PutLayoutResponseSchema,
  PutStorageRequestSchema,
  SaveDraftResponseSchema,
  SaveVersionResponseSchema,
  SecretSummarySchema,
  ShareGroupCanvasesResponseSchema,
  AlertsSeenResponseSchema,
  InviteProgressResponseSchema,
  UsageByPaneResponseSchema,
  UsageOnceResponseSchema,
  ListingPicturesResponseSchema,
  ListingPictureSavedSchema,
  PutListingPictureRequestSchema,
  SellerListingPicturesSchema,
  PanePlacesResponseSchema,
  SecretUsagesResponseSchema,
  KeyServicesResponseSchema,
  StartCheckoutRequestSchema,
  StorageKeysResponseSchema,
  StorageValueResponseSchema,
  UpdateCanvasRequestSchema,
  UpdateInstanceRequestSchema,
  UpdatePaneRequestSchema,
  UpdateSecretRequestSchema,
  UsageResponseSchema,
  UseGalleryPaneRequestSchema,
  UseGalleryPaneResponseSchema,
  AddCopiesResponseSchema,
  AddFreeRequestSchema,
  CreateKeysRequestSchema,
  CreateKeysResponseSchema,
  CreateListingRequestSchema,
  CopyUpdateOfferSchema,
  ListingUpdateResponseSchema,
  PublicListingSchema,
  PublicListingSummarySchema,
  PublishListingRequestSchema,
  PublishListingResponseSchema,
  RedeemCheckRequestSchema,
  RedeemCheckResponseSchema,
  RedeemRequestSchema,
  ReportListingRequestSchema,
  SaveSellerProfileRequestSchema,
  SellerKeySchema,
  SellerListingSchema,
  SellerPageSchema,
  SellerProfileSchema,
  SellerStatsSchema,
  StudioSourcesResponseSchema,
  StudioProfileResponseSchema,
  UpdateCopyRequestSchema,
  UpdateListingRequestSchema,
} from '@dotpane/shared';
import * as z from 'zod';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface Endpoint<
  M extends Method = Method,
  P extends string = string,
  Req extends z.ZodType | undefined = z.ZodType | undefined,
  Res extends z.ZodType | null = z.ZodType | null,
> {
  method: M;
  /** Path on the api, with `:name` parameters. The browser prefixes `/api`. */
  path: P;
  /** The body schema (for typing; the api validates). */
  request: Req;
  /** The 2xx body schema, or null for 204 No Content. */
  response: Res;
  /** A query every call to this endpoint sends, e.g. `frame=1` (SEC-32). */
  query?: Readonly<Record<string, string>>;
}

function endpoint<
  const M extends Method,
  const P extends string,
  Req extends z.ZodType | undefined = undefined,
  Res extends z.ZodType | null = null,
>(
  method: M,
  path: P,
  response: Res,
  request?: Req,
  query?: Readonly<Record<string, string>>,
): Endpoint<M, P, Req, Res> {
  return { method, path, request: request as Req, response, ...(query ? { query } : {}) };
}

/**
 * SEC-32: asks the api to say what the frame may load pictures from. Without it the api answers
 * the shape from before that rule, for the web app of an earlier release (OQ-106).
 */
const FRAME = { frame: '1' } as const;

/** `POST /auth/magic-link` answers 202 with an empty object, whatever the address. */
const Accepted = z.strictObject({});

export const endpoints = {
  // auth & account (the GitHub routes are browser navigations, not fetches)
  requestMagicLink: endpoint('POST', '/v1/auth/magic-link', Accepted, MagicLinkRequestSchema),
  /** LR-74: the confirm page names the account, then signs in on a click. */
  peekMagicLink: endpoint(
    'POST',
    '/v1/auth/magic-link/peek',
    MagicLinkPeekResponseSchema,
    MagicLinkTokenSchema,
  ),
  verifyMagicLink: endpoint('POST', '/v1/auth/magic-link/verify', Accepted, MagicLinkVerifySchema),
  // OQ-115: the code from the email, typed on the sign-in page.
  verifyMagicCode: endpoint('POST', '/v1/auth/magic-link/code', Accepted, MagicLinkCodeSchema),
  authProviders: endpoint('GET', '/v1/auth/providers', AuthProvidersResponseSchema),
  logout: endpoint('POST', '/v1/auth/logout', null),
  me: endpoint('GET', '/v1/me', MeResponseSchema),
  deleteMe: endpoint('DELETE', '/v1/me', null, DeleteMeRequestSchema),

  // canvases & layout
  listCanvases: endpoint('GET', '/v1/canvases', z.array(CanvasSummarySchema)),
  createCanvas: endpoint('POST', '/v1/canvases', CanvasSummarySchema, CreateCanvasRequestSchema),
  getCanvas: endpoint('GET', '/v1/canvases/:id', CanvasDetailSchema),
  // extended views (FR-23): how they open on a canvas, and the panes they are switched off for
  canvasView: endpoint('GET', '/v1/canvases/:id/view', CanvasViewSchema),
  putCanvasView: endpoint(
    'PUT',
    '/v1/canvases/:id/view',
    CanvasViewSchema,
    PutCanvasViewRequestSchema,
  ),
  updateCanvas: endpoint(
    'PATCH',
    '/v1/canvases/:id',
    CanvasSummarySchema,
    UpdateCanvasRequestSchema,
  ),
  deleteCanvas: endpoint('DELETE', '/v1/canvases/:id', null),
  putLayout: endpoint(
    'PUT',
    '/v1/canvases/:id/layout',
    PutLayoutResponseSchema,
    PutLayoutRequestSchema,
  ),
  createInstance: endpoint(
    'POST',
    '/v1/canvases/:id/instances',
    InstanceSummarySchema,
    CreateInstanceRequestSchema,
  ),

  // instances & storage
  updateInstance: endpoint(
    'PATCH',
    '/v1/instances/:id',
    InstanceSummarySchema,
    UpdateInstanceRequestSchema,
  ),
  deleteInstance: endpoint('DELETE', '/v1/instances/:id', null),
  putBindings: endpoint(
    'PUT',
    '/v1/instances/:id/bindings',
    BindingsResponseSchema,
    PutBindingsRequestSchema,
  ),
  instanceRuntime: endpoint(
    'GET',
    '/v1/instances/:id/runtime',
    InstanceFrameRuntimeSchema,
    undefined,
    FRAME,
  ),
  // LR-59: a placement with keys stays on its version until the user accepts the newer one.
  instanceUpdate: endpoint('GET', '/v1/instances/:id/update', InstanceUpdateSchema),
  acceptInstanceUpdate: endpoint(
    'POST',
    '/v1/instances/:id/update',
    InstanceSummarySchema,
    AcceptInstanceUpdateRequestSchema,
  ),
  storageKeys: endpoint('GET', '/v1/instances/:id/storage', StorageKeysResponseSchema),
  storageGet: endpoint('GET', '/v1/instances/:id/storage/:key', StorageValueResponseSchema),
  storagePut: endpoint('PUT', '/v1/instances/:id/storage/:key', null, PutStorageRequestSchema),
  storageDelete: endpoint('DELETE', '/v1/instances/:id/storage/:key', null),

  // panes
  listPanes: endpoint('GET', '/v1/panes', z.array(PaneSummarySchema)),
  // OQ-116: for My panes.
  panePlaces: endpoint('GET', '/v1/panes/places', PanePlacesResponseSchema),
  createPane: endpoint('POST', '/v1/panes', PaneDetailSchema, CreatePaneRequestSchema),
  getPane: endpoint('GET', '/v1/panes/:id', PaneFrameDetailSchema, undefined, FRAME),
  renamePane: endpoint('PATCH', '/v1/panes/:id', PaneDetailSchema, UpdatePaneRequestSchema),
  saveDraft: endpoint('PUT', '/v1/panes/:id/draft', SaveDraftResponseSchema, PutDraftRequestSchema),
  saveVersion: endpoint('POST', '/v1/panes/:id/versions', SaveVersionResponseSchema),
  // LR-64: where a pane someone else wrote may change things.
  writeHosts: endpoint('GET', '/v1/panes/:id/write-hosts', WriteHostsSchema),
  putWriteHosts: endpoint(
    'PUT',
    '/v1/panes/:id/write-hosts',
    WriteHostsSchema,
    PutWriteHostsRequestSchema,
  ),
  // LR-51: keep a Marketplace copy Dotpane removed, so it runs again.
  keepPane: endpoint('POST', '/v1/panes/:id/keep', null),
  getVersion: endpoint('GET', '/v1/panes/:id/versions/:number', PaneVersionSchema),
  putPreviewBindings: endpoint(
    'PUT',
    '/v1/panes/:id/preview-bindings',
    BindingsResponseSchema,
    PutBindingsRequestSchema,
  ),
  deletePane: endpoint('DELETE', '/v1/panes/:id', null),
  // MCP access tokens (FR-14); the MCP route itself is for agents, not this client
  listAccessTokens: endpoint('GET', '/v1/tokens', z.array(AccessTokenSummarySchema)),
  createAccessToken: endpoint(
    'POST',
    '/v1/tokens',
    CreateAccessTokenResponseSchema,
    CreateAccessTokenRequestSchema,
  ),
  revokeAccessToken: endpoint('DELETE', '/v1/tokens/:id', null),
  mcpActivity: endpoint('GET', '/v1/tokens/activity', McpActivitySchema),
  // OAuth for agents (FR-14.6): the consent page and Account's connected apps
  oauthAuthorizeRequest: endpoint(
    'GET',
    '/v1/oauth/authorize/request',
    AuthorizeRequestResponseSchema,
  ),
  oauthAuthorize: endpoint(
    'POST',
    '/v1/oauth/authorize',
    AuthorizeDecisionResponseSchema,
    AuthorizeDecisionRequestSchema,
  ),
  listOAuthGrants: endpoint('GET', '/v1/oauth/grants', z.array(OAuthGrantSummarySchema)),
  disconnectOAuthGrant: endpoint('DELETE', '/v1/oauth/grants/:id', null),
  // FR-04.10 (Max)
  exportPanes: endpoint('POST', '/v1/panes/export', PanesFileSchema, ExportPanesRequestSchema),
  importPanes: endpoint('POST', '/v1/panes/import', ImportPanesResponseSchema, PanesFileSchema),

  // Gallery (FR-13)
  listGallery: endpoint('GET', '/v1/gallery', z.array(GalleryEntrySchema)),
  getGalleryEntry: endpoint('GET', '/v1/gallery/:slug', GalleryEntrySchema),
  useGalleryPane: endpoint(
    'POST',
    '/v1/gallery/:slug/use',
    UseGalleryPaneResponseSchema,
    UseGalleryPaneRequestSchema,
  ),

  // Marketplace (FR-15): public reads (no code ever), buying, and a buyer's copy's updates
  listMarket: endpoint('GET', '/v1/market/listings', z.array(PublicListingSummarySchema)),
  getMarketListing: endpoint('GET', '/v1/market/listings/:id', PublicListingSchema),
  getSeller: endpoint('GET', '/v1/market/sellers/:handle', SellerPageSchema),
  addFreeListing: endpoint(
    'POST',
    '/v1/market/listings/:id/add',
    AddCopiesResponseSchema,
    AddFreeRequestSchema,
  ),
  checkKey: endpoint(
    'POST',
    '/v1/market/redeem/check',
    RedeemCheckResponseSchema,
    RedeemCheckRequestSchema,
  ),
  redeemKey: endpoint('POST', '/v1/market/redeem', AddCopiesResponseSchema, RedeemRequestSchema),
  reportListing: endpoint(
    'POST',
    '/v1/market/listings/:id/report',
    null,
    ReportListingRequestSchema,
  ),
  // The public canvas (FR-21): what anyone sees, and the signed-in user's own pane on it
  // the operator desk (FR-24, SEC-36): 404 for anyone who is not an operator with the desk open
  deskState: endpoint('GET', '/v1/desk', DeskStateSchema),
  deskUnlock: endpoint('POST', '/v1/desk/unlock', DeskStateSchema, DeskUnlockRequestSchema),
  deskLock: endpoint('POST', '/v1/desk/lock', DeskStateSchema),
  deskWallQueue: endpoint('GET', '/v1/desk/wall', DeskWallQueueSchema),
  deskWallRedraw: endpoint('POST', '/v1/desk/wall/redraw', DeskDecisionSchema),
  deskWallPane: endpoint('GET', '/v1/desk/wall/:id', DeskWallPaneSchema),
  deskWallApprove: endpoint('POST', '/v1/desk/wall/:id/approve', DeskDecisionSchema),
  deskWallReject: endpoint(
    'POST',
    '/v1/desk/wall/:id/reject',
    DeskDecisionSchema,
    DeskNoteRequestSchema,
  ),
  deskWallRemove: endpoint(
    'POST',
    '/v1/desk/wall/:id/remove',
    DeskDecisionSchema,
    DeskNoteRequestSchema,
  ),
  deskMarketQueue: endpoint('GET', '/v1/desk/market', DeskMarketQueueSchema),
  deskMarketVersion: endpoint(
    'GET',
    '/v1/desk/market/:id/versions/:number',
    DeskMarketVersionSchema,
  ),
  deskMarketApprove: endpoint(
    'POST',
    '/v1/desk/market/:id/approve',
    DeskDecisionSchema,
    DeskApproveListingRequestSchema,
  ),
  deskMarketRemove: endpoint('POST', '/v1/desk/market/:id/remove', DeskDecisionSchema),
  deskMarketBlock: endpoint('POST', '/v1/desk/market/:id/block', DeskDecisionSchema),
  deskReports: endpoint('GET', '/v1/desk/reports', DeskReportsSchema),
  deskLog: endpoint('GET', '/v1/desk/log', DeskLogSchema),
  wallToday: endpoint('GET', '/v1/wall', WallTodaySchema),
  wallList: endpoint('GET', '/v1/wall/panes', WallListSchema),
  wallPane: endpoint('GET', '/v1/wall/panes/:id', WallCardSchema),
  wallCode: endpoint('GET', '/v1/wall/panes/:id/code', WallCodeSchema),
  wallGallery: endpoint('GET', '/v1/wall/gallery', WallGallerySchema),
  wallGalleryCode: endpoint('GET', '/v1/wall/gallery/:slug/code', WallCodeSchema),
  reportWallPane: endpoint('POST', '/v1/wall/panes/:id/report', null, WallReportRequestSchema),
  wallHit: endpoint('POST', '/v1/wall/panes/:id/hit', null, WallHitRequestSchema),
  wallMine: endpoint('GET', '/v1/wall/mine', WallMineSchema),
  saveWallMine: endpoint('PUT', '/v1/wall/mine', WallMineSchema, PutWallPaneRequestSchema),
  sendWallMine: endpoint('POST', '/v1/wall/mine/send', WallMineSchema),
  withdrawWallMine: endpoint('POST', '/v1/wall/mine/withdraw', WallMineSchema),
  deleteWallMine: endpoint('DELETE', '/v1/wall/mine', null),
  /** LR-50: what a seller's newer version adds, shown before the update. */
  copyUpdateOffer: endpoint('GET', '/v1/market/copies/:id/update', CopyUpdateOfferSchema),
  updateCopy: endpoint(
    'POST',
    '/v1/market/copies/:id/update',
    ListingUpdateResponseSchema,
    UpdateCopyRequestSchema,
  ),
  // Seller studio (Ultra)
  studioProfile: endpoint('GET', '/v1/studio/profile', StudioProfileResponseSchema),
  saveStudioProfile: endpoint(
    'PUT',
    '/v1/studio/profile',
    SellerProfileSchema,
    SaveSellerProfileRequestSchema,
  ),
  studioListings: endpoint('GET', '/v1/studio/listings', z.array(SellerListingSchema)),
  createListing: endpoint(
    'POST',
    '/v1/studio/listings',
    SellerListingSchema,
    CreateListingRequestSchema,
  ),
  updateListing: endpoint(
    'PATCH',
    '/v1/studio/listings/:id',
    SellerListingSchema,
    UpdateListingRequestSchema,
  ),
  removeListing: endpoint('DELETE', '/v1/studio/listings/:id', null),
  publishListing: endpoint(
    'POST',
    '/v1/studio/listings/:id/publish',
    PublishListingResponseSchema,
    PublishListingRequestSchema,
  ),
  // FR-15.10: a listing's pictures. The pictures themselves are loaded by <img>.
  marketPictures: endpoint('GET', '/v1/market/pictures', ListingPicturesResponseSchema),
  studioListingPictures: endpoint(
    'GET',
    '/v1/studio/listings/:id/pictures',
    SellerListingPicturesSchema,
  ),
  putListingPicture: endpoint(
    'PUT',
    '/v1/studio/listings/:id/pictures/:kind',
    ListingPictureSavedSchema,
    PutListingPictureRequestSchema,
  ),
  studioKeys: endpoint('GET', '/v1/studio/keys', z.array(SellerKeySchema)),
  createKeys: endpoint(
    'POST',
    '/v1/studio/keys',
    CreateKeysResponseSchema,
    CreateKeysRequestSchema,
  ),
  revokeKey: endpoint('POST', '/v1/studio/keys/:id/revoke', null),
  studioStats: endpoint('GET', '/v1/studio/stats', SellerStatsSchema),
  // OQ-116: each listing against the pane it is published from.
  studioSources: endpoint('GET', '/v1/studio/sources', StudioSourcesResponseSchema),

  // secrets (values go in, never come out: SEC-03)
  listSecrets: endpoint('GET', '/v1/secrets', z.array(SecretSummarySchema)),
  // OQ-116: for the Keys page.
  secretUsages: endpoint('GET', '/v1/secrets/usages', SecretUsagesResponseSchema),
  keyServices: endpoint('GET', '/v1/secrets/services', KeyServicesResponseSchema),
  createSecret: endpoint('POST', '/v1/secrets', SecretSummarySchema, CreateSecretRequestSchema),
  updateSecret: endpoint(
    'PATCH',
    '/v1/secrets/:id',
    SecretSummarySchema,
    UpdateSecretRequestSchema,
  ),
  deleteSecret: endpoint('DELETE', '/v1/secrets/:id', null),

  // proxy (FrameHost's dash.fetch, T-14/T-15)
  proxy: endpoint('POST', '/v1/proxy', ProxyResponseSchema, ProxyRequestSchema),

  // read-only links (FR-17): the owner's, then anyone's with the token
  getCanvasShare: endpoint('GET', '/v1/canvases/:id/share', CanvasShareStateSchema),
  createCanvasShare: endpoint(
    'POST',
    '/v1/canvases/:id/share',
    CanvasShareStateSchema,
    CreateShareRequestSchema,
  ),
  updateCanvasShare: endpoint(
    'PATCH',
    '/v1/canvases/:id/share',
    CanvasShareStateSchema,
    UpdateShareRequestSchema,
  ),
  deleteCanvasShare: endpoint('DELETE', '/v1/canvases/:id/share', null),
  sharedCanvas: endpoint('GET', '/v1/shares/:token', SharedCanvasSchema),
  sharedView: endpoint('GET', '/v1/shares/:token/view', CanvasViewSchema),
  sharedRuntime: endpoint(
    'GET',
    '/v1/shares/:token/instances/:id/runtime',
    InstanceFrameRuntimeSchema,
    undefined,
    FRAME,
  ),
  shareProxy: endpoint(
    'POST',
    '/v1/shares/:token/proxy',
    ProxyResponseSchema,
    ShareProxyRequestSchema,
  ),
  /** FR-20.3: whose keys a link's panes use (the owner's view, then anyone's with the token). */
  getLinkKeys: endpoint('GET', '/v1/canvases/:id/share/keys', LinkKeysSchema),
  putLinkKeys: endpoint(
    'PUT',
    '/v1/canvases/:id/share/keys',
    LinkKeysSchema,
    PutLinkKeysRequestSchema,
  ),
  sharedLinkKeys: endpoint(
    'GET',
    '/v1/shares/:token/keys',
    z.strictObject({ keys: ShareKeysSchema }),
  ),
  joinLink: endpoint('POST', '/v1/shares/:token/join', JoinLinkResponseSchema),

  // sharing with people (FR-20): the owner's groups and a canvas's people
  groups: endpoint('GET', '/v1/groups', ShareGroupsResponseSchema),
  // OQ-116: which canvases each group sees.
  groupCanvases: endpoint('GET', '/v1/groups/canvases', ShareGroupCanvasesResponseSchema),
  createGroup: endpoint('POST', '/v1/groups', ShareGroupSchema, CreateShareGroupRequestSchema),
  updateGroup: endpoint('PATCH', '/v1/groups/:id', ShareGroupSchema, UpdateShareGroupRequestSchema),
  deleteGroup: endpoint('DELETE', '/v1/groups/:id', null),
  getPeopleShare: endpoint('GET', '/v1/canvases/:id/people', PeopleShareStateSchema),
  putPeopleShare: endpoint(
    'PUT',
    '/v1/canvases/:id/people',
    PeopleShareStateSchema,
    PutPeopleShareRequestSchema,
  ),
  deletePeopleShare: endpoint('DELETE', '/v1/canvases/:id/people', null),
  // ...and the viewer's side: canvases shared with them
  sharedWithMe: endpoint('GET', '/v1/shared', SharedWithMeResponseSchema),
  // OQ-116: which of them wait for the viewer's keys.
  sharedNeeds: endpoint('GET', '/v1/shared/needs', SharedNeedsResponseSchema),
  viewerCanvas: endpoint('GET', '/v1/shared/:id', ViewerCanvasSchema),
  viewerView: endpoint('GET', '/v1/shared/:id/view', CanvasViewSchema),
  viewerRuntime: endpoint(
    'GET',
    '/v1/shared/:id/instances/:instanceId/runtime',
    InstanceFrameRuntimeSchema,
    undefined,
    FRAME,
  ),
  viewerProxy: endpoint(
    'POST',
    '/v1/shared/:id/proxy',
    ProxyResponseSchema,
    ShareProxyRequestSchema,
  ),
  putViewerKeys: endpoint(
    'PUT',
    '/v1/shared/:id/keys',
    ViewerCanvasSchema,
    PutViewerKeysRequestSchema,
  ),
  leaveShared: endpoint('POST', '/v1/shared/:id/leave', null),

  // alerts from panes (FR-19)
  createAlert: endpoint('POST', '/v1/alerts', CreateAlertResponseSchema, CreateAlertRequestSchema),
  alerts: endpoint('GET', '/v1/alerts', AlertsResponseSchema),
  // OQ-116: which alerts are new, and marking them seen.
  alertsSeen: endpoint('GET', '/v1/alerts/seen', AlertsSeenResponseSchema),
  markAlertsSeen: endpoint('POST', '/v1/alerts/seen', AlertsSeenResponseSchema),
  /** Changes nothing (FR-19.3); kept so the contract test covers what an old tab still sends. */
  alertSettings: endpoint(
    'PATCH',
    '/v1/alerts/settings',
    AlertsResponseSchema,
    UpdateAlertSettingsRequestSchema,
  ),

  // usage (FR-10.1)
  usage: endpoint('GET', '/v1/usage', UsageResponseSchema),
  // OQ-116: which panes made the month's calls.
  usageByPane: endpoint('GET', '/v1/usage/panes', UsageByPaneResponseSchema),
  usageOnce: endpoint('GET', '/v1/usage/once', UsageOnceResponseSchema),

  // invite friends (FR-16.7, FR-16.8)
  invites: endpoint('GET', '/v1/invites', InvitesResponseSchema),
  // OQ-116: how far each invited person is toward counting.
  inviteProgress: endpoint('GET', '/v1/invites/progress', InviteProgressResponseSchema),

  // billing (FR-12, OQ-83); the two POSTs answer with a URL the browser then navigates to
  billing: endpoint('GET', '/v1/billing', BillingResponseSchema),
  startCheckout: endpoint(
    'POST',
    '/v1/billing/checkout',
    BillingRedirectSchema,
    StartCheckoutRequestSchema,
  ),
  changePlan: endpoint('POST', '/v1/billing/plan', BillingResponseSchema, ChangePlanRequestSchema),
  openBillingPortal: endpoint(
    'POST',
    '/v1/billing/portal',
    BillingRedirectSchema,
    OpenPortalRequestSchema,
  ),
} as const;

export type Endpoints = typeof endpoints;
export type EndpointName = keyof Endpoints;

/**
 * api routes the web client deliberately doesn't call with fetch: browser navigations (links
 * emailed before LR-74, the GitHub OAuth round trip) and the health probes. TC-RT-003 checks
 * that every other api route is in `endpoints`.
 */
export const NOT_CALLED_BY_CLIENT: readonly string[] = [
  'GET /v1/auth/magic-link/verify',
  'GET /v1/auth/github/start',
  'GET /v1/auth/github/callback',
  'GET /healthz',
  'GET /readyz',
  // Pictures of Marketplace panes (FR-15.10): the address of an <img>, never read by script.
  'GET /v1/market/listings/:id/pictures/:kind',
  'GET /v1/studio/listings/:id/pictures/:kind',
  // Called by Paddle, signed (OQ-83).
  'POST /v1/billing/paddle/webhook',
  // Called by AI agents with a bearer token (FR-14), never by the web app.
  'GET /v1/mcp',
  'POST /v1/mcp',
  // OAuth for agents (FR-14.6): discovery, registration and tokens, called by MCP clients.
  'GET /.well-known/oauth-protected-resource',
  'GET /.well-known/oauth-protected-resource/api/v1/mcp',
  'GET /.well-known/oauth-authorization-server',
  'POST /v1/oauth/register',
  'POST /v1/oauth/token',
  'POST /v1/oauth/revoke',
];
