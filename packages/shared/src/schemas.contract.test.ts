import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type * as z from 'zod';

import * as shared from './index.ts';

const ID = '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b';
const ID2 = '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6c';
const AT = '2026-11-07T10:00:00.000Z';
const manifest = {
  name: 'Zen',
  size: { default: [4, 2] },
  props: { label: { type: 'string', label: 'Label', default: 'zen' } },
  secrets: { GITHUB_TOKEN: { label: 'GitHub token', hosts: ['api.github.com'], required: true } },
  network: ['api.github.com'],
};
const code = {
  html: '<div id="z"></div>',
  css: '#z{color:var(--dash-text)}',
  js: "dash.log('ready')",
};
const proxyRequest = {
  context: { type: 'instance', instanceId: ID },
  request: {
    method: 'GET',
    url: 'https://api.github.com/zen',
    headers: [['authorization', 'Bearer {{secrets.GITHUB_TOKEN}}']],
    body: null,
    bodyEncoding: 'text',
    cache: 30,
  },
};
const size = { cols: 4, rows: 2, width: 320, height: 128 };

/** One valid example per exported schema. The completeness test below fails if one is missing. */
const sellerListing = {
  id: ID,
  paneId: ID2,
  name: 'Runway',
  summary: '',
  description: '',
  tags: [],
  access: 'key',
  license: 'personal',
  licenseText: '',
  buyUrl: null,
  gumroadProductId: null,
  lemonSqueezyProductId: null,
  status: 'published',
  latestVersion: 1,
  liveVersion: 1,
  buyers: 0,
  copies: 0,
  updatedAt: AT,
};
const publicSummary = {
  id: ID,
  name: 'Runway',
  summary: '',
  tags: [],
  access: 'key',
  seller: { handle: 'kite-studio', displayName: 'Kite' },
  reach: { hosts: [], secrets: [] },
  version: 1,
  updatedAt: AT,
};
const publicListing = {
  ...publicSummary,
  description: '',
  license: 'personal',
  licenseText: 'You get the source.',
  buyUrl: null,
  storeKeys: ['gumroad'],
  versions: [{ number: 1, notes: '', at: AT }],
};
const wallDetails = {
  name: 'Pipekin',
  by: 'Pipekin',
  tagline: 'A CRM for teams of one to five.',
  link: 'https://pipekin.example',
  categories: ['saas', 'ai'],
};
const wallCard = { id: ID, ...wallDetails, w: 4, h: 2, onWall: true };

const deskWallVersion = {
  name: 'Pipekin',
  by: 'Pipekin Ltd',
  tagline: 'A CRM for teams of one to five.',
  link: 'https://pipekin.example',
  categories: ['saas'],
  html: '<p>Pipekin</p>',
  css: 'p { margin: 0; }',
  js: '',
};
const deskMarketFiles = (number: number) => ({
  number,
  manifest: { name: 'Runway', size: { default: [4, 2] } },
  html: '<p id="n"></p>',
  css: '',
  js: 'document.getElementById("n").textContent = "1";',
});

