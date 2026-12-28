// TEST-PLAN §3 (MK): the Marketplace (FR-15, SEC-26) against real Postgres and Redis. Ultra
// sellers publish their own panes; buyers on any plan add free ones or redeem a key (Dotpane's,
// or a store's checked with the store); public reads never carry code.
import {
  AddCopiesResponseSchema,
  CreateKeysResponseSchema,
  MARKET,
  PaneDetailSchema,
  PaneSummarySchema,
  PublicListingSchema,
  PublicListingSummarySchema,
  RedeemCheckResponseSchema,
  SellerKeySchema,
  SellerListingSchema,
  SellerPageSchema,
  SellerStatsSchema,
  StudioSourcesResponseSchema,
} from '@dotpane/shared';
import { publishedListings } from '@dotpane/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { runMarketCli } from '../cli/market-cli.ts';
import { FakeStores } from '../testing/fake-stores.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import {
  approved,
  type Actor,
  actor,
  expectStatus,
  manifestText,
  MOCK_HOST,
} from '../testing/resources.ts';

let t: TestApi;
const stores = new FakeStores();
beforeAll(async () => {
  t = await createTestApi({ stores });
});
afterAll(async () => {
  await t.close();
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
const SECRET_HTML = '<p id="seller-secret-markup">premium</p>';

async function seller(label: string, handle = `${label}-${String(Date.now()).slice(-6)}`) {
  const s = await actor(t, label, { plan: 'ultra' });
  expectStatus(
    await s.call('PUT', '/v1/studio/profile', {
      handle,
      displayName: `Seller ${label}`,
      bio: 'I make panes.',
      storeUrl: 'https://store.example.com',
    }),
    200,
  );
  return { ...s, handle };
}

async function publish(
  s: Actor,
  options: { access?: 'free' | 'key'; html?: string; gumroad?: string; name?: string } = {},
) {
  const pane = await s.pane({ html: options.html ?? SECRET_HTML });
  const listing = SellerListingSchema.parse(
    expectStatus(
      await s.call('POST', '/v1/studio/listings', {
        paneId: pane.id,
        name: options.name ?? 'Runway',
        summary: 'Months of cash left.',
        description: 'From your bank feed.',
        tags: ['finance'],
        access: options.access ?? 'key',
        license: 'personal',
        licenseText: '',
        buyUrl: null,
        gumroadProductId: options.gumroad ?? null,
        lemonSqueezyProductId: null,
      }),
      201,
    ),
  );
  expect(listing).toMatchObject({ status: 'draft', latestVersion: null });
  const done = await approved(
    t.database.db,
    await s.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: 'First.' }),
  );
  expect(done.version).toBe(1);
  return { paneId: pane.id, listingId: listing.id };
}

async function keysFor(s: Actor, listingIds: string[], extra: Record<string, unknown> = {}) {
  return CreateKeysResponseSchema.parse(
    expectStatus(
      await s.call('POST', '/v1/studio/keys', {
        listingIds,
        count: 2,
        maxAccounts: 1,
        expiresInDays: null,
        ...extra,
      }),
      201,
    ),
  ).keys;
}

