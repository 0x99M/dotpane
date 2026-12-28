// The Marketplace's less travelled paths (FR-15, SEC-26), against real Postgres and Redis: the
// Seller studio's refusals, keys narrowed to one pane, Lemon Squeezy keys, the pane limit, and
// updates of copies that came free, with a store's key or with a key that expires.
import {
  AddCopiesResponseSchema,
  CopyUpdateOfferSchema,
  LICENSE_TEXT,
  MARKET,
  PaneDetailSchema,
  PublicListingSchema,
  RedeemCheckResponseSchema,
  SellerListingSchema,
} from '@dotpane/shared';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakeStores } from '../testing/fake-stores.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import {
  approved,
  type Actor,
  actor,
  countRows,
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
const unique = () => String(Date.now()).slice(-6);

async function seller(label: string) {
  const s = await actor(t, label, { plan: 'ultra' });
  const handle = `${label}-${unique()}`;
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

const listingBody = (paneId: string, over: Record<string, unknown> = {}) => ({
  paneId,
  name: 'Tides',
  summary: 'High and low water.',
  description: 'For the harbour.',
  tags: ['sea'],
  access: 'key',
  license: 'personal',
  licenseText: '',
  buyUrl: null,
  gumroadProductId: null,
  lemonSqueezyProductId: null,
  ...over,
});

async function publish(s: Actor, html: string, over: Record<string, unknown> = {}) {
  const pane = await s.pane({ html });
  const listing = SellerListingSchema.parse(
    expectStatus(await s.call('POST', '/v1/studio/listings', listingBody(pane.id, over)), 201),
  );
  await approved(
    t.database.db,
    await s.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: 'First.' }),
  );
  return { paneId: pane.id, listingId: listing.id };
}

async function republish(s: Actor, source: string, listingId: string, html: string) {
  await s.saveVersion(source, manifestText(), { html });
  await approved(
    t.database.db,
    await s.call('POST', `/v1/studio/listings/${listingId}/publish`, { notes: 'Next.' }),
  );
}

async function keyFor(s: Actor, listingIds: string[], extra: Record<string, unknown> = {}) {
  const { keys } = expectStatus<{ keys: string[] }>(
    await s.call('POST', '/v1/studio/keys', {
      listingIds,
      count: 1,
      maxAccounts: 1,
      expiresInDays: null,
      ...extra,
    }),
    201,
  );
  return keys[0] ?? '';
}

async function redeem(buyer: Actor, body: Record<string, unknown>) {
  return AddCopiesResponseSchema.parse(
    expectStatus(
      await buyer.call('POST', '/v1/market/redeem', { acceptLicense: true, ...body }),
      201,
    ),
  ).panes;
}