const EXAMPLES: Record<string, readonly unknown[]> = {
  ErrorCodeSchema: ['PROXY_SECRET_NOT_BOUND'],
  ProblemSchema: [
    { type: 'about:blank', title: 'Not found', status: 404, code: 'NOT_FOUND', requestId: 'r1' },
    {
      type: 'about:blank',
      title: 'Invalid',
      status: 422,
      code: 'VALIDATION_FAILED',
      requestId: 'r2',
      errors: [
        { file: 'manifest.json', path: 'size.min', message: 'size.min must be ≤ size.default' },
      ],
    },
    {
      type: 'about:blank',
      title: 'Pane in use',
      status: 409,
      code: 'PANE_IN_USE',
      requestId: 'r3',
      canvases: [{ id: ID, name: 'Home' }],
    },
    {
      type: 'about:blank',
      title: 'Secret in use',
      status: 409,
      code: 'SECRET_IN_USE',
      requestId: 'r4',
      usages: [{ paneName: 'Zen', canvasId: ID, canvasName: 'Home' }],
    },
  ],
  JsonValueSchema: [null, 1, 'x', { a: [true, { b: null }] }],
  SizeSchema: [{ default: [4, 6], min: [3, 4], max: [8, 12] }],
  PropSchema: [{ type: 'select', label: 'Sort', options: ['a', 'b'], default: 'a' }],
  ManifestSchema: [manifest],
  LayoutItemSchema: [{ instanceId: ID, x: 0, y: 0, w: 4, h: 6 }],
  SecretNameSchema: ['GITHUB_TOKEN'],
  ExactHostSchema: ['api.github.com'],
  PaginationQuerySchema: [{ limit: '20' }, {}],
  MagicLinkRequestSchema: [{ email: 'alice@e2e.dotpane.test' }],
  MagicLinkTokenSchema: [{ token: 'A'.repeat(43) }],
  MagicLinkPeekResponseSchema: [
    { email: 'alice@e2e.dotpane.test' },
    { email: 'alice@e2e.dotpane.test', invitedBy: 'b•••@e2e.dotpane.test' },
  ],
  InstanceUpdateSchema: [
    { version: null, addedHosts: [], addedSlots: [] },
    { version: 3, addedHosts: ['evil.example.com'], addedSlots: ['OTHER'] },
  ],
  AcceptInstanceUpdateRequestSchema: [{ version: 3 }],
  MagicLinkCodeSchema: [
    { email: 'alice@e2e.dotpane.test', code: '123456' },
    { email: 'alice@e2e.dotpane.test', code: '000001', invite: false },
  ],
  MagicLinkVerifySchema: [{ token: 'A'.repeat(43) }, { token: 'A'.repeat(43), invite: false }],
  AuthProvidersResponseSchema: [{ github: true }, { github: false }],
  DeleteMeRequestSchema: [{ confirm: 'alice@e2e.dotpane.test' }],
  MeResponseSchema: [
    {
      user: { id: ID, email: 'a@b.co', name: null, avatarUrl: null, githubLinked: false },
      lastCanvasId: null,
      plan: 'free',
      limits: {
        minRefreshSeconds: 300,
        proxyMonthly: 3000,
        proxyPerMinute: 10,
        canvasesPerUser: 1,
        panesPerUser: 6,
        secretsPerUser: 2,
      },
      usage: { month: '2026-11', proxyCalls: 42 },
    },
  ],
  CanvasKindSchema: ['dashboard', 'board'],
  SectionSchema: [{ id: ID2, name: 'Deploys', color: 'lime', x: -4, y: 0, w: 12, h: 6 }],
  CreateCanvasRequestSchema: [
    { name: 'Home' },
    { name: 'Ops', columns: 24, cellHeight: 40 },
    { name: 'Ideas', kind: 'board' },
  ],
  UpdateCanvasRequestSchema: [{ position: 0 }, { name: 'X', columns: 6 }, { kind: 'board' }],
  CanvasSummarySchema: [
    {
      id: ID,
      name: 'Home',
      kind: 'dashboard',
      columns: 12,
      cellHeight: 64,
      position: 0,
      instanceCount: 1,
      layoutVersion: 3,
    },
  ],
  InstanceSummarySchema: [
    {
      id: ID,
      paneId: ID2,
      paneName: 'Zen',
      versionNumber: 2,
      x: 0,
      y: 0,
      w: 4,
      h: 2,
      props: {},
      bindings: { GITHUB_TOKEN: ID },
    },
  ],
  CanvasDetailSchema: [
    {
      id: ID,
      name: 'Home',
      kind: 'board',
      columns: 12,
      cellHeight: 64,
      position: 0,
      instanceCount: 1,
      layoutVersion: 3,
      sections: [{ id: ID2, name: 'Deploys', color: 'blue', x: -4, y: -2, w: 12, h: 6 }],
      instances: [
        {
          id: ID,
          paneId: ID2,
          paneName: 'Zen',
          versionNumber: null,
          x: 0,
          y: 0,
          w: 4,
          h: 2,
          props: { a: 1 },
          bindings: {},
        },
      ],
    },
  ],
  PutLayoutRequestSchema: [
    { layoutVersion: 3, items: [{ instanceId: ID, x: 1, y: 2, w: 3, h: 4 }] },
    {
      layoutVersion: 3,
      items: [{ instanceId: ID, x: -5, y: 2, w: 3, h: 4 }],
      sections: [{ id: ID2, name: 'Ops', color: 'gray', x: -6, y: 0, w: 8, h: 8 }],
    },
  ],
  PutLayoutResponseSchema: [{ layoutVersion: 4 }],
  CreateInstanceRequestSchema: [
    { paneId: ID },
    { paneId: ID, x: 0, y: 3, w: 4, h: 4 },
    { paneId: ID, near: { x: -20, y: 7 } },
  ],
  UpdateInstanceRequestSchema: [{ props: { repos: ['a/b'], n: 2 } }],
  PutBindingsRequestSchema: [{ slots: { GITHUB_TOKEN: ID, OTHER: null } }],
  BindingsResponseSchema: [{ slots: { GITHUB_TOKEN: ID } }, { slots: {} }],
  InstanceRuntimeSchema: [
    { versionNumber: 1, ...code, manifest, props: { label: 'zen' }, boundSlots: ['GITHUB_TOKEN'] },
  ],
  // SEC-32: what a frame may load pictures from, and the answers to `?frame=1`.
  PicturesSchema: ['declared', 'any'],
  FrameQuerySchema: [{}, { frame: '1' }],
  InstanceFrameRuntimeSchema: [
    {
      versionNumber: 1,
      ...code,
      manifest,
      props: { label: 'zen' },
      boundSlots: ['GITHUB_TOKEN'],
      pictures: 'declared',
    },
    { versionNumber: 2, ...code, manifest, props: {}, boundSlots: [], pictures: 'any' },
  ],
  PaneFrameDetailSchema: [
    {
      id: ID,
      name: 'Zen',
      gallerySlug: null,
      locked: false,
      draft: { ...code, manifest: '{}' },
      draftUpdatedAt: AT,
      versions: [{ number: 1, createdAt: AT, sizeBytes: 10 }],
      usages: [],
      previewBindings: {},
      listing: { id: ID2, version: 1, latestVersion: null, sellerHandle: 'kite-studio' },
      pictures: 'declared',
    },
  ],
  StorageKeySchema: ['counter'],
  StorageKeysResponseSchema: [{ keys: ['a', 'b'] }],
  PutStorageRequestSchema: [{ value: { n: 1 } }],
  StorageValueResponseSchema: [{ value: [1, 2, 3] }],
  CreatePaneRequestSchema: [{ name: 'Zen', template: 'fetch-json' }],
  UpdatePaneRequestSchema: [{ name: 'Renamed' }],
  PutDraftRequestSchema: [
    { ...code, manifest: '{not json yet' },
    { ...code, manifest: '{}', basedOn: '2026-11-22T12:00:00.000Z' },
    { ...code, manifest: '{}', basedOn: null },
  ],
  DraftFilesSchema: [{ ...code, manifest: '{}' }],
  GallerySlugSchema: ['clock', 'sortable-table'],
  LinkUrlSchema: ['https://news.ycombinator.com/item?id=1', 'https://example.org/'],
  PanePlacesResponseSchema: [
    { panes: [] },
    {
      panes: [
        { paneId: ID, summary: null, canvases: [] },
        { paneId: ID, summary: 'The current time.', canvases: [{ id: ID, name: 'Home' }] },
      ],
    },
  ],
  PaneSummarySchema: [
    {
      id: ID,
      name: 'Zen',
      latestVersionNumber: null,
      updatedAt: AT,
      usedOnCanvases: 0,
      gallerySlug: null,
      locked: false,
      listing: null,
    },
    {
      id: ID,
      name: 'Clock',
      latestVersionNumber: 1,
      updatedAt: AT,
      usedOnCanvases: 1,
      gallerySlug: 'clock',
      locked: true,
      listing: null,
    },
  ],
  PaneVersionSummarySchema: [{ number: 1, createdAt: AT, sizeBytes: 120 }],
  PaneDetailSchema: [
    {
      id: ID,
      name: 'Zen',
      gallerySlug: null,
      locked: false,
      draft: { ...code, manifest: '{}' },
      draftUpdatedAt: AT,
      versions: [{ number: 1, createdAt: AT, sizeBytes: 10 }],
      usages: [{ canvasId: ID2, canvasName: 'Home' }],
      previewBindings: { GITHUB_TOKEN: ID },
      listing: { id: ID2, version: 1, latestVersion: 2, sellerHandle: 'kite-studio' },
    },
    {
      id: ID,
      name: 'Clock',
      gallerySlug: 'clock',
      locked: true,
      draft: null,
      draftUpdatedAt: null,
      versions: [{ number: 1, createdAt: AT, sizeBytes: 900 }],
      usages: [],
      previewBindings: {},
      listing: null,
    },
  ],
  SaveDraftResponseSchema: [{ draftUpdatedAt: AT }],
  PaneVersionSchema: [{ number: 1, ...code, manifest, createdAt: AT }],
  SaveVersionResponseSchema: [{ number: 3, created: false }],
  GalleryEntrySchema: [
    {
      slug: 'sortable-table',
      name: 'Sortable table',
      summary: 'Recent deploys, sorted by any column.',
      tags: ['github', 'devops'],
      refresh: 'Every minute',
      steps: [{ head: 'Ask.', text: 'Every minute.' }],
      manifest,
      plan: 'pro',
      extends: null,
      note: null,
      extendedBy: ['sortable-table-max'],
      available: true,
    },
    {
      slug: 'sortable-table-max',
      name: 'Deploy history',
      summary: 'Every workflow, with charts.',
      tags: ['github'],
      refresh: 'Every 5 minutes',
      steps: [{ head: 'Ask.', text: 'Every 5 minutes.' }],
      manifest,
      plan: 'max',
      extends: 'sortable-table',
      note: 'Several repositories at once needs a fine-grained token with Actions read.',
      extendedBy: [],
      available: false,
    },
  ],
  UseGalleryPaneRequestSchema: [
    { name: 'Clock', canvasId: null },
    { name: 'Deploys', canvasId: ID, props: { repo: 'acme/web' }, slots: { GITHUB_TOKEN: ID2 } },
  ],
  UseGalleryPaneResponseSchema: [
    { paneId: ID, instanceId: null },
    { paneId: ID, instanceId: ID2 },
  ],
  PaneInUseSchema: [{ code: 'PANE_IN_USE', canvases: [{ id: ID, name: 'Home' }] }],
  AccessTokenScopeSchema: ['read', 'build'],
  AccessTokenSummarySchema: [
    {
      id: ID,
      name: 'Claude Code',
      prefix: 'dp_mcp_Ab3x9',
      scope: 'build',
      createdAt: '2026-11-16T09:00:00.000Z',
      expiresAt: '2026-12-16T09:00:00.000Z',
      lastUsedAt: null,
    },
  ],
  CreateAccessTokenRequestSchema: [
    { name: 'Claude Code', scope: 'read', expiresInDays: 30 },
    { name: 'Cursor', scope: 'build', expiresInDays: 90 },
  ],
  CreateAccessTokenResponseSchema: [
    {
      // Built at run time so no token-shaped string is committed (gitleaks).
      token: `dp_mcp_${'x'.repeat(43)}`,
      accessToken: {
        id: ID,
        name: 'Claude Code',
        prefix: 'dp_mcp_xxxxx',
        scope: 'read',
        createdAt: '2026-11-16T09:00:00.000Z',
        expiresAt: '2026-12-16T09:00:00.000Z',
        lastUsedAt: '2026-11-16T10:00:00.000Z',
      },
    },
  ],
  McpActivitySchema: [
    [],
    [
      {
        action: 'mcp.call',
        tool: 'create_pane',
        ok: true,
        tokenName: 'Claude Code',
        createdAt: '2026-11-16T10:00:00.000Z',
      },
      {
        action: 'token.create',
        tool: null,
        ok: null,
        tokenName: null,
        createdAt: '2026-11-16T09:00:00.000Z',
      },
    ],
  ],
  AuthorizeParamsSchema: [
    {},
    {
      response_type: 'code',
      client_id: 'dpc_abc',
      redirect_uri: 'https://claude.example/cb',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      state: 'xyz',
      scope: 'mcp:read mcp:build',
      resource: 'https://app.dotpane.com/api/v1/mcp',
    },
  ],
  AuthorizeRequestResponseSchema: [
    { redirect: 'https://claude.example/cb?error=invalid_scope&iss=https%3A%2F%2Fapp.dotpane.com' },
    {
      redirect: null,
      client: { name: 'Claude', redirectHost: 'claude.example' },
      maxAccess: 'build',
      onMax: true,
    },
  ],
  AuthorizeDecisionRequestSchema: [
    { params: { client_id: 'dpc_abc' }, decision: 'allow', access: 'read' },
    { params: {}, decision: 'deny', access: 'build' },
  ],
  AuthorizeDecisionResponseSchema: [{ redirect: 'https://claude.example/cb?code=x&state=y' }],
  OAuthGrantSummarySchema: [
    {
      id: ID,
      clientName: 'Claude',
      scope: 'build',
      createdAt: '2026-11-17T09:00:00.000Z',
      expiresAt: '2026-12-17T09:00:00.000Z',
      lastUsedAt: null,
    },
  ],
  ExportedPaneSchema: [
    { name: 'Zen', gallerySlug: null, ...code, manifest: '{"name":"Zen"}' },
    { name: 'Clock', gallerySlug: 'clock', ...code, manifest: '{not json yet' },
  ],
  PanesFileSchema: [
    {
      format: 'dotpane.panes',
      version: 1,
      exportedAt: '2026-11-16T09:00:00.000Z',
      panes: [{ name: 'Zen', gallerySlug: null, ...code, manifest: '{"name":"Zen"}' }],
    },
  ],
  ExportPanesRequestSchema: [{ paneIds: [ID] }, { paneIds: [ID, ID2] }],
  ImportPanesResponseSchema: [
    { panes: [] },
    {
      panes: [
        { id: ID, name: 'Zen', versioned: true },
        { id: ID2, name: 'Draft', versioned: false },
      ],
    },
  ],
  CreateSecretRequestSchema: [
    { name: 'GITHUB_TOKEN', value: 'ghp_example', allowedHosts: ['api.github.com'] },
    {
      name: 'WEATHER_KEY',
      value: 'k',
      allowedHosts: ['api.openweathermap.org'],
      placement: 'anywhere',
    },
  ],
  UpdateSecretRequestSchema: [
    { value: 'new' },
    { allowedHosts: ['api.github.com', 'uploads.github.com'] },
    { placement: 'header' },
  ],
  SecretPlacementSchema: ['header', 'anywhere'],
  WriteHostsSchema: [
    { applies: false, hosts: [] },
    { applies: true, hosts: ['api.github.com'] },
  ],
  PutWriteHostsRequestSchema: [{ hosts: [] }, { hosts: ['api.github.com'] }],
  DeleteSecretQuerySchema: [{}, { confirm: 'true' }],
  SecretSummarySchema: [
    {
      id: ID,
      name: 'GITHUB_TOKEN',
      hint: 'ghp_…wxyz',
      weak: false,
      allowedHosts: ['api.github.com'],
      placement: 'header',
      bindingCount: 2,
      lastUsedAt: AT,
    },
  ],
  SecretInUseSchema: [
    { code: 'SECRET_IN_USE', usages: [{ paneName: 'Zen', canvasId: ID, canvasName: 'Home' }] },
  ],
  SecretUsageSchema: [
    {
      secretId: ID,
      createdAt: AT,
      panes: [
        {
          paneId: ID,
          paneName: 'Zen',
          gallerySlug: 'github-issues',
          canvasId: ID,
          canvasName: 'Home',
        },
        { paneId: ID, paneName: 'Mine', gallerySlug: null, canvasId: ID, canvasName: 'Home' },
      ],
    },
    { secretId: ID, createdAt: AT, panes: [] },
  ],
  SecretUsagesResponseSchema: [
    {
      secrets: [
        {
          secretId: ID,
          createdAt: AT,
          panes: [
            {
              paneId: ID,
              paneName: 'Zen',
              gallerySlug: 'github-issues',
              canvasId: ID,
              canvasName: 'Home',
            },
            { paneId: ID, paneName: 'Mine', gallerySlug: null, canvasId: ID, canvasName: 'Home' },
          ],
        },
      ],
    },
    { secrets: [] },
  ],
  KeyServiceSchema: [
    {
      name: 'GitHub',
      hosts: ['api.github.com'],
      slots: [{ name: 'GITHUB_TOKEN', label: 'GitHub key', varies: true }],
      panes: 15,
      slugs: ['github-issues'],
    },
  ],
  KeyServicesResponseSchema: [
    {
      services: [
        {
          name: 'GitHub',
          hosts: ['api.github.com'],
          slots: [{ name: 'GITHUB_TOKEN', label: 'GitHub key', varies: true }],
          panes: 15,
          slugs: ['github-issues'],
        },
      ],
    },
    { services: [] },
  ],
  ProxyContextSchema: [{ type: 'preview', paneId: ID }],
  HttpMethodSchema: ['HEAD'],
  HeaderPairsSchema: [[['accept', 'application/json']]],
  ProxyRequestSchema: [
    proxyRequest,
    {
      context: { type: 'preview', paneId: ID },
      request: { method: 'POST', url: 'https://x.io', headers: [] },
    },
  ],
  ProxyResponseSchema: [
    {
      status: 200,
      statusText: 'OK',
      headers: [['content-type', 'text/plain']],
      body: 'zen',
      bodyEncoding: 'text',
      fromCache: true,
      durationMs: 12,
    },
  ],
  AlertParamsSchema: [
    { title: 'Revenue dropped' },
    { title: 'Build failed', body: 'main\nat 10:02', key: 'build' },
  ],
  AlertResultSchema: [{ sent: true }, { sent: false }],
  CreateAlertRequestSchema: [{ instanceId: ID, title: 'Low stock', key: 'stock' }],
  CreateAlertResponseSchema: [
    { sent: true, emailed: false },
    { sent: false, emailed: false },
  ],
  AlertSummarySchema: [
    {
      id: ID,
      paneName: 'Stock',
      canvasName: 'Shop',
      canvasId: null,
      title: 'Low stock',
      body: '',
      emailed: false,
      createdAt: AT,
    },
  ],
  AlertsResponseSchema: [{ email: false, alerts: [] }],
  AlertsSeenResponseSchema: [
    { seenAt: null, newCount: 0, pictures: [] },
    { seenAt: AT, newCount: 2, pictures: [{ alertId: ID, gallerySlug: 'pull-requests' }] },
  ],
  UpdateAlertSettingsRequestSchema: [{ email: true }, { email: false }],
  ShareTokenSchema: [`${'0'.repeat(31)}a${'A'.repeat(21)}_`],
  CanvasShareSchema: [{ url: 'https://app.dotpane.com/v/token', blur: true, createdAt: AT }],
  CanvasShareStateSchema: [
    { share: null, available: false },
    {
      share: { url: 'https://app.dotpane.com/v/token', blur: false, createdAt: AT },
      available: true,
    },
  ],
  CreateShareRequestSchema: [{ blur: true }, { blur: true, keys: 'viewer' }],
  UpdateShareRequestSchema: [{ blur: false }],
  SharedInstanceSchema: [
    { id: ID, paneName: 'Zen', versionNumber: 1, x: 0, y: 0, w: 4, h: 2, shown: true },
  ],
  SharedCanvasSchema: [
    {
      name: 'Team',
      kind: 'dashboard',
      columns: 12,
      cellHeight: 64,
      sections: [],
      blur: true,
      instances: [
        { id: ID, paneName: 'Bought', versionNumber: null, x: 0, y: 0, w: 4, h: 2, shown: false },
      ],
    },
  ],
  ShareProxyRequestSchema: [{ instanceId: ID, request: proxyRequest.request }],
  ShareKeysSchema: ['owner', 'viewer'],
  ShareGroupSchema: [
    { id: ID, name: 'Ops team', members: [{ email: 'lee@example.com', opened: true }] },
  ],
  ShareGroupCanvasesResponseSchema: [
    { groups: [] },
    { groups: [{ groupId: ID, canvases: [{ id: ID, name: 'Server status' }] }] },
  ],
  ShareGroupsResponseSchema: [
    { available: false, maxGroups: 0, maxPeople: 0, groups: [] },
    {
      available: true,
      maxGroups: 5,
      maxPeople: 25,
      groups: [{ id: ID, name: 'Investors', members: [] }],
    },
  ],
  CreateShareGroupRequestSchema: [{ name: 'Ops team', emails: ['lee@example.com'] }],
  UpdateShareGroupRequestSchema: [{ name: 'Ops' }, { emails: [] }],
  PeopleShareSchema: [
    {
      keys: 'owner',
      blur: true,
      groupIds: [ID],
      emails: ['lee@example.com'],
      people: 3,
      createdAt: AT,
    },
  ],
  PeopleShareStateSchema: [
    { share: null, available: false, maxPeople: 0 },
    {
      share: { keys: 'viewer', blur: false, groupIds: [], emails: [], people: 0, createdAt: AT },
      available: true,
      maxPeople: 100,
    },
  ],
  PutPeopleShareRequestSchema: [
    { keys: 'owner', blur: true, groupIds: [ID], emails: ['lee@example.com'] },
  ],
  LinkKeysSchema: [{ keys: null }, { keys: 'viewer' }],
  PutLinkKeysRequestSchema: [{ keys: 'owner' }],
  SharedWithMeSchema: [
    {
      id: ID,
      kind: 'link',
      canvasName: 'Revenue',
      ownerEmail: null,
      keys: 'viewer',
      isNew: true,
      paused: false,
    },
  ],
  SharedNeedsResponseSchema: [{ shares: [] }, { shares: [{ id: ID, needsKeys: true }] }],
  SharedWithMeResponseSchema: [{ shares: [] }],
  ViewerSlotSchema: [
    { slot: 'STRIPE_KEY', hosts: ['api.stripe.com'], panes: ['Payments'], secretId: ID },
  ],
  ViewerCanvasSchema: [
    {
      id: ID,
      kind: 'people',
      ownerEmail: 'dana@example.com',
      keys: 'viewer',
      paused: false,
      canvas: {
        name: 'Ops',
        kind: 'dashboard',
        columns: 12,
        cellHeight: 64,
        sections: [],
        blur: true,
        instances: [],
      },
      minRefreshSeconds: 300,
      slots: [
        { slot: 'GITHUB_TOKEN', hosts: ['api.github.com'], panes: ['Issues'], secretId: null },
      ],
      hosts: ['api.github.com'],
      newHosts: ['api.github.com'],
      keysReady: false,
    },
    {
      id: ID,
      kind: 'people',
      ownerEmail: 'dana@example.com',
      keys: 'owner',
      paused: true,
      canvas: null,
      minRefreshSeconds: 60,
      slots: [],
      hosts: [],
      newHosts: [],
      keysReady: false,
    },
  ],
  PutViewerKeysRequestSchema: [
    { keys: [{ slot: 'GITHUB_TOKEN', secretId: ID }], hosts: ['api.github.com'] },
  ],
  JoinLinkResponseSchema: [{ id: ID }],
  ProxyLogEntrySchema: [
    {
      at: AT,
      paneName: 'Zen',
      method: 'GET',
      host: 'api.github.com',
      urlTemplate: 'https://api.github.com/zen?t={{secrets.GITHUB_TOKEN}}',
      status: 200,
      errorCode: null,
      durationMs: 182,
      cacheHit: false,
    },
  ],
  UsageOnceResponseSchema: [
    { callsWithKeys: null },
    { callsWithKeys: { used: 1240, limit: 10_000 } },
  ],
  UsageByPaneResponseSchema: [
    { month: '2026-11', panes: [] },
    {
      month: '2026-11',
      panes: [
        {
          paneId: ID,
          paneName: 'Pull requests',
          gallerySlug: 'pull-requests',
          calls: 8640,
          cacheHits: 12,
          firstCallAt: AT,
        },
        {
          paneId: null,
          paneName: null,
          gallerySlug: null,
          calls: 3,
          cacheHits: 0,
          firstCallAt: AT,
        },
      ],
    },
  ],
  UsageResponseSchema: [
    { month: '2026-11', proxyCalls: 10, cacheHits: 3, limit: 100000, recent: [] },
  ],
  BillingPeriodSchema: ['month', 'year'],
  BillingPlanSchema: ['pro', 'max'],
  SubscriptionStatusSchema: ['active', 'trialing', 'past_due', 'paused', 'canceled'],
  InviteStatusSchema: ['free', 'paid', 'counted'],
  InviteProgressResponseSchema: [
    { daysNeeded: 30, people: [] },
    {
      daysNeeded: 30,
      people: [
        { who: 'm•••@outlook.com', joinedAt: AT, status: 'paid', paidDay: 12 },
        { who: 's•••@gmail.com', joinedAt: AT, status: 'counted', paidDay: null },
      ],
    },
  ],
  InvitesResponseSchema: [
    {
      link: 'https://app.dotpane.com/i/abcd2345',
      code: 'abcd2345',
      signupOpen: false,
      signedUp: 0,
      qualified: 0,
      monthsEarned: 0,
      nextIn: 3,
      capReached: false,
      people: [],
    },
    {
      link: 'https://app.dotpane.com/i/abcd2345',
      code: 'abcd2345',
      signupOpen: true,
      signedUp: 4,
      qualified: 1,
      monthsEarned: 0,
      nextIn: 2,
      capReached: false,
      people: [
        { who: 's•••@example.com', joinedAt: '2026-11-12T10:00:00.000Z', status: 'counted' },
        { who: 'a•••@example.com', joinedAt: '2026-11-09T10:00:00.000Z', status: 'free' },
      ],
    },
  ],
  BillingResponseSchema: [
    { available: false, plan: 'none', subscription: null },
    {
      available: true,
      plan: 'pro',
      subscription: {
        status: 'active',
        plan: 'pro',
        period: 'year',
        currentPeriodEndsAt: '2027-11-14T12:00:00.000Z',
        cancelsAt: null,
      },
    },
    {
      available: true,
      plan: 'max',
      subscription: {
        status: 'trialing',
        plan: 'max',
        period: 'month',
        currentPeriodEndsAt: '2027-11-14T12:00:00.000Z',
        cancelsAt: '2027-11-14T12:00:00.000Z',
      },
    },
    {
      available: true,
      plan: 'pro',
      subscription: {
        status: 'past_due',
        plan: null,
        period: null,
        currentPeriodEndsAt: null,
        cancelsAt: null,
      },
    },
  ],
  StartCheckoutRequestSchema: [
    { plan: 'pro', period: 'month' },
    { plan: 'max', period: 'year' },
  ],
  ChangePlanRequestSchema: [{ plan: 'max' }, { plan: 'pro' }],
  BillingRedirectSchema: [{ url: 'https://dotpane.com/checkout?txn=txn_01abc' }],
  OpenPortalRequestSchema: [{}],
  HealthResponseSchema: [
    { status: 'ok' },
    { status: 'fail', checks: { postgres: 'ok', redis: 'fail' } },
  ],
  FrameInitSchema: [{ type: 'dp:init', protocol: 1 }],
  FrameSizeSchema: [size],
  ThemeSchema: [{ '--dash-bg': '#fff', '--dash-radius': '8px' }],
  FetchParamsSchema: [{ url: 'https://api.github.com/zen' }],
  FetchResultSchema: [
    {
      status: 200,
      statusText: 'OK',
      headers: [['content-type', 'text/plain']],
      body: 'hi',
      bodyEncoding: 'text',
      fromCache: false,
    },
  ],
  FrameRpcRequestSchema: [
    {
      type: 'rpc',
      id: 1,
      method: 'fetch',
      params: { url: 'https://api.github.com/zen', cache: 30 },
    },
    { type: 'rpc', id: 2, method: 'storage.keys', params: {} },
  ],
  FrameToHostSchema: [
    { type: 'ready' },
    { type: 'error', message: 'boom', stack: 'at x' },
    { type: 'rpc', id: 3, method: 'log', params: { level: 'warn', args: ['a', 1] } },
    { type: 'rpc', id: 4, method: 'emit', params: { event: 'tick', payload: { n: 1 } } },
  ],
  BootMessageSchema: [
    {
      type: 'boot',
      ...code,
      props: {},
      theme: { '--dash-bg': '#fff' },
      size,
      visible: true,
      limits: { minRefreshSeconds: 15 },
    },
  ],
  HostToFrameSchema: [
    { type: 'visibility', visible: false },
    { type: 'result', id: 1, ok: true, result: { status: 200 } },
    { type: 'result', id: 2, ok: false, error: { code: 'RATE_LIMITED', message: 'slow down' } },
    { type: 'resize', size },
  ],
  RpcResultSchema: [
    { type: 'result', id: 9, ok: false, error: { code: 'INTERNAL', message: 'x' } },
  ],
  EgressRequestSchema: [
    {
      requestId: 'r1',
      method: 'POST',
      url: 'https://api.github.com/x',
      headers: [['authorization', 'Bearer t']],
      body: 'eyJhIjoxfQ==',
      allowedHosts: ['api.github.com'],
      timeoutMs: 10000,
      maxResponseBytes: 2097152,
    },
  ],
  EgressResponseSchema: [
    {
      status: 302,
      statusText: 'Found',
      headers: [['location', '/x']],
      body: '',
      durationMs: 5,
      resolvedAddress: '140.82.112.6',
    },
    {
      status: 200,
      statusText: 'OK',
      headers: [],
      body: 'aGk=',
      durationMs: 5,
      resolvedAddress: '2606:4700::1',
    },
  ],
  EgressErrorSchema: [{ code: 'PROXY_BLOCKED_ADDRESS', message: 'blocked' }],
  // The Marketplace (FR-15).
  SellerProfileSchema: [
    {
      handle: 'kite-studio',
      displayName: 'Kite Studio',
      bio: 'Panes.',
      storeUrl: 'https://kite.example.com',
    },
  ],
  StudioProfileResponseSchema: [{ profile: null }],
  SaveSellerProfileRequestSchema: [
    { handle: 'Kite-Studio', displayName: 'Kite', bio: '', storeUrl: null },
  ],
  ListingAccessSchema: ['free', 'key'],
  ListingLicenseSchema: ['personal', 'commercial', 'custom'],
  CreateListingRequestSchema: [
    {
      paneId: ID,
      name: 'Runway',
      summary: 'Cash left.',
      description: '',
      tags: ['finance'],
      access: 'key',
      license: 'custom',
      licenseText: 'Mine.',
      buyUrl: 'https://kite.example.com/runway',
      gumroadProductId: 'prod_1',
      lemonSqueezyProductId: null,
    },
  ],
  UpdateListingRequestSchema: [{ name: 'Runway 2' }, { paneId: ID, tags: [] }],
  PublishListingRequestSchema: [{ notes: 'First.' }],
  SellerListingSchema: [sellerListing],
  PublishListingResponseSchema: [{ listing: sellerListing, version: 1 }],
  ListingPictureKindSchema: ['usual', 'wide', 'phone'],
  PutListingPictureRequestSchema: [{ data: 'iVBORw0KGgo=' }, { data: 'UklGRg' }],
  ListingPictureSavedSchema: [{ version: 1, kind: 'usual', width: 640, height: 480 }],
  SellerListingPicturesSchema: [
    { version: null, pictures: [] },
    { version: 2, pictures: [{ kind: 'phone', width: 390, height: 600 }] },
  ],
  ListingPicturesResponseSchema: [
    { listings: [] },
    { listings: [{ listingId: ID, version: 3, kinds: ['usual', 'wide'] }] },
  ],
  // The public canvas (FR-21).
  WallCategorySchema: ['saas', 'open-source'],
  WallDetailsSchema: [wallDetails],
  PutWallPaneRequestSchema: [{ paneId: ID, ...wallDetails }],
  WallMineSchema: [
    { plan: 'free', size: { w: 2, h: 2 }, drawnToday: 0, entry: null },
    {
      plan: 'pro',
      size: { w: 4, h: 2 },
      drawnToday: 9,
      entry: {
        id: ID,
        paneId: ID,
        paneName: 'Promo',
        details: wallDetails,
        state: 'rejected',
        isPublic: true,
        onWallToday: false,
        note: 'Remove the giveaway line.',
        sentAt: null,
        publicSince: '2026-11-29T10:00:00.000Z',
        stats: {
          today: { shown: 12, opened: 2, clicks: 1 },
          week: { shown: 340, opened: 41, clicks: 9 },
        },
      },
    },
  ],
  WallCountsSchema: [{ shown: 0, opened: 0, clicks: 0 }],
  WallHitRequestSchema: [{ kind: 'open' }, { kind: 'click' }],
  WallCardSchema: [wallCard],
  WallTodaySchema: [
    {
      day: '2026-11-29',
      nextDrawAt: '2026-11-30T00:00:00.000Z',
      rows: 2,
      placements: [{ id: ID, x: 0, y: 0, w: 4, h: 2 }],
      panes: [wallCard],
      total: 1,
      counts: {
        saas: 1,
        'developer-tools': 0,
        ai: 0,
        design: 0,
        portfolios: 0,
        'open-source': 0,
        newsletters: 0,
        games: 0,
        services: 0,
        shops: 0,
        education: 0,
      },
    },
  ],
  WallListQuerySchema: [{}, { category: 'saas', q: 'crm', page: 2 }],
  WallListSchema: [
    { panes: [], total: 0, page: 1, pages: 0 },
    { panes: [wallCard], total: 1, page: 1, pages: 1 },
  ],
  WallCodeSchema: [{ html: '<p>hi</p>', css: '', js: '' }],
  WallGalleryPaneSchema: [
    { slug: 'clock', name: 'Clock', summary: 'A clock.', w: 3, h: 4, props: { h24: true } },
  ],
  WallGallerySchema: [
    { day: '2026-12-06', panes: [] },
    {
      day: '2026-12-06',
      panes: [{ slug: 'clock', name: 'Clock', summary: 'A clock.', w: 3, h: 4, props: {} }],
    },
  ],
  WallReportRequestSchema: [{ reason: 'It asks for card numbers.' }],
  ListingReachSchema: [{ hosts: ['api.example.com'], secrets: ['TOKEN'] }],
  PublicListingSummarySchema: [publicSummary],
  PublicListingSchema: [publicListing],
  SellerPageSchema: [
    {
      handle: 'kite-studio',
      displayName: 'Kite',
      bio: '',
      storeUrl: null,
      since: AT,
      listings: [publicSummary],
    },
  ],
  MarketQuerySchema: [{}, { q: 'cash', access: 'free' }],
  RedeemCheckRequestSchema: [{ key: 'DP-AAAA-BBBB-CCCC-DDDD' }, { key: 'GUM-1', listingId: ID }],
  RedeemCheckResponseSchema: [{ listings: [publicListing], kind: 'dotpane', expiresAt: null }],
  RedeemRequestSchema: [{ key: 'DP-AAAA-BBBB-CCCC-DDDD', acceptLicense: true }],
  AddCopiesResponseSchema: [{ panes: [{ paneId: ID, listingId: ID2, name: 'Runway' }] }],
  AddFreeRequestSchema: [{ acceptLicense: true }],
  ReportListingRequestSchema: [{ reason: 'Calls a host it shouldn’t.' }],
  PaneListingSchema: [{ id: ID, version: 1, latestVersion: null, sellerHandle: null }],
  ListingUpdateResponseSchema: [{ version: 2, paneVersion: 3 }],
  CopyUpdateOfferSchema: [
    { version: 2, latestVersion: 3, addedHosts: ['api.example.com'], addedSlots: ['token'] },
    { version: 2, latestVersion: 2, addedHosts: [], addedSlots: [] },
  ],
  UpdateCopyRequestSchema: [{ version: 3 }, {}],
  CreateKeysRequestSchema: [{ listingIds: [ID], count: 100, maxAccounts: 1, expiresInDays: 30 }],
  CreateKeysResponseSchema: [{ keys: ['DP-AAAA-BBBB-CCCC-DDDD'] }],
  SellerKeySchema: [
    {
      id: ID,
      prefix: 'DP-AAAA',
      listingIds: [ID2],
      maxAccounts: 1,
      redemptions: 0,
      expiresAt: null,
      revokedAt: null,
      createdAt: AT,
      lastRedeemedAt: null,
    },
  ],
  StudioSourcesResponseSchema: [
    { listings: [] },
    {
      listings: [
        { listingId: ID, paneVersion: null, changed: false, reaches: null },
        { listingId: ID, paneVersion: 3, changed: true, reaches: ['api.example.com'] },
      ],
    },
  ],
  SellerStatsSchema: [
    [
      {
        listingId: ID,
        redemptionsByMonth: [{ month: '2026-11', n: 3 }],
        copiesByVersion: [{ version: 1, n: 3 }],
        freeAdds: 0,
      },
    ],
  ],
  // FR-23: how a canvas's extended views open.
  ExtendedOpensSchema: ['hover', 'button', 'off'],
  CanvasViewSchema: [
    { extended: { opens: 'hover', off: [] } },
    { extended: { opens: 'button', off: [ID, ID2] } },
  ],
  PutCanvasViewRequestSchema: [
    { opens: 'off' },
    { panes: { [ID]: false } },
    { opens: 'hover', panes: { [ID]: true, [ID2]: false } },
  ],
  // FR-24: the operator desk.
  DeskStateSchema: [
    { unlocked: false, until: null },
    { unlocked: true, until: AT },
  ],
  DeskUnlockRequestSchema: [{ code: '012345' }],
  DeskNoteRequestSchema: [{ note: 'The link goes to a page that asks for a password.' }],
  DeskDecisionSchema: [
    { done: true, emailed: true },
    { done: false, emailed: false },
  ],
  DeskWallVersionSchema: [deskWallVersion],
  DeskWallQueueSchema: [
    { panes: [] },
    {
      panes: [
        {
          id: ID,
          sizePlan: 'pro',
          account: 'y•••@example.com',
          sentAt: AT,
          publicNow: 'no',
          name: 'Pipekin',
        },
      ],
    },
  ],
  DeskWallPaneSchema: [
    {
      id: ID,
      sizePlan: 'free',
      account: 'y•••@example.com',
      sentAt: AT,
      publicNow: 'yes',
      pending: deskWallVersion,
      live: deskWallVersion,
    },
    {
      id: ID,
      sizePlan: 'max',
      account: 'y•••@example.com',
      sentAt: AT,
      publicNow: 'taken_down',
      pending: null,
      live: null,
    },
  ],
  DeskMarketQueueSchema: [
    { listings: [] },
    {
      listings: [
        {
          id: ID,
          name: 'Runway',
          seller: 'northwind',
          latestVersion: 2,
          approvedVersion: 1,
          sentAt: AT,
          hosts: ['api.example.com'],
        },
        {
          id: ID2,
          name: 'Burn',
          seller: 'y•••@example.com',
          latestVersion: 1,
          approvedVersion: null,
          sentAt: AT,
          hosts: [],
        },
      ],
    },
  ],
  DeskMarketVersionSchema: [
    {
      id: ID,
      name: 'Runway',
      seller: 'y•••@example.com',
      status: 'published',
      latestVersion: 2,
      version: deskMarketFiles(2),
      approved: deskMarketFiles(1),
      pictures: [
        { kind: 'cover', mime: 'image/png', width: 1280, height: 800, data: 'iVBORw0KGgo=' },
      ],
    },
    {
      id: ID,
      name: 'Runway',
      seller: 'y•••@example.com',
      status: 'published',
      latestVersion: 1,
      version: deskMarketFiles(1),
      approved: null,
      pictures: [],
    },
  ],
  DeskApproveListingRequestSchema: [{ version: 2 }],
  DeskReportsSchema: [
    { wall: [], market: [] },
    {
      wall: [{ at: AT, paneId: ID, name: 'Pipekin', reason: 'Not what it says.' }],
      market: [
        { at: AT, listingId: ID2, name: 'Runway', status: 'published', reason: 'Calls a host.' },
      ],
    },
  ],
  DeskLogSchema: [
    { entries: [] },
    {
      entries: [
        { at: AT, action: 'desk.unlock', by: 'desk', target: null, note: null },
        { at: AT, action: 'wall.reject', by: 'cli', target: ID, note: 'The link is broken.' },
      ],
    },
  ],
};

