// TC-RT-003: the web client's DTO schemas match what the api really sends. The web app's own
// ApiClient (apps/web/src/lib/api) drives the real api (Testcontainers Postgres and Redis, an
// in-process egress and mock upstream) through every route it uses; the client checks every 2xx
// body against its schema and every error against ProblemSchema. The route list is checked
// against the api's router both ways, so a new api route can't go unnoticed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { ApiClient, ApiError, type FetchLike } from '../../../web/src/lib/api/client.ts';
import { endpoints, NOT_CALLED_BY_CLIENT } from '../../../web/src/lib/api/endpoints.ts';
import { base32Decode, totpCode, totpStep } from '@dotpane/crypto';
import { applySubscriptionUpdate, approveListing } from '@dotpane/db';

import { FakePaddle, PADDLE_TEST_PRICES, paddleTestEnv } from '../testing/fake-paddle.ts';
import { APP_ORIGIN, email, linkToken } from '../testing/harness.ts';
import { base64, pngOf } from '../testing/pictures.ts';
import { createProxyStack, fixtureManifest, MU, type ProxyStack } from '../testing/proxy-stack.ts';

let stack: ProxyStack;
let paddle: FakePaddle;
let cookie = '';
/** The account this test signs in as is an operator (SEC-36), so the desk's routes answer it. */
const OPERATOR = email('rt003');
const DESK_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
/** Endpoint names that answered 2xx (and so passed the client's schema check). */
const exercised = new Set<string>();

const patterns = Object.entries(endpoints).map(([name, e]) => ({
  name,
  method: e.method,
  regex: new RegExp(`^${e.path.replace(/:[A-Za-z]+/g, '[^/]+')}$`),
}));

/** The browser's fetch, as the api sees it through the web proxy: same headers, cookie, Origin. */
const viaApi: FetchLike = async (url, init) => {
  const method = init.method ?? 'GET';
  const headers = { ...(init.headers as Record<string, string>) };
  if (method !== 'GET') headers['origin'] = APP_ORIGIN; // browsers add Origin to non-GET fetches
  const res = await stack.t.request(method, url, {
    raw: true, // only what the client itself sends (SEC-13 headers included)
    cookie,
    headers,
    ...(typeof init.body === 'string' ? { body: init.body } : {}),
  });
  if (res.statusCode < 300) {
    const path = url.split('?')[0] ?? url;
    const match = patterns.find((p) => p.method === method && p.regex.test(path));
    if (match !== undefined) exercised.add(match.name);
  }
  const responseHeaders = new Headers();
  for (const [key, value] of Object.entries(res.headers))
    if (typeof value === 'string') responseHeaders.set(key, value);
  return new Response(res.statusCode === 204 || res.body === '' ? null : res.body, {
    status: res.statusCode,
    headers: responseHeaders,
  });
};

const api = new ApiClient({ baseUrl: '', fetch: viaApi });