describe('the Seller studio refuses what it can’t sell (FR-15.1–15.3)', () => {
  it('a link typed with an upper-case HTTPS scheme is saved, not refused with a 500', async () => {
    const s = await actor(t, 'upper', { plan: 'ultra' });
    const profile = expectStatus<{ storeUrl: string }>(
      await s.call('PUT', '/v1/studio/profile', {
        handle: `upper-${unique()}`,
        displayName: 'Seller upper',
        bio: '',
        storeUrl: 'HTTPS://store.example.com/me',
      }),
      200,
    );
    expect(profile.storeUrl).toBe('https://store.example.com/me');
    const pane = await s.pane({ html: '<p>upper</p>' });
    const listing = SellerListingSchema.parse(
      expectStatus(
        await s.call(
          'POST',
          '/v1/studio/listings',
          listingBody(pane.id, { buyUrl: 'Https://buy.example.com/tides' }),
        ),
        201,
      ),
    );
    expect(listing.buyUrl).toBe('https://buy.example.com/tides');
  });

  it('reads back the seller’s own profile once it is saved', async () => {
    const s = await seller('ed-prof');
    expect(expectStatus(await s.call('GET', '/v1/studio/profile'), 200)).toEqual({
      profile: {
        handle: s.handle,
        displayName: 'Seller ed-prof',
        bio: 'I make panes.',
        storeUrl: 'https://store.example.com',
      },
    });
  });

  it('a listing needs a pane of the seller’s with a saved version', async () => {
    const s = await seller('ed-src');
    const unknown = await s.call('POST', '/v1/studio/listings', listingBody(uuidv7()));
    expect([unknown.statusCode, code(unknown)]).toEqual([404, 'NOT_FOUND']);
    const other = await actor(t, 'ed-src-other', { plan: 'ultra' });
    const theirs = await other.pane({ html: '<p>not yours</p>' });
    expect((await s.call('POST', '/v1/studio/listings', listingBody(theirs.id))).statusCode).toBe(
      404,
    );
    const unsaved = await s.pane({ html: '<p>draft only</p>', version: false });
    const res = await s.call('POST', '/v1/studio/listings', listingBody(unsaved.id));
    expect([res.statusCode, code(res)]).toEqual([409, 'VALIDATION_FAILED']);
    expect(res.body).toMatch(/Save a version of the pane first/);
    expect(expectStatus(await s.call('GET', '/v1/studio/listings'), 200)).toEqual([]);
  });

  it('a copy of the seller’s own listing is theirs to list again', async () => {
    const s = await seller('ed-own');
    const { listingId } = await publish(s, '<p>ed-own original</p>', { access: 'free' });
    const copy =
      AddCopiesResponseSchema.parse(
        expectStatus(
          await s.call('POST', `/v1/market/listings/${listingId}/add`, { acceptLicense: true }),
          201,
        ),
      ).panes[0]?.paneId ?? '';
    const again = SellerListingSchema.parse(
      expectStatus(
        await s.call('POST', '/v1/studio/listings', listingBody(copy, { name: 'Tides again' })),
        201,
      ),
    );
    expect(again).toMatchObject({ paneId: copy, name: 'Tides again', status: 'draft' });
  });

  it('a seller holds at most 25 listings', async () => {
    const s = await seller('ed-many');
    const pane = await s.pane({ html: '<p>ed-many</p>' });
    for (let i = 0; i < MARKET.maxListings; i++)
      expectStatus(
        await s.call(
          'POST',
          '/v1/studio/listings',
          listingBody(pane.id, { name: `L${String(i)}` }),
        ),
        201,
      );
    const over = await s.call('POST', '/v1/studio/listings', listingBody(pane.id));
    expect([over.statusCode, code(over)]).toEqual([409, 'LIMIT_REACHED']);
    expect(over.body).toContain(`up to ${String(MARKET.maxListings)} listings`);
    expect(await countRows(t, 'listings', 'seller_id = $1', [s.userId])).toBe(MARKET.maxListings);
  });

  it('an edit can move a listing to another pane, and a custom license needs its text', async () => {
    const s = await seller('ed-edit');
    const first = await s.pane({ html: '<p>ed-edit one</p>' });
    const second = await s.pane({ html: '<p>ed-edit two</p>' });
    const listing = SellerListingSchema.parse(
      expectStatus(await s.call('POST', '/v1/studio/listings', listingBody(first.id)), 201),
    );
    const url = `/v1/studio/listings/${listing.id}`;
    const moved = SellerListingSchema.parse(
      expectStatus(await s.call('PATCH', url, { paneId: second.id }), 200),
    );
    expect(moved).toMatchObject({ paneId: second.id, name: 'Tides' });
    // Not to a pane that can't be sold.
    const unsaved = await s.pane({ version: false });
    const refused = await s.call('PATCH', url, { paneId: unsaved.id });
    expect([refused.statusCode, refused.body]).toEqual([
      409,
      expect.stringMatching(/Save a version/),
    ]);
    // Custom, with no text from this edit or before it.
    const bare = await s.call('PATCH', url, { license: 'custom' });
    expect([bare.statusCode, code(bare)]).toEqual([422, 'VALIDATION_FAILED']);
    expect(bare.json()).toMatchObject({ errors: [{ path: 'licenseText' }] });
    const custom = SellerListingSchema.parse(
      expectStatus(
        await s.call('PATCH', url, { license: 'custom', licenseText: 'Harbour use only.' }),
        200,
      ),
    );
    expect(custom).toMatchObject({ license: 'custom', licenseText: 'Harbour use only.' });
    // Clearing the text of a custom license is the same mistake.
    expect((await s.call('PATCH', url, { licenseText: '' })).statusCode).toBe(422);
    const kept = SellerListingSchema.array().parse(
      expectStatus(await s.call('GET', '/v1/studio/listings'), 200),
    );
    expect(kept[0]).toMatchObject({
      paneId: second.id,
      license: 'custom',
      licenseText: 'Harbour use only.',
    });
  });

  it('a listing whose pane was deleted can’t be published until it has one again', async () => {
    const s = await seller('ed-gone');
    const pane = await s.pane({ html: '<p>ed-gone</p>' });
    const listing = SellerListingSchema.parse(
      expectStatus(await s.call('POST', '/v1/studio/listings', listingBody(pane.id)), 201),
    );
    expectStatus(await s.call('DELETE', `/v1/panes/${pane.id}`), 204);
    const res = await s.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' });
    expect([res.statusCode, code(res)]).toEqual([409, 'VALIDATION_FAILED']);
    expect(res.body).toMatch(/Choose the pane to publish/);
    expect(await countRows(t, 'listing_versions', 'listing_id = $1', [listing.id])).toBe(0);
  });
});