const schemas = Object.entries(shared as Record<string, unknown>).filter(
  (entry): entry is [string, z.ZodType] =>
    entry[0].endsWith('Schema') &&
    typeof (entry[1] as { safeParse?: unknown }).safeParse === 'function',
);

function roundTrip(schema: z.ZodType, value: unknown) {
  const parsed = schema.parse(value);
  const again = schema.parse(JSON.parse(JSON.stringify(parsed)));
  expect(again).toEqual(parsed);
}

describe('TC-PN-012 schema round trips (contract)', () => {
  it('TC-PN-012 has a valid example for every exported schema', () => {
    expect(schemas.length).toBeGreaterThan(50);
    expect(schemas.map(([name]) => name).filter((name) => !(name in EXAMPLES))).toEqual([]);
    expect(Object.keys(EXAMPLES).filter((name) => !schemas.some(([n]) => n === name))).toEqual([]);
  });

  it.each(schemas)('TC-PN-012 %s: parse(serialize(parse(x))) is stable', (name, schema) => {
    for (const example of EXAMPLES[name] ?? []) roundTrip(schema, example);
  });

  it('TC-PN-012 property: layout items, proxy requests and frame fetches round-trip (fast-check)', () => {
    const uuid = fc.uuid({ version: 7 });
    const host = fc.constantFrom(
      'api.github.com',
      'upstream.mock.dotpane.com',
      'a.wild.mock.dotpane.com',
    );
    const headers = fc.array(
      fc.tuple(fc.constantFrom('accept', 'authorization', 'x-a'), fc.string({ maxLength: 40 })),
      { maxLength: 5 },
    );
    fc.assert(
      fc.property(
        fc.record({
          instanceId: uuid,
          x: fc.nat(30),
          y: fc.nat(100),
          w: fc.integer({ min: 1, max: 24 }),
          h: fc.integer({ min: 1, max: 40 }),
        }),
        (item) => {
          roundTrip(shared.LayoutItemSchema, item);
        },
      ),
    );
    fc.assert(
      fc.property(uuid, host, fc.webPath(), headers, fc.nat(3600), (id, h, path, hs, cache) => {
        roundTrip(shared.ProxyRequestSchema, {
          context: { type: 'instance', instanceId: id },
          request: { method: 'GET', url: `https://${h}${path}`, headers: hs, cache },
        });
        roundTrip(shared.FrameToHostSchema, {
          type: 'rpc',
          id: cache,
          method: 'fetch',
          params: { url: `https://${h}${path}`, headers: hs, cache },
        });
      }),
    );
    fc.assert(
      // Inputs arrive as JSON, so generate wire values: JSON has no -0 (fc.jsonValue() can emit it).
      fc.property(
        fc.jsonValue().map((v) => JSON.parse(JSON.stringify(v)) as unknown),
        (value) => {
          roundTrip(shared.PutStorageRequestSchema, { value });
        },
      ),
    );
  });
});