describe('the Marketplace (FR-15)', () => {
  it('TC-MK-001 the Seller studio is Ultra’s; reading it is not', async () => {
    const pro = await actor(t, 'mk1-pro');
    const pane = await pro.pane();
    for (const [method, url, body] of [
      [
        'PUT',
        '/v1/studio/profile',
        { handle: 'mk1-pro', displayName: 'X', bio: '', storeUrl: null },
      ],
      [
        'POST',
        '/v1/studio/listings',
        {
          paneId: pane.id,
          name: 'X',
          summary: '',
          description: '',
          tags: [],
          access: 'free',
          license: 'personal',
          licenseText: '',
          buyUrl: null,
          gumroadProductId: null,
          lemonSqueezyProductId: null,
        },
      ],
    ] as const) {
      const res = await pro.call(method, url, body);
      expect([res.statusCode, code(res)], url).toEqual([403, 'FORBIDDEN']);
      expect(res.body).toMatch(/Ultra/);
    }
    expect(expectStatus(await pro.call('GET', '/v1/studio/profile'), 200)).toEqual({
      profile: null,
    });
    expect(expectStatus(await pro.call('GET', '/v1/studio/listings'), 200)).toEqual([]);
  });

  it('TC-MK-002 a profile: its handle is checked and unique, and its page is public', async () => {
    const s = await seller('mk2');
    const other = await actor(t, 'mk2-other', { plan: 'ultra' });
    const taken = await other.call('PUT', '/v1/studio/profile', {
      handle: s.handle,
      displayName: 'Other',
      bio: '',
      storeUrl: null,
    });
    expect([taken.statusCode, code(taken)]).toEqual([409, 'VALIDATION_FAILED']);
    for (const bad of [
      { handle: '-no', displayName: 'X', bio: '', storeUrl: null },
      { handle: 'ok-name', displayName: 'X', bio: '', storeUrl: 'http://plain.example.com' },
      { handle: 'ok-name', displayName: 'X', bio: '', storeUrl: 'https://user:pw@x.example.com' },
      { handle: 'ok-name', displayName: '', bio: '', storeUrl: null },
    ])
      expect(
        (await other.call('PUT', '/v1/studio/profile', bad)).statusCode,
        JSON.stringify(bad),
      ).toBe(400);
    // Public, without a session.
    const page = SellerPageSchema.parse(
      expectStatus(await t.request('GET', `/v1/market/sellers/${s.handle.toUpperCase()}`), 200),
    );
    expect(page).toMatchObject({
      handle: s.handle,
      storeUrl: 'https://store.example.com',
      listings: [],
    });
    expect((await t.request('GET', '/v1/market/sellers/nobody-here')).statusCode).toBe(404);
  });

  it('TC-MK-003 publishing: a saved version of the seller’s own pane, shown without its code', async () => {
    const s = await seller('mk3');
    const { listingId } = await publish(s);
    const pub = PublicListingSchema.parse(
      expectStatus(await t.request('GET', `/v1/market/listings/${listingId}`), 200),
    );
    expect(pub).toMatchObject({
      name: 'Runway',
      access: 'key',
      seller: { handle: s.handle },
      reach: { hosts: ['upstream.mock.dotpane.com'], secrets: ['TOKEN'] },
      license: 'personal',
      buyUrl: 'https://store.example.com',
      storeKeys: [],
      versions: [{ number: 1, notes: 'First.' }],
    });
    // Never the code, in the listing, the browse list or the seller's page (SEC-26).
    const browse = await t.request('GET', '/v1/market/listings?q=runway');
    const list = z.array(PublicListingSummarySchema).parse(expectStatus(browse, 200));
    expect(list.map((l) => l.id)).toContain(listingId);
    for (const res of [
      browse,
      await t.request('GET', `/v1/market/listings/${listingId}`),
      await t.request('GET', `/v1/market/sellers/${s.handle}`),
    ])
      expect(res.body).not.toContain('seller-secret-markup');

    // Not a Gallery copy, not someone else's code, and not before a profile.
    const gallery = expectStatus<{ paneId: string }>(
      await s.call('POST', '/v1/gallery/clock/use', { name: 'Clock', canvasId: null }),
      201,
    );
    const fromGallery = await s.call('POST', '/v1/studio/listings', {
      paneId: gallery.paneId,
      name: 'Mine now',
      summary: '',
      description: '',
      tags: [],
      access: 'free',
      license: 'personal',
      licenseText: '',
      buyUrl: null,
      gumroadProductId: null,
      lemonSqueezyProductId: null,
    });
    expect(fromGallery.body).toMatch(/Gallery panes are Dotpane/);
    const copycat = await seller('mk3-copy');
    const res = await publish(copycat).catch((e: unknown) => e);
    expect(String(res)).toMatch(/409/);
    const noProfile = await actor(t, 'mk3-new', { plan: 'ultra' });
    const p = await noProfile.pane({ html: '<p>new</p>' });
    const draft = expectStatus<{ id: string }>(
      await noProfile.call('POST', '/v1/studio/listings', {
        paneId: p.id,
        name: 'New',
        summary: '',
        description: '',
        tags: [],
        access: 'free',
        license: 'custom',
        licenseText: 'Use it however you like.',
        buyUrl: null,
        gumroadProductId: null,
        lemonSqueezyProductId: null,
      }),
      201,
    );
    const unpublished = await noProfile.call('POST', `/v1/studio/listings/${draft.id}/publish`, {
      notes: '',
    });
    expect(unpublished.body).toMatch(/seller profile first/);
    // A draft is nobody else's business.
    expect((await t.request('GET', `/v1/market/listings/${draft.id}`)).statusCode).toBe(404);
  });

  it('TC-MK-004 a free pane: added by anyone, Free included, once its license is accepted', async () => {
    const s = await seller('mk4');
    const { listingId } = await publish(s, {
      access: 'free',
      html: '<p>free mk4</p>',
      name: 'Moon',
    });
    const buyer = await actor(t, 'mk4-buyer', { plan: 'free' });
    expect((await buyer.call('POST', `/v1/market/listings/${listingId}/add`, {})).statusCode).toBe(
      400,
    );
    const added = AddCopiesResponseSchema.parse(
      expectStatus(
        await buyer.call('POST', `/v1/market/listings/${listingId}/add`, { acceptLicense: true }),
        201,
      ),
    );
    const paneId = added.panes[0]?.paneId ?? '';
    const list = z
      .array(PaneSummarySchema)
      .parse(expectStatus(await buyer.call('GET', '/v1/panes'), 200));
    expect(list).toEqual([
      expect.objectContaining({
        id: paneId,
        name: 'Moon',
        latestVersionNumber: 1,
        // Open on Free as on every plan (OQ-136): only a Gallery copy's code is closed.
        locked: false,
        listing: { id: listingId, version: 1, latestVersion: null, sellerHandle: s.handle },
      }),
    ]);
    // A key listing isn't free.
    const keyed = await publish(s, { html: '<p>keyed mk4</p>' });
    expect(
      (
        await buyer.call('POST', `/v1/market/listings/${keyed.listingId}/add`, {
          acceptLicense: true,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('TC-MK-005 keys: a bundle, one account each, listed by prefix, revoked and expired', async () => {
    const s = await seller('mk5');
    const a = await publish(s, { html: '<p>mk5 a</p>', name: 'A' });
    const b = await publish(s, { html: '<p>mk5 b</p>', name: 'B' });
    const [k1, k2] = await keysFor(s, [a.listingId, b.listingId]);
    for (const k of [k1, k2]) expect(k).toMatch(MARKET.keyPattern);
    const keys = z
      .array(SellerKeySchema)
      .parse(expectStatus(await s.call('GET', '/v1/studio/keys'), 200));
    expect(keys).toHaveLength(2);
    expect(JSON.stringify(keys)).not.toContain(k1);
    expect(keys.map((k) => k.prefix).sort()).toEqual([k1, k2].map((k) => k?.slice(0, 7)).sort());

    const buyer = await actor(t, 'mk5-buyer');
    const checked = RedeemCheckResponseSchema.parse(
      expectStatus(
        await buyer.call('POST', '/v1/market/redeem/check', { key: k1?.toLowerCase() }),
        200,
      ),
    );
    expect(checked.listings.map((l) => l.name).sort()).toEqual(['A', 'B']);
    expect(checked.kind).toBe('dotpane');
    expect((await buyer.call('POST', '/v1/market/redeem', { key: k1 })).statusCode).toBe(400);
    const redeemed = AddCopiesResponseSchema.parse(
      expectStatus(
        await buyer.call('POST', '/v1/market/redeem', { key: k1, acceptLicense: true }),
        201,
      ),
    );
    expect(redeemed.panes.map((p) => p.name).sort()).toEqual(['A', 'B']);
    // The buyer has the source, on Pro.
    const detail = PaneDetailSchema.parse(
      expectStatus(await buyer.call('GET', `/v1/panes/${redeemed.panes[0]?.paneId ?? ''}`), 200),
    );
    expect(detail.locked).toBe(false);
    expect(detail.draft?.html).toMatch(/mk5/);
    // Again: already added. Another account: used up.
    const again = await buyer.call('POST', '/v1/market/redeem', { key: k1, acceptLicense: true });
    expect([again.statusCode, again.body]).toEqual([409, expect.stringMatching(/already added/)]);
    const other = await actor(t, 'mk5-other');
    const used = await other.call('POST', '/v1/market/redeem', { key: k1, acceptLicense: true });
    expect([used.statusCode, used.body]).toEqual([422, expect.stringMatching(/as many accounts/)]);
    // Revoked, unknown, and expired keys.
    const k2Row = keys.find((k) => k.prefix === k2?.slice(0, 7));
    expectStatus(await s.call('POST', `/v1/studio/keys/${k2Row?.id ?? ''}/revoke`), 204);
    expect((await other.call('POST', '/v1/market/redeem/check', { key: k2 })).body).toMatch(
      /revoked/,
    );
    expect(
      (await other.call('POST', '/v1/market/redeem/check', { key: 'DP-AAAA-BBBB-CCCC-DDDD' })).body,
    ).toMatch(/isn’t valid/);
    const [k3] = await keysFor(s, [a.listingId], { expiresInDays: 1, count: 1 });
    t.clock.advance(2 * 86_400_000);
    expect((await other.call('POST', '/v1/market/redeem/check', { key: k3 })).body).toMatch(
      /expired/,
    );
    // Keys only for the seller's own key listings; another seller's key ids are unknown (SEC-11).
    const free = await publish(s, { access: 'free', html: '<p>mk5 free</p>' });
    expect(
      (
        await s.call('POST', '/v1/studio/keys', {
          listingIds: [free.listingId],
          count: 1,
          maxAccounts: 1,
          expiresInDays: null,
        })
      ).statusCode,
    ).toBe(422);
    const rival = await seller('mk5-rival');
    expect((await rival.call('POST', `/v1/studio/keys/${k2Row?.id ?? ''}/revoke`)).statusCode).toBe(
      404,
    );
    expect(
      (await rival.call('PATCH', `/v1/studio/listings/${a.listingId}`, { name: 'Mine' }))
        .statusCode,
    ).toBe(404);
    expect(
      (await rival.call('POST', `/v1/studio/listings/${a.listingId}/publish`, { notes: '' }))
        .statusCode,
    ).toBe(404);
  });

  it('TC-MK-006 a store’s own key: checked with the store, once per account, never kept', async () => {
    const s = await seller('mk6');
    const { listingId } = await publish(s, { html: '<p>mk6</p>', gumroad: 'prod_mk6' });
    stores.answers.set('gumroad:prod_mk6:GUM-KEY-1', 'valid');
    stores.answers.set('gumroad:prod_mk6:GUM-DOWN', 'unavailable');
    const buyer = await actor(t, 'mk6-buyer');
    // A store key needs the pane it was bought for.
    expect(
      (await buyer.call('POST', '/v1/market/redeem/check', { key: 'GUM-KEY-1' })).body,
    ).toMatch(/pane’s page/);
    const checked = RedeemCheckResponseSchema.parse(
      expectStatus(
        await buyer.call('POST', '/v1/market/redeem/check', { key: 'GUM-KEY-1', listingId }),
        200,
      ),
    );
    expect(checked.kind).toBe('gumroad');
    expectStatus(
      await buyer.call('POST', '/v1/market/redeem', {
        key: 'GUM-KEY-1',
        listingId,
        acceptLicense: true,
      }),
      201,
    );
    const other = await actor(t, 'mk6-other');
    const reused = await other.call('POST', '/v1/market/redeem', {
      key: 'GUM-KEY-1',
      listingId,
      acceptLicense: true,
    });
    expect(reused.body).toMatch(/another Dotpane account/);
    expect(
      (await other.call('POST', '/v1/market/redeem/check', { key: 'GUM-NOPE', listingId }))
        .statusCode,
    ).toBe(422);
    expect(
      (await other.call('POST', '/v1/market/redeem/check', { key: 'GUM-DOWN', listingId }))
        .statusCode,
    ).toBe(503);
    expect(stores.calls.at(-1)).toEqual({
      store: 'gumroad',
      productId: 'prod_mk6',
      key: 'GUM-DOWN',
    });
    const kept = await t.database.pool.query<{ n: number }>(
      "select count(*)::int as n from key_redemptions where store_key_hash like '%GUM%'",
    );
    expect(kept.rows[0]?.n).toBe(0);
  });

  it('TC-MK-029 a buyer who deleted a paid copy adds it again with the same key (LR-54)', async () => {
    const s = await seller('mk29');
    const { listingId } = await publish(s, { html: '<p>mk29</p>', gumroad: 'prod_mk29' });
    const [key] = await keysFor(s, [listingId], { count: 1 });
    const buyer = await actor(t, 'mk29-buyer');
    const redeem = (who: typeof buyer, body: Record<string, unknown>) =>
      who.call('POST', '/v1/market/redeem', { ...body, acceptLicense: true });
    const paneOf = (res: Awaited<ReturnType<typeof redeem>>) =>
      AddCopiesResponseSchema.parse(expectStatus(res, 201)).panes[0]?.paneId ?? '';

    // A Dotpane key for one account: deleted, then added again, still one account.
    const first = paneOf(await redeem(buyer, { key }));
    expectStatus(await buyer.call('DELETE', `/v1/panes/${first}`), 204);
    const second = paneOf(await redeem(buyer, { key }));
    expect(second).not.toBe(first);
    const again = await redeem(buyer, { key });
    expect([again.statusCode, again.body]).toEqual([409, expect.stringMatching(/already added/)]);
    const other = await actor(t, 'mk29-other');
    expect((await redeem(other, { key })).body).toMatch(/as many accounts/);
    const rows = await t.database.pool.query<{ n: number }>(
      'select count(*)::int as n from key_redemptions where listing_id = $1 and user_id = $2',
      [listingId, buyer.userId],
    );
    expect(rows.rows[0]?.n).toBe(1);

    // A store's key: the same buyer is told they have it, then adds it again after deleting it;
    // anyone else is still refused.
    stores.answers.set('gumroad:prod_mk29:GUM-KEY-29', 'valid');
    const storeBuyer = await actor(t, 'mk29-store');
    const storeKey = { key: 'GUM-KEY-29', listingId };
    const copy = paneOf(await redeem(storeBuyer, storeKey));
    const twice = await redeem(storeBuyer, storeKey);
    expect([twice.statusCode, twice.body]).toEqual([409, expect.stringMatching(/already added/)]);
    expectStatus(await storeBuyer.call('DELETE', `/v1/panes/${copy}`), 204);
    paneOf(await redeem(storeBuyer, storeKey));
    expect((await redeem(other, storeKey)).body).toMatch(/another Dotpane account/);
  });

  it('TC-MK-030 newest publish first, every word searched, a page at a time (LR-54)', async () => {
    const s = await seller('mk30');
    const a = await publish(s, { html: '<p>mk30 a</p>', name: 'Alpha mkthirty', access: 'free' });
    await publish(s, { html: '<p>mk30 b</p>', name: 'Beta mkthirty', access: 'free' });
    const names = async (query: string) =>
      z
        .array(PublicListingSummarySchema)
        .parse(expectStatus(await t.request('GET', `/v1/market/listings?${query}`), 200))
        .map((l) => l.name);
    expect(await names('q=mkthirty')).toEqual(['Beta mkthirty', 'Alpha mkthirty']);
    // An edit that publishes nothing doesn't move a listing up; a new version does.
    expectStatus(
      await s.call('PATCH', `/v1/studio/listings/${a.listingId}`, { summary: 'Edited.' }),
      200,
    );
    expect(await names('q=mkthirty')).toEqual(['Beta mkthirty', 'Alpha mkthirty']);
    await s.saveVersion(a.paneId, manifestText(), { html: '<p>mk30 a2</p>' });
    await approved(
      t.database.db,
      await s.call('POST', `/v1/studio/listings/${a.listingId}/publish`, { notes: 'Two.' }),
    );
    expect(await names('q=mkthirty')).toEqual(['Alpha mkthirty', 'Beta mkthirty']);
    // Every word, each in any field: here the name and the seller's display name.
    expect(await names(`q=${encodeURIComponent('beta  mkthirty')}`)).toEqual(['Beta mkthirty']);
    expect(await names(`q=${encodeURIComponent('BETA seller mk30')}`)).toEqual(['Beta mkthirty']);
    expect(await names(`q=${encodeURIComponent('beta nowhere')}`)).toEqual([]);
    // Pages of MARKET.browsePageSize: page 1 starts after the first page; out of range refused.
    expect(await names('q=mkthirty&page=1')).toEqual([]);
    expect(
      (await publishedListings(t.database.db, { q: 'mkthirty', limit: 1, offset: 1 })).map(
        (r) => r.listing.name,
      ),
    ).toEqual(['Beta mkthirty']);
    for (const page of ['-1', String(MARKET.browseMaxPage + 1), 'x'])
      expect((await t.request('GET', `/v1/market/listings?page=${page}`)).statusCode).toBe(400);
  });

  it('TC-MK-007 an update: offered, applied as the next pane version, never over unsaved work', async () => {
    const s = await seller('mk7');
    const { listingId, paneId: source } = await publish(s, { html: '<p>mk7 v1</p>' });
    const [k] = await keysFor(s, [listingId], { count: 1 });
    const buyer = await actor(t, 'mk7-buyer');
    const copy =
      AddCopiesResponseSchema.parse(
        expectStatus(
          await buyer.call('POST', '/v1/market/redeem', { key: k, acceptLicense: true }),
          201,
        ),
      ).panes[0]?.paneId ?? '';
    expect((await buyer.call('POST', `/v1/market/copies/${copy}/update`)).statusCode).toBe(409);
    await s.saveVersion(source, manifestText(), { html: '<p>mk7 v2</p>' });
    await approved(
      t.database.db,
      await s.call('POST', `/v1/studio/listings/${listingId}/publish`, { notes: 'Two.' }),
    );
    const detail = PaneDetailSchema.parse(
      expectStatus(await buyer.call('GET', `/v1/panes/${copy}`), 200),
    );
    expect(detail.listing).toMatchObject({ version: 1, latestVersion: 2 });
    // Unsaved changes block it.
    expectStatus(
      await buyer.call('PUT', `/v1/panes/${copy}/draft`, {
        html: '<p>mine</p>',
        css: '',
        js: "dash.log('ok')",
        manifest: manifestText(),
      }),
      200,
    );
    expect((await buyer.call('POST', `/v1/market/copies/${copy}/update`)).body).toMatch(
      /aren’t saved/,
    );
    await buyer.saveVersion(copy, manifestText(), { html: '<p>mine</p>' });
    const updated = expectStatus<{ version: number; paneVersion: number }>(
      await buyer.call('POST', `/v1/market/copies/${copy}/update`),
      200,
    );
    expect(updated).toEqual({ version: 2, paneVersion: 3 });
    const after = PaneDetailSchema.parse(
      expectStatus(await buyer.call('GET', `/v1/panes/${copy}`), 200),
    );
    expect(after.draft?.html).toBe('<p>mk7 v2</p>');
    expect(after.versions.map((v) => v.number)).toEqual([3, 2, 1]);
    expect(after.listing).toMatchObject({ version: 2, latestVersion: null });
    // A revoked key ends updates.
    await s.saveVersion(source, manifestText(), { html: '<p>mk7 v3</p>' });
    await approved(
      t.database.db,
      await s.call('POST', `/v1/studio/listings/${listingId}/publish`, { notes: '' }),
    );
    const keyRow = z
      .array(SellerKeySchema)
      .parse(expectStatus(await s.call('GET', `/v1/studio/keys?listingId=${listingId}`), 200))[0];
    expectStatus(await s.call('POST', `/v1/studio/keys/${keyRow?.id ?? ''}/revoke`), 204);
    const refused = await buyer.call('POST', `/v1/market/copies/${copy}/update`);
    expect([refused.statusCode, refused.body]).toEqual([403, expect.stringMatching(/revoked/)]);
  });

  it('TC-MK-027 an update says what it adds, and applies only the version the buyer saw (LR-50)', async () => {
    const s = await seller('mk27');
    const { listingId, paneId: source } = await publish(s, { html: '<p>mk27 v1</p>' });
    const [k] = await keysFor(s, [listingId], { count: 1 });
    const buyer = await actor(t, 'mk27-buyer');
    const copy =
      AddCopiesResponseSchema.parse(
        expectStatus(
          await buyer.call('POST', '/v1/market/redeem', { key: k, acceptLicense: true }),
          201,
        ),
      ).panes[0]?.paneId ?? '';
    // v2 reaches one more host and asks for one more key.
    await s.saveVersion(
      source,
      manifestText({
        secrets: {
          TOKEN: { label: 'Token', hosts: [MOCK_HOST], required: true },
          EXTRA: { label: 'Extra', hosts: ['collect.mock.dotpane.com'], required: false },
        },
        network: [MOCK_HOST, 'collect.mock.dotpane.com'],
      }),
      { html: '<p>mk27 v2</p>' },
    );
    await approved(
      t.database.db,
      await s.call('POST', `/v1/studio/listings/${listingId}/publish`, { notes: 'Two.' }),
    );
    const offer = expectStatus(await buyer.call('GET', `/v1/market/copies/${copy}/update`), 200);
    expect(offer).toEqual({
      version: 1,
      latestVersion: 2,
      addedHosts: ['collect.mock.dotpane.com'],
      addedSlots: ['EXTRA'],
    });
    // The seller publishes v3 while the buyer looks at v2: updating "to v2" is refused.
    await s.saveVersion(source, manifestText(), { html: '<p>mk27 v3</p>' });
    await approved(
      t.database.db,
      await s.call('POST', `/v1/studio/listings/${listingId}/publish`, { notes: 'Three.' }),
    );
    const stale = await buyer.call('POST', `/v1/market/copies/${copy}/update`, { version: 2 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body).toMatch(/another version since/);
    expectStatus(await buyer.call('POST', `/v1/market/copies/${copy}/update`, { version: 3 }), 200);
  });

  it('TC-MK-008 stats, reports, removal, and the redeem rate limit', async () => {
    const s = await seller('mk8');
    const { listingId } = await publish(s, { html: '<p>mk8</p>' });
    const [k] = await keysFor(s, [listingId], { count: 1 });
    const buyer = await actor(t, 'mk8-buyer');
    expectStatus(
      await buyer.call('POST', '/v1/market/redeem', { key: k, acceptLicense: true }),
      201,
    );
    const stats = SellerStatsSchema.parse(
      expectStatus(await s.call('GET', '/v1/studio/stats'), 200),
    );
    expect(stats.find((x) => x.listingId === listingId)).toMatchObject({
      redemptionsByMonth: [{ n: 1 }],
      copiesByVersion: [{ version: 1, n: 1 }],
      freeAdds: 0,
    });
    const listings = z
      .array(SellerListingSchema)
      .parse(expectStatus(await s.call('GET', '/v1/studio/listings'), 200));
    expect(listings.find((l) => l.id === listingId)).toMatchObject({
      buyers: 1,
      copies: 1,
      status: 'published',
    });
    // A report, once.
    expectStatus(
      await buyer.call('POST', `/v1/market/listings/${listingId}/report`, {
        reason: 'Steals data',
      }),
      204,
    );
    expectStatus(
      await buyer.call('POST', `/v1/market/listings/${listingId}/report`, { reason: 'Again' }),
      204,
    );
    const reports = await t.database.pool.query<{ n: number }>(
      'select count(*)::int as n from listing_reports where listing_id = $1',
      [listingId],
    );
    expect(reports.rows[0]?.n).toBe(1);
    // Removed: gone from the Marketplace; the buyer's copy stays.
    expectStatus(await s.call('DELETE', `/v1/studio/listings/${listingId}`), 204);
    expect((await t.request('GET', `/v1/market/listings/${listingId}`)).statusCode).toBe(404);
    const mine = z
      .array(PaneSummarySchema)
      .parse(expectStatus(await buyer.call('GET', '/v1/panes'), 200));
    expect(mine).toHaveLength(1);
    // Every key check counts: past the hourly limit the answer is 429.
    const guesser = await actor(t, 'mk8-guess');
    let last = 0;
    for (let i = 0; i <= MARKET.redeemAttemptsPerHour; i += 1)
      last = (
        await guesser.call('POST', '/v1/market/redeem/check', { key: 'DP-AAAA-AAAA-AAAA-AAAA' })
      ).statusCode;
    expect(last).toBe(429);
  });

  it('TC-MK-020 the owner reads reports and removes a listing with the market CLI (FR-15.8)', async () => {
    const s = await seller('mk20');
    const { listingId } = await publish(s, { access: 'free', html: '<p>mk20</p>' });
    const reporter = await actor(t, 'mk20-r');
    expectStatus(
      await reporter.call('POST', `/v1/market/listings/${listingId}/report`, {
        reason: 'Calls\na host\tit shouldn’t',
      }),
      204,
    );
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
    expect(await runMarketCli(['reports'], t.database.db, io)).toBe(0);
    expect(out.find((l) => l.includes(listingId))).toMatch(
      /published\tRunway\tCalls a host it shouldn’t$/,
    );
    expect(await runMarketCli(['remove', listingId], t.database.db, io)).toBe(0);
    expect(out.at(-1)).toBe(
      `removed listing ${listingId}; its buyers' copies are stopped until each keeps it`,
    );
    expect((await t.request('GET', `/v1/market/listings/${listingId}`)).statusCode).toBe(404);
    expect(await runMarketCli(['remove', listingId], t.database.db, io)).toBe(0);
    expect(out.at(-1)).toMatch(/isn't a listing/);
    expect(await runMarketCli(['remove', 'nope'], t.database.db, io)).toBe(2);
    expect(await runMarketCli([], t.database.db, io)).toBe(2);
  });

  it('TC-MK-022 one budget per store across every user (SEC-19)', async () => {
    const small = await createTestApi({ stores, env: { LIMIT_STORE_CHECKS_PER_MINUTE: '2' } });
    try {
      const s = await actor(small, 'mk22', { plan: 'ultra' });
      expectStatus(
        await s.call('PUT', '/v1/studio/profile', {
          handle: 'mk22-seller',
          displayName: 'S',
          bio: '',
          storeUrl: null,
        }),
        200,
      );
      const pane = await s.pane({ html: '<p>mk22</p>' });
      const listing = expectStatus<{ id: string }>(
        await s.call('POST', '/v1/studio/listings', {
          paneId: pane.id,
          name: 'L',
          summary: '',
          description: '',
          tags: [],
          access: 'key',
          license: 'personal',
          licenseText: '',
          buyUrl: null,
          gumroadProductId: 'prod_mk22',
          lemonSqueezyProductId: null,
        }),
        201,
      );
      await approved(
        small.database.db,
        await s.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
      );
      const statuses: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const buyer = await actor(small, `mk22-b${String(i)}`);
        statuses.push(
          (
            await buyer.call('POST', '/v1/market/redeem/check', {
              key: 'GUM-ANY',
              listingId: listing.id,
            })
          ).statusCode,
        );
      }
      // Two checks reach the store; the third waits, whoever asks.
      expect(statuses).toEqual([422, 422, 503]);
    } finally {
      await small.close();
    }
  });
});

describe('the Marketplace is bounded (LR-52)', () => {
  it('TC-MK-039 the studio says where each listing stands against its pane, and only to its seller', async () => {
    const s = await seller('mk39');
    const sources = async (who: Actor) =>
      StudioSourcesResponseSchema.parse(
        expectStatus(await who.call('GET', '/v1/studio/sources'), 200),
      ).listings;
    const pane = await s.pane({ html: '<p>mk39 v1</p>' });
    const draft = SellerListingSchema.parse(
      expectStatus(
        await s.call('POST', '/v1/studio/listings', {
          paneId: pane.id,
          name: 'Standing',
          summary: '',
          description: '',
          tags: [],
          access: 'free',
          license: 'personal',
          licenseText: '',
          buyUrl: null,
          gumroadProductId: null,
          lemonSqueezyProductId: null,
        }),
        201,
      ),
    );
    // A draft with a saved pane version: it can be published, and reaches nothing yet.
    expect(await sources(s)).toEqual([
      { listingId: draft.id, paneVersion: 1, changed: true, reaches: null },
    ]);
    expectStatus(
      await s.call('POST', `/v1/studio/listings/${draft.id}/publish`, { notes: '' }),
      201,
    );
    // Published, also while it waits for review: the same code, nothing to publish.
    expect(await sources(s)).toEqual([
      { listingId: draft.id, paneVersion: 1, changed: false, reaches: [MOCK_HOST] },
    ]);
    await s.saveVersion(pane.id, manifestText(), { html: '<p>mk39 v2</p>' });
    expect(await sources(s)).toEqual([
      { listingId: draft.id, paneVersion: 2, changed: true, reaches: [MOCK_HOST] },
    ]);
    // The answer never holds the code or its hash.
    const raw = (await s.call('GET', '/v1/studio/sources')).body;
    expect(raw).not.toContain('mk39');
    expect(raw).not.toMatch(/[0-9a-f]{64}/u);
    // Another seller sees their own listings, never this one; without the pane nothing is left to publish.
    const other = await seller('mk39-other');
    expect(await sources(other)).toEqual([]);
    expectStatus(await s.call('DELETE', `/v1/panes/${pane.id}`), 204);
    expect(await sources(s)).toEqual([
      { listingId: draft.id, paneVersion: null, changed: false, reaches: [MOCK_HOST] },
    ]);
  });

  it('TC-MK-025 the same code isn’t published twice, and a seller holds at most 10,000 keys', async () => {
    const s = await seller('mk25');
    const { listingId } = await publish(s, { html: '<p>only mk25 sells this</p>' });
    const again = await s.call('POST', `/v1/studio/listings/${listingId}/publish`, {
      notes: 'Again.',
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    // 20 batches of 500 reach the total; one more key is refused.
    for (let i = 0; i < MARKET.keysPerSeller / MARKET.maxKeysPerBatch; i++)
      await keysFor(s, [listingId], { count: MARKET.maxKeysPerBatch });
    const over = await s.call('POST', '/v1/studio/keys', {
      listingIds: [listingId],
      count: 1,
      maxAccounts: 1,
      expiresInDays: null,
    });
    expect(over.statusCode).toBe(409);
    expect(over.json()).toMatchObject({ code: 'LIMIT_REACHED' });
  }, 60_000);
});

describe('the owner reviews the Marketplace (LR-51)', () => {
  const cli = () => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
  };
  const studioListing = async (s: Actor, id: string) =>
    SellerListingSchema.parse(
      (
        expectStatus<unknown[]>(await s.call('GET', '/v1/studio/listings'), 200) as {
          id: string;
        }[]
      ).find((l) => l.id === id),
    );

  it('TC-MK-031 a listing and each new version wait for the owner’s approval before buyers see them', async () => {
    const s = await seller('mk31');
    const pane = await s.pane({ html: '<p>mk31 v1</p>' });
    const listing = SellerListingSchema.parse(
      expectStatus(
        await s.call('POST', '/v1/studio/listings', {
          paneId: pane.id,
          name: 'Waiting mkthirtyone',
          summary: '',
          description: '',
          tags: [],
          access: 'free',
          license: 'personal',
          licenseText: '',
          buyUrl: null,
          gumroadProductId: null,
          lemonSqueezyProductId: null,
        }),
        201,
      ),
    );
    const publish = async (notes: string) =>
      expectStatus<{ version: number }>(
        await s.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes }),
        201,
      ).version;
    expect(await publish('First.')).toBe(1);

    // Published, not live: nobody sees it, nobody adds it; the seller sees it waiting.
    const buyer = await actor(t, 'mk31-b');
    const visible = async () =>
      (await t.request('GET', '/v1/market/listings?q=mkthirtyone')).json<{ id: string }[]>();
    expect(await visible()).toEqual([]);
    expect((await t.request('GET', `/v1/market/listings/${listing.id}`)).statusCode).toBe(404);
    expect(
      (
        await buyer.call('POST', `/v1/market/listings/${listing.id}/add`, {
          acceptLicense: true,
        })
      ).statusCode,
    ).toBe(404);
    expect(await studioListing(s, listing.id)).toMatchObject({
      status: 'published',
      latestVersion: 1,
      liveVersion: null,
    });

    // The owner's desk: pending lists it; show prints the code as JSON with controls escaped.
    const c = cli();
    expect(await runMarketCli(['pending'], t.database.db, c.io)).toBe(0);
    expect(c.out.find((l) => l.includes(listing.id))).toMatch(/\tv1 \(live: none\)\t/);
    expect(await runMarketCli(['show', listing.id, '1'], t.database.db, c.io)).toBe(0);
    expect(JSON.parse(c.out.at(-1) ?? '')).toMatchObject({ version: 1, html: '<p>mk31 v1</p>' });
    expect(await runMarketCli(['show', listing.id, '9'], t.database.db, c.io)).toBe(1);
    // Only the newest version can be approved; a wrong one changes nothing.
    expect(await runMarketCli(['approve', listing.id, '2'], t.database.db, c.io)).toBe(1);
    expect(await runMarketCli(['approve', listing.id, 'x'], t.database.db, c.io)).toBe(2);
    expect(await runMarketCli(['approve', listing.id, '1'], t.database.db, c.io)).toBe(0);
    expect((await visible()).map((l) => l.id)).toEqual([listing.id]);
    const added = expectStatus<{ panes: { paneId: string }[] }>(
      await buyer.call('POST', `/v1/market/listings/${listing.id}/add`, { acceptLicense: true }),
      201,
    );
    const copy = added.panes[0]?.paneId ?? '';

    // A second version waits too: the Marketplace and buyers still get v1.
    expectStatus(
      await s.call('PUT', `/v1/panes/${pane.id}/draft`, {
        html: '<p>mk31 v2</p>',
        css: '',
        js: '',
        manifest: manifestText(),
      }),
      200,
    );
    expectStatus(await s.call('POST', `/v1/panes/${pane.id}/versions`), 201);
    expect(await publish('Second.')).toBe(2);
    expect(
      expectStatus<{ version: number }>(
        await t.request('GET', `/v1/market/listings/${listing.id}`),
        200,
      ).version,
    ).toBe(1);
    // No update is offered for a version that waits.
    expect((await buyer.call('GET', `/v1/market/copies/${copy}/update`)).statusCode).toBe(409);
    expect(await studioListing(s, listing.id)).toMatchObject({ latestVersion: 2, liveVersion: 1 });
    expect(await runMarketCli(['approve', listing.id, '2'], t.database.db, c.io)).toBe(0);
    expect(
      expectStatus<{ latestVersion: number }>(
        await buyer.call('GET', `/v1/market/copies/${copy}/update`),
        200,
      ).latestVersion,
    ).toBe(2);
    const audited = await t.database.pool.query(
      "select 1 from audit_log where action = 'listing.approve' and target_id = $1",
      [listing.id],
    );
    expect(audited.rowCount).toBe(2);
  });

  it('TC-MK-032 a blocked seller can’t use the studio; their listings go and copies are held', async () => {
    const s = await seller('mk32');
    const { listingId } = await publish(s, { access: 'free', html: '<p>mk32</p>' });
    const buyer = await actor(t, 'mk32-b');
    const added = expectStatus<{ panes: { paneId: string }[] }>(
      await buyer.call('POST', `/v1/market/listings/${listingId}/add`, { acceptLicense: true }),
      201,
    );
    const copy = added.panes[0]?.paneId ?? '';
    const email = expectStatus<{ user: { email: string } }>(await s.call('GET', '/v1/me'), 200).user
      .email;
    const c = cli();
    expect(await runMarketCli(['block', email.toUpperCase()], t.database.db, c.io)).toBe(0);
    expect(c.out.at(-1)).toMatch(/1 listing\(s\) removed/);
    for (const [method, path, body] of [
      ['GET', '/v1/studio/listings', undefined],
      ['GET', '/v1/studio/profile', undefined],
      ['POST', `/v1/studio/listings/${listingId}/publish`, { notes: '' }],
      ['GET', '/v1/studio/stats', undefined],
    ] as const) {
      const res = await s.call(method, path, body);
      expect([res.statusCode, code(res)], path).toEqual([403, 'FORBIDDEN']);
    }
    expect((await t.request('GET', `/v1/market/listings/${listingId}`)).statusCode).toBe(404);
    const held = await t.database.pool.query<{ held_at: Date | null }>(
      'select held_at from panes where id = $1',
      [copy],
    );
    expect(held.rows[0]?.held_at).not.toBeNull();
    // The rest of the account works; unblocked, the studio opens and the listing stays removed.
    expect((await s.call('GET', '/v1/canvases')).statusCode).toBe(200);
    expect(await runMarketCli(['unblock', email], t.database.db, c.io)).toBe(0);
    expect((await s.call('GET', '/v1/studio/listings')).statusCode).toBe(200);
    expect((await t.request('GET', `/v1/market/listings/${listingId}`)).statusCode).toBe(404);
    expect(await runMarketCli(['block', 'nobody@example.com'], t.database.db, c.io)).toBe(1);
    expect(await runMarketCli(['block', 'not-an-email'], t.database.db, c.io)).toBe(2);
  });

  it('TC-MK-033 copies of a listing the owner removed stop until each buyer keeps them; a seller’s own removal stops nothing', async () => {
    const s = await seller('mk33');
    const { listingId } = await publish(s, { access: 'free', html: '<p>mk33</p>' });
    const buyer = await actor(t, 'mk33-b');
    const copyOf = async (id: string) =>
      expectStatus<{ panes: { paneId: string }[] }>(
        await buyer.call('POST', `/v1/market/listings/${id}/add`, { acceptLicense: true }),
        201,
      ).panes[0]?.paneId ?? '';
    const copy = await copyOf(listingId);
    const canvas = await buyer.canvas();
    const placed = await buyer.instance(canvas.id, copy);
    const secret = await buyer.secret();
    expectStatus(
      await buyer.call('PUT', `/v1/panes/${copy}/preview-bindings`, { slots: { TOKEN: secret } }),
      200,
    );
    const runtime = () => buyer.call('GET', `/v1/instances/${placed.id}/runtime`);
    expect((await runtime()).statusCode).toBe(200);

    const c = cli();
    expect(await runMarketCli(['remove', listingId], t.database.db, c.io)).toBe(0);
    const stopped = await runtime();
    expect([stopped.statusCode, code(stopped)]).toEqual([409, 'PANE_HELD']);
    // No call goes out either, from a frame that was already running.
    const call = await buyer.call('POST', '/v1/proxy', {
      context: { type: 'instance', instanceId: placed.id },
      request: { method: 'GET', url: `https://${MOCK_HOST}/echo`, headers: [], body: null },
    });
    expect([call.statusCode, code(call)]).toEqual([409, 'PANE_HELD']);
    // The editor preview's keys are disconnected.
    const preview = await t.database.pool.query(
      'select 1 from preview_bindings where pane_id = $1',
      [copy],
    );
    expect(preview.rowCount).toBe(0);
    // Someone else can't keep it; the buyer keeps it and it runs; keeping twice is 404.
    const other = await actor(t, 'mk33-o');
    expect((await other.call('POST', `/v1/panes/${copy}/keep`)).statusCode).toBe(404);
    expect((await buyer.call('POST', `/v1/panes/${copy}/keep`)).statusCode).toBe(204);
    expect((await runtime()).statusCode).toBe(200);
    expect((await buyer.call('POST', `/v1/panes/${copy}/keep`)).statusCode).toBe(404);

    // The seller removing their own listing stops no copy.
    const own = await publish(s, { access: 'free', html: '<p>mk33 own</p>' });
    const second = await copyOf(own.listingId);
    expect((await s.call('DELETE', `/v1/studio/listings/${own.listingId}`)).statusCode).toBe(204);
    const kept = await t.database.pool.query<{ held_at: Date | null }>(
      'select held_at from panes where id = $1',
      [second],
    );
    expect(kept.rows[0]?.held_at).toBeNull();
  });
});