describe('removing a listing (FR-15.8, SEC-11)', () => {
  it('only the seller removes their listing; anyone else, or an unknown id, gets 404', async () => {
    const s = await seller('ed-rm');
    const { listingId } = await publish(s, '<p>ed-rm</p>', { access: 'free' });
    const rival = await seller('ed-rm-rival');
    for (const id of [listingId, uuidv7()]) {
      const res = await rival.call('DELETE', `/v1/studio/listings/${id}`);
      expect([res.statusCode, code(res)], id).toEqual([404, 'NOT_FOUND']);
    }
    expect((await t.request('GET', `/v1/market/listings/${listingId}`)).statusCode).toBe(200);
  });
});

describe('public reads (FR-15, SEC-26)', () => {
  it('a custom license is shown in the seller’s words, a standard one in Dotpane’s', async () => {
    const s = await seller('ed-lic');
    const custom = await publish(s, '<p>ed-lic custom</p>', {
      access: 'free',
      license: 'custom',
      licenseText: 'Harbour use only.',
    });
    const standard = await publish(s, '<p>ed-lic standard</p>', { license: 'commercial' });
    const read = async (id: string) =>
      PublicListingSchema.parse(
        expectStatus(await t.request('GET', `/v1/market/listings/${id}`), 200),
      );
    expect(await read(custom.listingId)).toMatchObject({
      license: 'custom',
      licenseText: 'Harbour use only.',
    });
    expect(await read(standard.listingId)).toMatchObject({
      license: 'commercial',
      licenseText: LICENSE_TEXT.commercial,
    });
  });

  it('readers without an address share one budget, apart from everyone else’s', async () => {
    const noAddress = { remoteAddress: 'not-an-address' };
    let last = 0;
    for (let i = 0; i <= MARKET.publicReadsPerMinute; i++) {
      last = (await t.request('GET', '/v1/market/listings', noAddress)).statusCode;
      if (last === 429) break;
    }
    expect(last).toBe(429);
    expect((await t.request('GET', '/v1/market/listings')).statusCode).toBe(200);
  });
});