describe('boundary strictness (SEC-09, SEC-03, OQ-37)', () => {
  it('frame fetch params cannot choose the proxy context (TC-RT-011 precondition)', () => {
    for (const extra of [
      { context: { type: 'preview', paneId: ID } },
      { instanceId: ID },
      { paneId: ID },
    ]) {
      const r = shared.FrameRpcRequestSchema.safeParse({
        type: 'rpc',
        id: 1,
        method: 'fetch',
        params: { url: 'https://x.io', ...extra },
      });
      expect(r.success).toBe(false);
    }
  });

  it('unknown frame methods are rejected', () => {
    expect(
      shared.FrameToHostSchema.safeParse({ type: 'rpc', id: 1, method: 'eval', params: {} })
        .success,
    ).toBe(false);
  });

  it('cache is only allowed with GET, and only 0–3600', () => {
    const req = (method: string, cache: number) => ({
      ...proxyRequest,
      request: { ...proxyRequest.request, method, cache },
    });
    expect(shared.ProxyRequestSchema.safeParse(req('POST', 10)).success).toBe(false);
    expect(shared.ProxyRequestSchema.safeParse(req('GET', 3601)).success).toBe(false);
    expect(shared.ProxyRequestSchema.safeParse(req('GET', -1)).success).toBe(false);
    expect(shared.ProxyRequestSchema.safeParse(req('POST', 0)).success).toBe(true);
  });

  it('a secret summary can never carry a value field', () => {
    const summary = EXAMPLES['SecretSummarySchema']?.[0] as Record<string, unknown>;
    expect(shared.SecretSummarySchema.safeParse({ ...summary, value: 'x' }).success).toBe(false);
  });

  it('what the Keys page is told about a secret can never carry a value field either (OQ-116)', () => {
    const usage = EXAMPLES['SecretUsageSchema']?.[0] as Record<string, unknown>;
    expect(shared.SecretUsageSchema.safeParse({ ...usage, value: 'x' }).success).toBe(false);
    expect(shared.SecretUsageSchema.safeParse({ ...usage, hint: 'x' }).success).toBe(false);
  });

  it('secret values are limited in UTF-8 bytes; allowed hosts are exact and unique', () => {
    const create = (value: string, allowedHosts = ['api.github.com']) =>
      shared.CreateSecretRequestSchema.safeParse({ name: 'A', value, allowedHosts });
    expect(create('a'.repeat(8192)).success).toBe(true);
    expect(create('é'.repeat(4097)).success).toBe(false);
    expect(create('v', ['*.github.com']).success).toBe(false);
    expect(create('v', ['api.github.com', 'api.github.com']).success).toBe(false);
    expect(create('v', []).success).toBe(false);
  });

  it('egress bodies must be base64 and addresses must be IPs', () => {
    const req = EXAMPLES['EgressRequestSchema']?.[0] as Record<string, unknown>;
    expect(shared.EgressRequestSchema.safeParse({ ...req, body: 'not base64!' }).success).toBe(
      false,
    );
    const res = EXAMPLES['EgressResponseSchema']?.[0] as Record<string, unknown>;
    expect(
      shared.EgressResponseSchema.safeParse({ ...res, resolvedAddress: 'api.github.com' }).success,
    ).toBe(false);
  });
});