async function apiError(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

beforeAll(async () => {
  // Payments configured with a stand-in Paddle, so the billing routes answer 2xx (OQ-83).
  paddle = new FakePaddle();
  stack = await createProxyStack({
    env: { ...paddleTestEnv(), OPERATORS: `${OPERATOR}:${DESK_SECRET}` },
    paddle,
  });
});
afterAll(async () => {
  await stack.close();
});

describe('TC-RT-003 web ↔ api DTO contract', () => {
  it('the client knows every api route (except navigations and probes), and only those', () => {
    const apiRoutes = new Set(
      stack.t.api.routes.filter((r) => r.method !== 'HEAD').map((r) => `${r.method} ${r.url}`),
    );
    const clientRoutes = Object.values(endpoints).map((e) => `${e.method} ${e.path}`);
    expect(new Set(clientRoutes).size).toBe(clientRoutes.length);
    expect([...apiRoutes].sort()).toEqual([...clientRoutes, ...NOT_CALLED_BY_CLIENT].sort());
  });

  it('every route answers with the shape the web client expects', async () => {
    const address = OPERATOR;
    cookie = (await stack.t.signIn(address)).cookie;

    const me = await api.call(endpoints.me);
    expect(me.user.email).toBe(address);
    expect(
      await api.call(endpoints.requestMagicLink, { body: { email: email('rt003-link') } }),
    ).toEqual({});
    expect(await api.call(endpoints.authProviders)).toEqual({ github: true });
    // The link page (LR-74): peek, then the button. Signing in replaces this browser's session.
    await api.call(endpoints.requestMagicLink, { body: { email: address } });
    await stack.t.api.magicLinks.settled();
    const sent = stack.t.memoryMailer.to(address).at(-1);
    const emailedToken = sent === undefined ? '' : linkToken(sent);
    expect(await api.call(endpoints.peekMagicLink, { body: { token: emailedToken } })).toEqual({
      email: address,
    });
    expect(await api.call(endpoints.verifyMagicLink, { body: { token: emailedToken } })).toEqual(
      {},
    );
    // OQ-115: the code from a second email signs in the same way.
    await api.call(endpoints.requestMagicLink, { body: { email: address } });
    await stack.t.api.magicLinks.settled();
    const code =
      /Or enter this code on the sign-in page:\n\n(\d{6})\n/u.exec(
        stack.t.memoryMailer.to(address).at(-1)?.text ?? '',
      )?.[1] ?? '';
    expect(await api.call(endpoints.verifyMagicCode, { body: { email: address, code } })).toEqual(
      {},
    );
    cookie = (await stack.t.signIn(address)).cookie;

    // the operator desk (FR-24, SEC-36): shut until a code from the operator's authenticator app
    expect(await api.call(endpoints.deskState)).toEqual({ unlocked: false, until: null });
    const deskCode = totpCode(
      base32Decode(DESK_SECRET) ?? Buffer.alloc(0),
      totpStep(stack.t.clock.now().getTime()),
    );
    expect((await api.call(endpoints.deskUnlock, { body: { code: deskCode } })).unlocked).toBe(
      true,
    );
    expect((await api.call(endpoints.deskState)).unlocked).toBe(true);

    // canvases
    expect(await api.call(endpoints.listCanvases)).toEqual([]);
    const canvas = await api.call(endpoints.createCanvas, { body: { name: 'Contract' } });
    await api.call(endpoints.updateCanvas, {
      params: { id: canvas.id },
      body: { name: 'Contract 2' },
    });
    expect((await api.call(endpoints.listCanvases)).map((c) => c.name)).toEqual(['Contract 2']);

    // panes
    const pane = await api.call(endpoints.createPane, { body: { name: 'P', template: 'blank' } });
    await api.call(endpoints.saveDraft, {
      params: { id: pane.id },
      body: { html: '<p>hi</p>', css: 'p{}', js: 'dash.log("x")', manifest: fixtureManifest() },
    });
    const version = await api.call(endpoints.saveVersion, { params: { id: pane.id } });
    expect(version).toEqual({ number: 1, created: true });
    expect(
      (await api.call(endpoints.getVersion, { params: { id: pane.id, number: 1 } })).manifest.name,
    ).toBe('Proxy fixture');
    await api.call(endpoints.renamePane, { params: { id: pane.id }, body: { name: 'P2' } });
    expect((await api.call(endpoints.listPanes)).map((p) => p.name)).toEqual(['P2']);
    expect((await api.call(endpoints.panePlaces)).panes).toEqual([
      { paneId: pane.id, summary: null, canvases: [] },
    ]);

    // secrets (values go in, never come out)
    const secret = await api.call(endpoints.createSecret, {
      body: { name: 'TEST_TOKEN', value: TEST_SECRET, allowedHosts: [MU] },
    });
    await api.call(endpoints.updateSecret, {
      params: { id: secret.id },
      body: { allowedHosts: [MU] },
    });
    expect(JSON.stringify(await api.call(endpoints.listSecrets))).not.toContain(TEST_SECRET);
    // OQ-116: the Keys page's two answers, neither with a value either.
    const usages = await api.call(endpoints.secretUsages);
    expect(usages.secrets.map((u) => u.secretId)).toEqual([secret.id]);
    expect(JSON.stringify(usages)).not.toContain(TEST_SECRET);
    expect((await api.call(endpoints.keyServices)).services[0]?.name).toBe('GitHub');

    // instances, bindings, layout, runtime, storage
    const instance = await api.call(endpoints.createInstance, {
      params: { id: canvas.id },
      body: { paneId: pane.id },
    });
    await api.call(endpoints.updateInstance, { params: { id: instance.id }, body: { props: {} } });
    await api.call(endpoints.putBindings, {
      params: { id: instance.id },
      body: { slots: { TEST_TOKEN: secret.id } },
    });
    const detail = await api.call(endpoints.getCanvas, { params: { id: canvas.id } });
    // FR-23.2, FR-23.3: a canvas opens extended views on hover until its owner says otherwise.
    expect(await api.call(endpoints.canvasView, { params: { id: canvas.id } })).toEqual({
      extended: { opens: 'hover', off: [] },
    });
    expect(
      await api.call(endpoints.putCanvasView, {
        params: { id: canvas.id },
        body: { opens: 'button', panes: { [instance.id]: false } },
      }),
    ).toEqual({ extended: { opens: 'button', off: [instance.id] } });
    await api.call(endpoints.putLayout, {
      params: { id: canvas.id },
      body: {
        layoutVersion: detail.layoutVersion,
        items: [{ instanceId: instance.id, x: 1, y: 1, w: instance.w, h: instance.h }],
      },
    });
    const runtime = await api.call(endpoints.instanceRuntime, { params: { id: instance.id } });
    expect(runtime.boundSlots).toEqual(['TEST_TOKEN']);
    // LR-59: with a key bound it is pinned; nothing newer waits, and accepting its own version
    // answers the instance.
    expect(await api.call(endpoints.instanceUpdate, { params: { id: instance.id } })).toEqual({
      version: null,
      addedHosts: [],
      addedSlots: [],
    });
    expect(
      (
        await api.call(endpoints.acceptInstanceUpdate, {
          params: { id: instance.id },
          body: { version: runtime.versionNumber },
        })
      ).versionNumber,
    ).toBe(runtime.versionNumber);
    await api.call(endpoints.storagePut, {
      params: { id: instance.id, key: 'k/1' },
      body: { value: { a: [1, 'two', null] } },
    });
    expect(
      await api.call(endpoints.storageGet, { params: { id: instance.id, key: 'k/1' } }),
    ).toEqual({ value: { a: [1, 'two', null] } });
    expect(await api.call(endpoints.storageKeys, { params: { id: instance.id } })).toEqual({
      keys: ['k/1'],
    });
    await api.call(endpoints.putPreviewBindings, {
      params: { id: pane.id },
      body: { slots: { TEST_TOKEN: secret.id } },
    });
    expect((await api.call(endpoints.getPane, { params: { id: pane.id } })).usages).toHaveLength(1);

    // gallery (FR-13): a locked copy, placed on the canvas
    const gallery = await api.call(endpoints.listGallery);
    expect(gallery.map((g) => g.slug)).toContain('clock');
    expect((await api.call(endpoints.getGalleryEntry, { params: { slug: 'clock' } })).name).toBe(
      'Clock',
    );
    const copied = await api.call(endpoints.useGalleryPane, {
      params: { slug: 'clock' },
      body: { name: 'Clock', canvasId: canvas.id, props: { timeZone: 'Europe/London' } },
    });
    expect(copied.instanceId).not.toBeNull();
    expect(await api.call(endpoints.getPane, { params: { id: copied.paneId } })).toMatchObject({
      locked: true,
      gallerySlug: 'clock',
      draft: null,
    });

    // export and import (FR-04.10) are on Max; this user isn't, so both are refused
    const notMax = await apiError(
      api.call(endpoints.exportPanes, { body: { paneIds: [pane.id] } }),
    );
    expect([notMax.status, notMax.code]).toEqual([403, 'FORBIDDEN']);
    const importRefused = await apiError(
      api.call(endpoints.importPanes, {
        body: {
          format: 'dotpane.panes',
          version: 1,
          exportedAt: new Date().toISOString(),
          panes: [{ name: 'P', gallerySlug: null, html: '', css: '', js: '', manifest: '{}' }],
        },
      }),
    );
    expect([importRefused.status, importRefused.code]).toEqual([403, 'FORBIDDEN']);

    // proxy, through the real egress to the mock upstream
    const proxied = await api.call(endpoints.proxy, {
      body: {
        context: { type: 'instance', instanceId: instance.id },
        request: { method: 'GET', url: `https://${MU}/json`, headers: [] },
      },
    });
    expect(proxied.status).toBe(200);
    const used = await api.call(endpoints.usage);
    expect(used.proxyCalls).toBeGreaterThanOrEqual(1);
    expect(used.recent[0]?.urlTemplate).toBe(`https://${MU}/json`);
    expect((await api.call(endpoints.usageByPane)).panes[0]?.calls).toBeGreaterThanOrEqual(1);
    // OQ-136: nothing is counted once on a paid plan.
    expect((await api.call(endpoints.usageOnce)).callsWithKeys).toBeNull();

    // read-only links (FR-17): the owner makes one; anyone with it reads the canvas, loads its
    // pane and repeats the owner's own call (the GET above)
    expect(
      (await api.call(endpoints.getCanvasShare, { params: { id: canvas.id } })).share,
    ).toBeNull();
    const link = await api.call(endpoints.createCanvasShare, {
      params: { id: canvas.id },
      body: { blur: true },
    });
    const token = (link.share?.url ?? '').split('/v/')[1] ?? '';
    expect(
      (
        await api.call(endpoints.updateCanvasShare, {
          params: { id: canvas.id },
          body: { blur: false },
        })
      ).share?.blur,
    ).toBe(false);
    const shared = await api.call(endpoints.sharedCanvas, { params: { token } });
    // FR-23.6: a viewer is told how the owner set extended views to open.
    expect(await api.call(endpoints.sharedView, { params: { token } })).toEqual({
      extended: { opens: 'button', off: [instance.id] },
    });
    expect(shared.instances.map((i) => [i.id, i.shown])).toContainEqual([instance.id, true]);
    expect(
      (await api.call(endpoints.sharedRuntime, { params: { token, id: instance.id } }))
        .versionNumber,
    ).toBe(1);
    const repeated = await api.call(endpoints.shareProxy, {
      params: { token },
      body: {
        instanceId: instance.id,
        request: { method: 'GET', url: `https://${MU}/json`, headers: [] },
      },
    });
    expect(repeated.status).toBe(200);
    await api.call(endpoints.deleteCanvasShare, { params: { id: canvas.id } });

    // alerts from panes (FR-19): one sent, the history, and the old email setting (a no-op)
    expect(
      await api.call(endpoints.createAlert, {
        body: { instanceId: instance.id, title: 'Low', key: 'k' },
      }),
    ).toEqual({ sent: true, emailed: false });
    expect((await api.call(endpoints.alerts)).alerts.map((x) => x.title)).toEqual(['Low']);
    // OQ-116: one is new until the user has looked.
    expect((await api.call(endpoints.alertsSeen)).newCount).toBe(1);
    expect((await api.call(endpoints.markAlertsSeen)).newCount).toBe(1);
    expect((await api.call(endpoints.alertsSeen)).newCount).toBe(0);
    expect((await api.call(endpoints.alertSettings, { body: { email: true } })).email).toBe(false);

    // invite friends (FR-16.7): the link is made on first read
    const invites = await api.call(endpoints.invites);
    expect(await api.call(endpoints.inviteProgress)).toMatchObject({ daysNeeded: 30 });
    expect(invites.link).toBe(`${APP_ORIGIN}/i/${invites.code}`);
    expect(invites.people).toEqual([]);

    // errors arrive as problems the client understands, with their extra fields
    const inUse = await apiError(api.call(endpoints.deleteSecret, { params: { id: secret.id } }));
    expect(inUse.code).toBe('SECRET_IN_USE');
    expect(inUse.problem?.usages?.[0]?.canvasId).toBe(canvas.id);
    const paneInUse = await apiError(api.call(endpoints.deletePane, { params: { id: pane.id } }));
    expect(paneInUse.code).toBe('PANE_IN_USE');
    expect(paneInUse.problem?.canvases).toEqual([{ id: canvas.id, name: 'Contract 2' }]);
    const missing = await apiError(
      api.call(endpoints.getCanvas, { params: { id: '01930000-0000-7000-8000-000000000999' } }),
    );
    expect([missing.status, missing.code]).toEqual([404, 'NOT_FOUND']);

    // deletions (204s)
    await api.call(endpoints.storageDelete, { params: { id: instance.id, key: 'k/1' } });
    await api.call(endpoints.deleteSecret, {
      params: { id: secret.id },
      query: { confirm: 'true' },
    });
    await api.call(endpoints.deleteInstance, { params: { id: instance.id } });
    await api.call(endpoints.deletePane, { params: { id: pane.id } });
    await api.call(endpoints.deleteCanvas, { params: { id: canvas.id } });

    // billing (FR-12): status, then the checkout and portal links
    expect(await api.call(endpoints.billing)).toEqual({
      available: true,
      plan: 'none',
      subscription: null,
    });
    const checkout = await api.call(endpoints.startCheckout, {
      body: { plan: 'max', period: 'year' },
    });
    expect(checkout.url).toMatch(/^https:\/\/dotpane\.com\/checkout\?txn=txn_\w+&plan=max$/);
    // No subscription yet: the plan switch is refused with a problem the client understands.
    const noPlan = await apiError(api.call(endpoints.changePlan, { body: { plan: 'max' } }));
    expect([noPlan.status, noPlan.code]).toEqual([404, 'NOT_FOUND']);
    // Paddle reports a Pro subscription; then the switch to Max answers with Billing.
    const customerId = [...paddle.customers.values()].at(-1) ?? '';
    const endsAt = new Date(Date.now() + 30 * 86_400_000);
    paddle.subscriptions.set('sub_01contract000000000000000', { customerId, endsAt });
    await applySubscriptionUpdate(stack.t.database.db, {
      paddleCustomerId: customerId,
      subscriptionId: 'sub_01contract000000000000000',
      status: 'active',
      priceId: PADDLE_TEST_PRICES.month,
      period: 'month',
      currentPeriodEndsAt: endsAt,
      cancelsAt: null,
      occurredAt: new Date(Date.now() - 60_000),
    });
    paddle.now = new Date();
    expect((await api.call(endpoints.changePlan, { body: { plan: 'max' } })).plan).toBe('max');
    // On Max, export and import (FR-04.10) answer with the shapes the client expects.
    const exportedFile = await api.call(endpoints.exportPanes, {
      body: { paneIds: [copied.paneId] },
    });
    expect(exportedFile.panes.map((p) => p.gallerySlug)).toEqual(['clock']);
    // MCP access tokens (FR-14): made once on Max, listed without the token, revoked.
    const madeToken = await api.call(endpoints.createAccessToken, {
      body: { name: 'Contract agent', scope: 'read', expiresInDays: 30 },
    });
    expect(madeToken.token).toMatch(/^dp_mcp_/);
    expect(JSON.stringify(await api.call(endpoints.listAccessTokens))).not.toContain(
      madeToken.token,
    );
    expect((await api.call(endpoints.mcpActivity))[0]?.action).toBe('token.create');
    await api.call(endpoints.revokeAccessToken, { params: { id: madeToken.accessToken.id } });
    // OAuth (FR-14.6): an MCP client registers itself, the user consents in the app, Account lists
    // the connection and disconnects it.
    const registered = await stack.t.request('POST', '/v1/oauth/register', {
      raw: true,
      headers: { 'content-type': 'application/json' },
      body: { client_name: 'Contract client', redirect_uris: ['https://client.example/cb'] },
    });
    const oauthParams = {
      response_type: 'code',
      client_id: registered.json<{ client_id: string }>().client_id,
      redirect_uri: 'https://client.example/cb',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      state: 's',
      scope: 'mcp:read',
    };
    const consentPage = await api.call(endpoints.oauthAuthorizeRequest, { query: oauthParams });
    expect(consentPage).toMatchObject({ redirect: null, maxAccess: 'read', onMax: true });
    const allowed = await api.call(endpoints.oauthAuthorize, {
      body: { params: oauthParams, decision: 'allow', access: 'read' },
    });
    expect(new URL(allowed.redirect).searchParams.get('state')).toBe('s');
    const connected = await api.call(endpoints.listOAuthGrants);
    expect(connected.map((g) => g.clientName)).toEqual(['Contract client']);
    await api.call(endpoints.disconnectOAuthGrant, { params: { id: connected[0]?.id ?? '' } });
    const importedPanes = await api.call(endpoints.importPanes, { body: exportedFile });
    expect(importedPanes.panes).toEqual([
      expect.objectContaining({ name: 'Clock', versioned: true }),
    ]);
    const portal = await api.call(endpoints.openBillingPortal, { body: {} });
    expect(portal.url).toMatch(/^https:\/\/customer-portal\.paddle\.com\//);

    // The Marketplace (FR-15) on Ultra: profile, a listing published from the user's own pane,
    // keys, the public reads, redeeming, an update of the copy, a free add, a report, revoking.
    expect((await api.call(endpoints.changePlan, { body: { plan: 'ultra' } })).plan).toBe('ultra');
    expect((await api.call(endpoints.studioProfile)).profile).toBeNull();
    await api.call(endpoints.saveStudioProfile, {
      body: { handle: 'contract-seller', displayName: 'Contract', bio: '', storeUrl: null },
    });
    const sold = await api.call(endpoints.createPane, {
      body: { name: 'Sold', template: 'blank' },
    });
    await api.call(endpoints.saveVersion, { params: { id: sold.id } });
    const draftListing = await api.call(endpoints.createListing, {
      body: {
        paneId: sold.id,
        name: 'Sold',
        summary: '',
        description: '',
        tags: [],
        access: 'key',
        license: 'personal',
        licenseText: '',
        buyUrl: null,
        gumroadProductId: null,
        lemonSqueezyProductId: null,
      },
    });
    await api.call(endpoints.publishListing, {
      params: { id: draftListing.id },
      body: { notes: 'First.' },
    });
    // FR-15.10: its pictures, set while it waits for review.
    expect(
      await api.call(endpoints.putListingPicture, {
        params: { id: draftListing.id, kind: 'usual' },
        body: { data: base64(pngOf(400, 300)) },
      }),
    ).toEqual({ version: 1, kind: 'usual', width: 400, height: 300 });
    expect(
      await api.call(endpoints.studioListingPictures, { params: { id: draftListing.id } }),
    ).toEqual({ version: 1, pictures: [{ kind: 'usual', width: 400, height: 300 }] });
    // LR-51: the operator reads it at the desk and approves it, as with `market approve`.
    expect((await api.call(endpoints.deskMarketQueue)).listings.map((l) => l.id)).toContain(
      draftListing.id,
    );
    const read = await api.call(endpoints.deskMarketVersion, {
      params: { id: draftListing.id, number: 1 },
    });
    expect([read.version.number, read.approved, read.pictures.length]).toEqual([1, null, 1]);
    expect(
      await api.call(endpoints.deskMarketApprove, {
        params: { id: draftListing.id },
        body: { version: 1 },
      }),
    ).toEqual({ done: true, emailed: false });
    expect((await api.call(endpoints.marketPictures)).listings).toContainEqual({
      listingId: draftListing.id,
      version: 1,
      kinds: ['usual'],
    });
    const [marketKey = ''] = (
      await api.call(endpoints.createKeys, {
        body: { listingIds: [draftListing.id], count: 1, maxAccounts: 1, expiresInDays: null },
      })
    ).keys;
    const keyRows = await api.call(endpoints.studioKeys);
    expect((await api.call(endpoints.studioListings))[0]?.status).toBe('published');
    await api.call(endpoints.studioStats);
    expect((await api.call(endpoints.studioSources)).listings).toContainEqual({
      listingId: draftListing.id,
      paneVersion: 1,
      changed: false,
      reaches: [],
    });
    expect((await api.call(endpoints.listMarket)).map((l) => l.id)).toContain(draftListing.id);
    await api.call(endpoints.getMarketListing, { params: { id: draftListing.id } });
    await api.call(endpoints.getSeller, { params: { handle: 'contract-seller' } });
    await api.call(endpoints.checkKey, { body: { key: marketKey } });
    const bought = await api.call(endpoints.redeemKey, {
      body: { key: marketKey, acceptLicense: true },
    });
    await api.call(endpoints.saveDraft, {
      params: { id: sold.id },
      body: { html: '<p>v2</p>', css: '', js: '', manifest: sold.draft?.manifest ?? '{}' },
    });
    await api.call(endpoints.saveVersion, { params: { id: sold.id } });
    await api.call(endpoints.publishListing, {
      params: { id: draftListing.id },
      body: { notes: '' },
    });
    expect(await approveListing(stack.t.database.db, draftListing.id, 2)).toBe(true);
    const copyId = bought.panes[0]?.paneId ?? '';
    const offer = await api.call(endpoints.copyUpdateOffer, { params: { id: copyId } });
    expect(offer).toMatchObject({ version: 1, latestVersion: 2 });
    expect(
      (
        await api.call(endpoints.updateCopy, {
          params: { id: copyId },
          body: { version: offer.latestVersion },
        })
      ).version,
    ).toBe(2);
    await api.call(endpoints.updateListing, {
      params: { id: draftListing.id },
      body: { access: 'free' },
    });
    await api.call(endpoints.addFreeListing, {
      params: { id: draftListing.id },
      body: { acceptLicense: true },
    });
    await api.call(endpoints.reportListing, {
      params: { id: draftListing.id },
      body: { reason: 'Contract check.' },
    });
    await api.call(endpoints.revokeKey, { params: { id: keyRows[0]?.id ?? '' } });
    await api.call(endpoints.removeListing, { params: { id: draftListing.id } });

    {
      // sharing with people (FR-20), now on Ultra: a group, the canvas shared with it on viewers'
      // own keys, and a link on viewers' own keys; then a viewer's side of both
      const viewerAddress = email('contract-viewer');
      const canvas = await api.call(endpoints.createCanvas, { body: { name: 'Shared' } });
      const pane = await api.call(endpoints.createPane, { body: { name: 'S', template: 'blank' } });
      await api.call(endpoints.saveDraft, {
        params: { id: pane.id },
        body: { html: '<p>s</p>', css: '', js: '', manifest: fixtureManifest() },
      });
      await api.call(endpoints.saveVersion, { params: { id: pane.id } });
      const instance = await api.call(endpoints.createInstance, {
        params: { id: canvas.id },
        body: { paneId: pane.id },
      });
      const team = await api.call(endpoints.createGroup, {
        body: { name: 'Team', emails: [viewerAddress] },
      });
      expect(
        (
          await api.call(endpoints.updateGroup, {
            params: { id: team.id },
            body: { name: 'Ops team' },
          })
        ).name,
      ).toBe('Ops team');
      expect((await api.call(endpoints.groups)).groups.map((g) => g.id)).toEqual([team.id]);
      expect(
        (await api.call(endpoints.getPeopleShare, { params: { id: canvas.id } })).share,
      ).toBeNull();
      const people = await api.call(endpoints.putPeopleShare, {
        params: { id: canvas.id },
        body: { keys: 'viewer', blur: true, groupIds: [team.id], emails: [] },
      });
      expect(people.share?.people).toBe(1);
      expect((await api.call(endpoints.groupCanvases)).groups).toEqual([
        { groupId: team.id, canvases: [{ id: canvas.id, name: canvas.name }] },
      ]);
      const viewerLink = await api.call(endpoints.createCanvasShare, {
        params: { id: canvas.id },
        body: { blur: true, keys: 'viewer' },
      });
      const viewerToken = (viewerLink.share?.url ?? '').split('/v/')[1] ?? '';
      expect(await api.call(endpoints.getLinkKeys, { params: { id: canvas.id } })).toEqual({
        keys: 'viewer',
      });
      expect(
        await api.call(endpoints.putLinkKeys, {
          params: { id: canvas.id },
          body: { keys: 'viewer' },
        }),
      ).toEqual({ keys: 'viewer' });
      expect(await api.call(endpoints.sharedLinkKeys, { params: { token: viewerToken } })).toEqual({
        keys: 'viewer',
      });
      const ownerCookie = cookie;
      cookie = (await stack.t.signIn(viewerAddress, { plan: 'free' })).cookie;
      const joined = await api.call(endpoints.joinLink, { params: { token: viewerToken } });
      const mine = await api.call(endpoints.sharedWithMe);
      expect((await api.call(endpoints.sharedNeeds)).shares.map((n) => n.id)).toEqual(
        mine.shares.map((n) => n.id),
      );
      const shareId = mine.shares.find((x) => x.kind === 'people')?.id ?? '';
      expect(mine.shares.map((x) => x.id).sort()).toEqual([shareId, joined.id].sort());
      const view = await api.call(endpoints.viewerCanvas, { params: { id: shareId } });
      expect(view.slots.map((x) => x.slot)).toEqual(['TEST_TOKEN']);
      const viewerSecret = await api.call(endpoints.createSecret, {
        body: { name: 'MINE', value: 'contract-viewer-token', allowedHosts: [MU] },
      });
      const ready = await api.call(endpoints.putViewerKeys, {
        params: { id: shareId },
        body: { keys: [{ slot: 'TEST_TOKEN', secretId: viewerSecret.id }], hosts: view.hosts },
      });
      expect(ready.keysReady).toBe(true);
      await api.call(endpoints.viewerRuntime, { params: { id: shareId, instanceId: instance.id } });
      // The same answer as the link's: the owner's setting, whoever asks.
      expect(await api.call(endpoints.viewerView, { params: { id: shareId } })).toEqual({
        extended: {
          opens: expect.stringMatching(/^(hover|button|off)$/) as string,
          off: expect.any(Array) as string[],
        },
      });
      const own = await api.call(endpoints.viewerProxy, {
        params: { id: shareId },
        body: {
          instanceId: instance.id,
          request: { method: 'GET', url: `https://${MU}/json`, headers: [] },
        },
      });
      expect(own.status).toBe(200);
      await api.call(endpoints.leaveShared, { params: { id: joined.id } });
      cookie = ownerCookie;
      await api.call(endpoints.deletePeopleShare, { params: { id: canvas.id } });
      await api.call(endpoints.deleteGroup, { params: { id: team.id } });
    }

    // LR-64: the buyer's copy is someone else's code: it only reads until a host is switched on.
    const copyPane = bought.panes[0]?.paneId ?? '';
    expect(await api.call(endpoints.writeHosts, { params: { id: copyPane } })).toMatchObject({
      applies: true,
      hosts: [],
    });
    expect(
      await api.call(endpoints.putWriteHosts, { params: { id: copyPane }, body: { hosts: [] } }),
    ).toEqual({ applies: true, hosts: [] });
    // LR-51: as when the owner removes a listing (the seller removed this one above); kept.
    await stack.t.database.pool.query('update panes set held_at = now() where id = $1', [copyPane]);
    await api.call(endpoints.keepPane, { params: { id: copyPane } });

    {
      // the public canvas (FR-21): the owner's pane from draft to public, then what anyone sees
      const pane = await api.call(endpoints.createPane, { body: { name: 'W', template: 'blank' } });
      await api.call(endpoints.saveDraft, {
        params: { id: pane.id },
        body: {
          html: '<p>w</p>',
          css: '',
          js: '',
          manifest: fixtureManifest({ secrets: {}, network: [] }),
        },
      });
      await api.call(endpoints.saveVersion, { params: { id: pane.id } });
      expect((await api.call(endpoints.wallMine)).entry).toBeNull();
      const about = {
        paneId: pane.id,
        name: 'Contract',
        by: 'Contract',
        tagline: '',
        link: 'https://contract.example',
        categories: ['saas' as const],
      };
      expect((await api.call(endpoints.saveWallMine, { body: about })).entry?.state).toBe('draft');
      await api.call(endpoints.sendWallMine);
      expect((await api.call(endpoints.withdrawWallMine)).entry?.state).toBe('draft');
      const wallId = (await api.call(endpoints.sendWallMine)).entry?.id ?? '';
      // The operator reads it at the desk, sends it back once, and approves what comes again.
      expect((await api.call(endpoints.deskWallQueue)).panes.map((p) => p.id)).toEqual([wallId]);
      expect(
        (await api.call(endpoints.deskWallPane, { params: { id: wallId } })).pending?.name,
      ).toBe('Contract');
      expect(
        (
          await api.call(endpoints.deskWallReject, {
            params: { id: wallId },
            body: { note: 'Contract: once more.' },
          })
        ).done,
      ).toBe(true);
      await api.call(endpoints.sendWallMine);
      expect((await api.call(endpoints.deskWallApprove, { params: { id: wallId } })).done).toBe(
        true,
      );
      expect((await api.call(endpoints.deskWallRedraw)).emailed).toBe(false);
      await api.call(endpoints.wallToday);
      expect((await api.call(endpoints.wallList)).panes.map((p) => p.id)).toContain(wallId);
      expect((await api.call(endpoints.wallPane, { params: { id: wallId } })).name).toBe(
        'Contract',
      );
      expect((await api.call(endpoints.wallCode, { params: { id: wallId } })).html).toBe(
        '<p>w</p>',
      );
      const gallery = await api.call(endpoints.wallGallery);
      const slug = gallery.panes[0]?.slug ?? '';
      expect(slug).not.toBe('');
      expect(
        (await api.call(endpoints.wallGalleryCode, { params: { slug } })).html.length,
      ).toBeGreaterThan(0);
      await api.call(endpoints.reportWallPane, {
        params: { id: wallId },
        body: { reason: 'Contract check.' },
      });
      await api.call(endpoints.wallHit, { params: { id: wallId }, body: { kind: 'open' } });
      expect((await api.call(endpoints.wallMine)).entry?.stats.today).toEqual({
        shown: 1,
        opened: 1,
        clicks: 0,
      });
      expect((await api.call(endpoints.deskReports)).wall.map((r) => r.paneId)).toContain(wallId);
      expect(
        (
          await api.call(endpoints.deskWallRemove, {
            params: { id: wallId },
            body: { note: 'Contract: taken down.' },
          })
        ).done,
      ).toBe(true);
      await api.call(endpoints.deleteWallMine);
    }

    // The desk's last calls: a listing its seller already removed, the seller stopped, the log,
    // and the desk locked again.
    expect(await api.call(endpoints.deskMarketRemove, { params: { id: draftListing.id } })).toEqual(
      { done: false, emailed: false },
    );
    expect(
      (await api.call(endpoints.deskMarketBlock, { params: { id: draftListing.id } })).done,
    ).toBe(true);
    expect((await api.call(endpoints.deskLog)).entries.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'desk.unlock',
        'wall.approve',
        'wall.reject',
        'listing.approve',
      ]) as string[],
    );
    expect(await api.call(endpoints.deskLock)).toEqual({ unlocked: false, until: null });

    // sign out; the session is gone
    await api.call(endpoints.logout);
    const after = await apiError(api.call(endpoints.me));
    expect([after.status, after.code]).toEqual([401, 'UNAUTHENTICATED']);

    // delete the account from a new session
    cookie = (await stack.t.signIn(address)).cookie;
    await api.call(endpoints.deleteMe, { body: { confirm: address } });

    expect([...exercised].sort()).toEqual(Object.keys(endpoints).sort());
  });
});