describe('reports (FR-15.8)', () => {
  it('a report on a listing that isn’t published is 404 and writes nothing', async () => {
    const buyer = await actor(t, 'ed-rep');
    const missing = uuidv7();
    const res = await buyer.call('POST', `/v1/market/listings/${missing}/report`, {
      reason: 'Not there',
    });
    expect([res.statusCode, code(res)]).toEqual([404, 'NOT_FOUND']);
    expect(await countRows(t, 'listing_reports', 'listing_id = $1', [missing])).toBe(0);
  });
});

describe('keys and the pane they are for (FR-15.5, FR-15.6)', () => {
  it('a Dotpane key opens only the pane it is entered on, and none it wasn’t made for', async () => {
    const s = await seller('ed-one');
    const a = await publish(s, '<p>ed-one a</p>', { name: 'A' });
    const b = await publish(s, '<p>ed-one b</p>', { name: 'B' });
    const c = await publish(s, '<p>ed-one c</p>', { name: 'C' });
    const key = await keyFor(s, [a.listingId, b.listingId]);
    const buyer = await actor(t, 'ed-one-buyer');
    const checked = RedeemCheckResponseSchema.parse(
      expectStatus(
        await buyer.call('POST', '/v1/market/redeem/check', { key, listingId: b.listingId }),
        200,
      ),
    );
    expect(checked.listings.map((l) => l.name)).toEqual(['B']);
    const wrong = await buyer.call('POST', '/v1/market/redeem/check', {
      key,
      listingId: c.listingId,
    });
    expect([wrong.statusCode, wrong.body]).toEqual([
      422,
      expect.stringMatching(/isn’t valid for this pane/),
    ]);
    const added = await redeem(buyer, { key, listingId: a.listingId });
    expect(added.map((p) => p.name)).toEqual(['A']);
    expect(await countRows(t, 'panes', 'user_id = $1', [buyer.userId])).toBe(1);
    // Once its panes are gone from the Marketplace, the key opens nothing.
    for (const l of [a, b])
      expectStatus(await s.call('DELETE', `/v1/studio/listings/${l.listingId}`), 204);
    const gone = await buyer.call('POST', '/v1/market/redeem/check', { key });
    expect([gone.statusCode, gone.body]).toEqual([
      422,
      expect.stringMatching(/isn’t valid for this pane/),
    ]);
  });

  it('a store’s key is only for a key listing that exists', async () => {
    const s = await seller('ed-404');
    const free = await publish(s, '<p>ed-404 free</p>', { access: 'free' });
    const buyer = await actor(t, 'ed-404-buyer');
    for (const listingId of [free.listingId, uuidv7()]) {
      const res = await buyer.call('POST', '/v1/market/redeem/check', {
        key: 'STORE-KEY-404',
        listingId,
      });
      expect([res.statusCode, code(res)], listingId).toEqual([404, 'NOT_FOUND']);
    }
    expect(stores.calls.filter((c) => c.key === 'STORE-KEY-404')).toEqual([]);
  });

  it('a Lemon Squeezy key is checked with Lemon Squeezy, and a copy it adds takes updates', async () => {
    const s = await seller('ed-lsq');
    const { listingId, paneId: source } = await publish(s, '<p>ed-lsq v1</p>', {
      lemonSqueezyProductId: 'lsq_ed',
    });
    const pub = PublicListingSchema.parse(
      expectStatus(await t.request('GET', `/v1/market/listings/${listingId}`), 200),
    );
    expect(pub.storeKeys).toEqual(['lemonsqueezy']);
    stores.answers.set('lemonsqueezy:lsq_ed:LSQ-ED-KEY', 'valid');
    const buyer = await actor(t, 'ed-lsq-buyer');
    const checked = RedeemCheckResponseSchema.parse(
      expectStatus(
        await buyer.call('POST', '/v1/market/redeem/check', { key: 'LSQ-ED-KEY', listingId }),
        200,
      ),
    );
    expect(checked).toMatchObject({ kind: 'lemonsqueezy', expiresAt: null });
    expect(stores.calls.filter((c) => c.key === 'LSQ-ED-KEY').map((c) => c.store)).toEqual([
      'lemonsqueezy',
    ]);
    const copy = (await redeem(buyer, { key: 'LSQ-ED-KEY', listingId }))[0]?.paneId ?? '';
    // A store's key has no expiry or revocation on Dotpane's side: updates keep coming.
    await republish(s, source, listingId, '<p>ed-lsq v2</p>');
    expect(expectStatus(await buyer.call('POST', `/v1/market/copies/${copy}/update`), 200)).toEqual(
      { version: 2, paneVersion: 2 },
    );
  });

  it('with two stores, either may say yes; a store that didn’t answer is a 503', async () => {
    const s = await seller('ed-two');
    const { listingId } = await publish(s, '<p>ed-two</p>', {
      gumroadProductId: 'gum_two',
      lemonSqueezyProductId: 'lsq_two',
    });
    const pub = PublicListingSchema.parse(
      expectStatus(await t.request('GET', `/v1/market/listings/${listingId}`), 200),
    );
    expect(pub.storeKeys).toEqual(['gumroad', 'lemonsqueezy']);
    stores.answers.set('lemonsqueezy:lsq_two:TWO-LSQ', 'valid');
    stores.answers.set('gumroad:gum_two:TWO-DOWN', 'unavailable');
    const buyer = await actor(t, 'ed-two-buyer');
    const ok = RedeemCheckResponseSchema.parse(
      expectStatus(
        await buyer.call('POST', '/v1/market/redeem/check', { key: 'TWO-LSQ', listingId }),
        200,
      ),
    );
    expect(ok.kind).toBe('lemonsqueezy');
    expect(stores.calls.filter((c) => c.key === 'TWO-LSQ').map((c) => c.store)).toEqual([
      'gumroad',
      'lemonsqueezy',
    ]);
    // Gumroad down and Lemon Squeezy says no: the key might still be good, so not a 422.
    const down = await buyer.call('POST', '/v1/market/redeem/check', {
      key: 'TWO-DOWN',
      listingId,
    });
    expect([down.statusCode, code(down)]).toEqual([503, 'BILLING_UNAVAILABLE']);
    expect(down.body).toMatch(/didn’t answer/);
  });

  it('key checks from a peer without an address count against one shared budget', async () => {
    const buyer = await actor(t, 'ed-noip');
    const res = await t.request('POST', '/v1/market/redeem/check', {
      cookie: buyer.cookie,
      remoteAddress: 'not-an-address',
      body: { key: 'DP-AAAA-AAAA-AAAA-AAAA' },
    });
    expect(res.statusCode).toBe(422);
    expect(await t.redis.zcard('rl:redeem-ip:unknown')).toBe(1);
  });
});

describe('the pane limit applies to copies (FR-12.7, FR-15.4)', () => {
  it('a buyer at their plan’s pane limit can’t add or redeem another', async () => {
    const s = await seller('ed-lim');
    const free = await publish(s, '<p>ed-lim free</p>', { access: 'free' });
    const keyed = await publish(s, '<p>ed-lim keyed</p>');
    const key = await keyFor(s, [keyed.listingId]);
    // Pro allows 100 panes; a Free buyer is held to 6.
    const buyer = await actor(t, 'ed-lim-buyer', { plan: 'free' });
    const add = () =>
      buyer.call('POST', `/v1/market/listings/${free.listingId}/add`, { acceptLicense: true });
    for (let i = 0; i < 6; i++) expectStatus(await add(), 201);
    const over = await add();
    expect([over.statusCode, code(over)]).toEqual([409, 'LIMIT_REACHED']);
    expect(over.body).toMatch(/pane limit/);
    const redeemed = await buyer.call('POST', '/v1/market/redeem', {
      key,
      acceptLicense: true,
    });
    expect([redeemed.statusCode, code(redeemed)]).toEqual([409, 'LIMIT_REACHED']);
    expect(await countRows(t, 'panes', 'user_id = $1', [buyer.userId])).toBe(6);
    expect(await countRows(t, 'key_redemptions', 'user_id = $1', [buyer.userId])).toBe(0);
  });
});

describe('updating a buyer’s copy (FR-15.7, LR-50)', () => {
  it('a free copy is offered and takes the newer version; with none newer there is nothing to offer', async () => {
    const s = await seller('ed-upd');
    const { listingId, paneId: source } = await publish(s, '<p>ed-upd v1</p>', {
      access: 'free',
    });
    const buyer = await actor(t, 'ed-upd-buyer');
    const copy =
      AddCopiesResponseSchema.parse(
        expectStatus(
          await buyer.call('POST', `/v1/market/listings/${listingId}/add`, { acceptLicense: true }),
          201,
        ),
      ).panes[0]?.paneId ?? '';
    const none = await buyer.call('GET', `/v1/market/copies/${copy}/update`);
    expect([none.statusCode, none.body]).toEqual([409, expect.stringMatching(/no newer version/)]);
    // Not someone else's pane, and not a pane that isn't a copy.
    const own = await buyer.pane();
    for (const paneId of [own.id, uuidv7()]) {
      expect((await buyer.call('GET', `/v1/market/copies/${paneId}/update`)).statusCode).toBe(404);
      expect((await buyer.call('POST', `/v1/market/copies/${paneId}/update`)).statusCode).toBe(404);
    }
    await republish(s, source, listingId, '<p>ed-upd v2</p>');
    expect(
      CopyUpdateOfferSchema.parse(
        expectStatus(await buyer.call('GET', `/v1/market/copies/${copy}/update`), 200),
      ),
    ).toEqual({ version: 1, latestVersion: 2, addedHosts: [], addedSlots: [] });
    expect(
      expectStatus(
        await buyer.call('POST', `/v1/market/copies/${copy}/update`, { version: 2 }),
        200,
      ),
    ).toEqual({ version: 2, paneVersion: 2 });
    // Removed from the Marketplace: no more updates on offer, the copy stays.
    await republish(s, source, listingId, '<p>ed-upd v3</p>');
    expectStatus(await s.call('DELETE', `/v1/studio/listings/${listingId}`), 204);
    for (const method of ['GET', 'POST'])
      expect((await buyer.call(method, `/v1/market/copies/${copy}/update`)).statusCode).toBe(409);
    const detail = PaneDetailSchema.parse(
      expectStatus(await buyer.call('GET', `/v1/panes/${copy}`), 200),
    );
    expect(detail.draft?.html).toBe('<p>ed-upd v2</p>');
  });

  it('a draft whose manifest doesn’t parse counts as unsaved work', async () => {
    const s = await seller('ed-man');
    const { listingId, paneId: source } = await publish(s, '<p>ed-man v1</p>', {
      access: 'free',
    });
    const buyer = await actor(t, 'ed-man-buyer');
    const copy =
      AddCopiesResponseSchema.parse(
        expectStatus(
          await buyer.call('POST', `/v1/market/listings/${listingId}/add`, { acceptLicense: true }),
          201,
        ),
      ).panes[0]?.paneId ?? '';
    await republish(s, source, listingId, '<p>ed-man v2</p>');
    // Valid JSON that isn't a manifest, then text that isn't JSON at all.
    for (const manifest of ['{"name":"half"}', '{ not json']) {
      expectStatus(
        await buyer.call('PUT', `/v1/panes/${copy}/draft`, {
          html: '<p>ed-man v1</p>',
          css: '',
          js: "dash.log('ok')",
          manifest,
        }),
        200,
      );
      const res = await buyer.call('POST', `/v1/market/copies/${copy}/update`);
      expect([res.statusCode, res.body], manifest).toEqual([
        409,
        expect.stringMatching(/aren’t saved/),
      ]);
    }
    expect(await countRows(t, 'pane_versions', 'pane_id = $1', [copy])).toBe(1);
  });

  it('a key with an end date gives updates until that date, and none after', async () => {
    const s = await seller('ed-exp');
    const { listingId, paneId: source } = await publish(s, '<p>ed-exp v1</p>');
    const key = await keyFor(s, [listingId], { expiresInDays: 1 });
    const buyer = await actor(t, 'ed-exp-buyer');
    const checked = RedeemCheckResponseSchema.parse(
      expectStatus(await buyer.call('POST', '/v1/market/redeem/check', { key }), 200),
    );
    expect(checked.expiresAt).not.toBeNull();
    const copy = (await redeem(buyer, { key }))[0]?.paneId ?? '';
    await republish(s, source, listingId, '<p>ed-exp v2</p>');
    expect(expectStatus(await buyer.call('POST', `/v1/market/copies/${copy}/update`), 200)).toEqual(
      { version: 2, paneVersion: 2 },
    );
    await republish(s, source, listingId, '<p>ed-exp v3</p>');
    t.clock.advance(2 * 86_400_000);
    const late = await buyer.call('POST', `/v1/market/copies/${copy}/update`);
    expect([late.statusCode, code(late), late.body]).toEqual([
      403,
      'FORBIDDEN',
      expect.stringMatching(/has expired/),
    ]);
    expect(await countRows(t, 'pane_versions', 'pane_id = $1', [copy])).toBe(2);
  });
});

// These states can't arise through the api: addCopy always writes a copy's version 1, and pruning
// keeps a pane's newest versions. The rows are changed with SQL so the tests pin what the
// defensive fallbacks do: a copy without a latest version has nothing the update could skip
// (every host and key slot of the new version is new), and it counts as unsaved work.
describe('a copy without its latest version (defensive, set up with SQL)', () => {
  async function copyWithUpdate(label: string) {
    const s = await seller(label);
    const { listingId, paneId: source } = await publish(s, `<p>${label} v1</p>`, {
      access: 'free',
    });
    const buyer = await actor(t, `${label}-buyer`);
    const copy =
      AddCopiesResponseSchema.parse(
        expectStatus(
          await buyer.call('POST', `/v1/market/listings/${listingId}/add`, { acceptLicense: true }),
          201,
        ),
      ).panes[0]?.paneId ?? '';
    await republish(s, source, listingId, `<p>${label} v2</p>`);
    return { buyer, copy };
  }

  const states = [
    {
      name: 'no latest version number',
      label: 'ed-nolatest',
      sql: 'update panes set latest_version_number = null where id = $1',
    },
    {
      name: 'its latest version row deleted',
      label: 'ed-norow',
      sql: 'delete from pane_versions where pane_id = $1 and number = 1',
    },
  ];

  for (const state of states)
    it(`with ${state.name}: the offer lists everything as added, and the update is refused as unsaved work`, async () => {
      const { buyer, copy } = await copyWithUpdate(state.label);
      await t.database.pool.query(state.sql, [copy]);
      const offer = CopyUpdateOfferSchema.parse(
        expectStatus(await buyer.call('GET', `/v1/market/copies/${copy}/update`), 200),
      );
      expect(offer).toEqual({
        version: 1,
        latestVersion: 2,
        addedHosts: [MOCK_HOST],
        addedSlots: ['TOKEN'],
      });
      const res = await buyer.call('POST', `/v1/market/copies/${copy}/update`);
      expect([res.statusCode, code(res), res.body]).toEqual([
        409,
        'VALIDATION_FAILED',
        expect.stringMatching(/aren’t saved/),
      ]);
      // Nothing changed: the draft is the seller's v1 and the copy is still at listing version 1.
      const detail = PaneDetailSchema.parse(
        expectStatus(await buyer.call('GET', `/v1/panes/${copy}`), 200),
      );
      expect(detail.draft?.html).toBe(`<p>${state.label} v1</p>`);
      expect(detail.listing).toMatchObject({ version: 1, latestVersion: 2 });
    });
});
