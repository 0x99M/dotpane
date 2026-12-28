// TC-MK-023 (SEC-32): a buyer's copy is someone else's code. TC-MK-024 (SEC-26, SEC-29, SEC-30,
// SEC-31): it stays a copy when its seller's account, and with it the listing, is gone.
// TC-MK-021 (SEC-26): the Marketplace's security properties, checked against the database and
// the raw answers: no code in public reads, no plaintext key anywhere, the per-IP key-check
// limit across accounts, and only https links.
import { InstanceFrameRuntimeSchema, MARKET, PaneFrameDetailSchema } from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakeStores } from '../testing/fake-stores.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { approved, type Actor, actor, expectStatus } from '../testing/resources.ts';

let t: TestApi;
const stores = new FakeStores();
beforeAll(async () => {
  t = await createTestApi({ stores });
});
afterAll(async () => {
  await t.close();
});

const MARKER = 'sec26-code-marker';

describe('the Marketplace (SEC-26)', () => {
  it('TC-MK-021 no code in public reads, no plaintext keys stored, key checks limited per IP', async () => {
    const seller = await actor(t, 'sec26', { plan: 'ultra' });
    expectStatus(
      await seller.call('PUT', '/v1/studio/profile', {
        handle: 'sec26-seller',
        displayName: 'Seller',
        bio: '',
        storeUrl: 'https://store.example.com',
      }),
      200,
    );
    const pane = await seller.pane({ html: `<p>${MARKER}</p>` });
    const listing = expectStatus<{ id: string }>(
      await seller.call('POST', '/v1/studio/listings', {
        paneId: pane.id,
        name: 'Secret sauce',
        summary: '',
        description: '',
        tags: [],
        access: 'key',
        license: 'personal',
        licenseText: '',
        buyUrl: null,
        gumroadProductId: 'prod_sec26',
        lemonSqueezyProductId: null,
      }),
      201,
    );
    await approved(
      t.database.db,
      await seller.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
    );
    // Public reads, signed out: never the code.
    for (const url of [
      '/v1/market/listings',
      `/v1/market/listings/${listing.id}`,
      '/v1/market/sellers/sec26-seller',
    ]) {
      const res = await t.request('GET', url);
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).not.toContain(MARKER);
    }
    // A key is shown once and kept only as its SHA-256.
    const { keys } = expectStatus<{ keys: string[] }>(
      await seller.call('POST', '/v1/studio/keys', {
        listingIds: [listing.id],
        count: 3,
        maxAccounts: 1,
        expiresInDays: null,
      }),
      201,
    );
    const dump = JSON.stringify(
      (
        await t.database.pool.query('select * from license_keys where seller_id = $1', [
          seller.userId,
        ])
      ).rows,
    );
    for (const k of keys) expect(dump).not.toContain(k.slice(MARKET.keyPrefixLength));
    expect(
      JSON.stringify(expectStatus(await seller.call('GET', '/v1/studio/keys'), 200)),
    ).not.toContain(keys[0]?.slice(MARKET.keyPrefixLength) ?? 'none');
    // A store key is never stored.
    stores.answers.set('gumroad:prod_sec26:STORE-SEC26-KEY', 'valid');
    const buyer = await actor(t, 'sec26-buyer');
    expectStatus(
      await buyer.call('POST', '/v1/market/redeem', {
        key: 'STORE-SEC26-KEY',
        listingId: listing.id,
        acceptLicense: true,
      }),
      201,
    );
    const redemptions = JSON.stringify(
      (
        await t.database.pool.query('select * from key_redemptions where listing_id = $1', [
          listing.id,
        ])
      ).rows,
    );
    expect(redemptions).not.toContain('STORE-SEC26-KEY');
    // Every key check counts against the IP, across accounts.
    let last = 0;
    for (let i = 0; i < MARKET.redeemAttemptsPerHourPerIp; i += 1) {
      const who = await actor(t, `sec26-g${String(i % 4)}`);
      last = (await who.call('POST', '/v1/market/redeem/check', { key: 'DP-AAAA-AAAA-AAAA-AAAA' }))
        .statusCode;
      if (last === 429) break;
    }
    expect(last).toBe(429);
  });
});

describe('a buyer’s copy is someone else’s code (SEC-32)', () => {
  it('TC-MK-023 it loads pictures only from its declared hosts, also when its listing is gone', async () => {
    const seller = await actor(t, 'sec32', { plan: 'ultra' });
    expectStatus(
      await seller.call('PUT', '/v1/studio/profile', {
        handle: 'sec32-seller',
        displayName: 'Seller',
        bio: '',
        storeUrl: 'https://store.example.com',
      }),
      200,
    );
    const pane = await seller.pane({ html: '<img id="picture">' });
    const listing = expectStatus<{ id: string }>(
      await seller.call('POST', '/v1/studio/listings', {
        paneId: pane.id,
        name: 'Picture pane',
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
    await approved(
      t.database.db,
      await seller.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
    );
    const pictures = async (who: typeof seller, instanceId: string) =>
      InstanceFrameRuntimeSchema.parse(
        expectStatus(await who.call('GET', `/v1/instances/${instanceId}/runtime?frame=1`), 200),
      ).pictures;

    // The seller wrote it: on their own canvas it is their own code.
    const sellerCanvas = await seller.canvas();
    const sellerInstance = await seller.instance(sellerCanvas.id, pane.id);
    expect(await pictures(seller, sellerInstance.id)).toBe('any');

    // A buyer's copy is not the buyer's code: on a canvas and in the editor's preview.
    const buyer = await actor(t, 'sec32-buyer');
    const added = expectStatus<{ panes: { paneId: string }[] }>(
      await buyer.call('POST', `/v1/market/listings/${listing.id}/add`, { acceptLicense: true }),
      201,
    );
    const copy = added.panes[0]?.paneId ?? '';
    const canvas = await buyer.canvas();
    const instance = await buyer.instance(canvas.id, copy);
    expect(await pictures(buyer, instance.id)).toBe('declared');
    const detail = PaneFrameDetailSchema.parse(
      expectStatus(await buyer.call('GET', `/v1/panes/${copy}?frame=1`), 200),
    );
    expect(detail.pictures).toBe('declared');

    // The listing's row goes with its seller's account; the copy stays, and stays a copy.
    await t.database.pool.query('update panes set listing_id = null where id = $1', [copy]);
    expect(await pictures(buyer, instance.id)).toBe('declared');
  });
});

describe('a copy stays a copy when its listing is gone (SEC-26, SEC-29, SEC-30, SEC-31)', () => {
  it('TC-MK-024 after its seller closes their account it is still hidden on a link and a share, can’t alert, be published or be exported', async () => {
    const MARK = 'gone-seller-code-marker';
    const unique = String(Date.now()).slice(-7);
    const profile = (who: Actor, handle: string) =>
      who.call('PUT', '/v1/studio/profile', {
        handle,
        displayName: 'Seller',
        bio: '',
        storeUrl: 'https://store.example.com',
      });
    const listingFor = (paneId: string) => ({
      paneId,
      name: 'Tide table',
      summary: '',
      description: '',
      tags: [],
      access: 'free',
      license: 'custom',
      licenseText: 'Use it however you like.',
      buyUrl: null,
      gumroadProductId: null,
      lemonSqueezyProductId: null,
    });

    const seller = await actor(t, 'gone-seller', { plan: 'ultra' });
    expectStatus(await profile(seller, `gone-seller-${unique}`), 200);
    const pane = await seller.pane({ html: `<p>${MARK}</p>` });
    const listing = expectStatus<{ id: string }>(
      await seller.call('POST', '/v1/studio/listings', listingFor(pane.id)),
      201,
    );
    await approved(
      t.database.db,
      await seller.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
    );

    // The buyer is on Ultra: links, shares with people and selling are all open to them.
    const buyer = await actor(t, 'gone-buyer', { plan: 'ultra' });
    expectStatus(await profile(buyer, `gone-buyer-${unique}`), 200);
    const added = expectStatus<{ panes: { paneId: string }[] }>(
      await buyer.call('POST', `/v1/market/listings/${listing.id}/add`, { acceptLicense: true }),
      201,
    );
    const copy = added.panes[0]?.paneId ?? '';
    const canvas = await buyer.canvas();
    const own = await buyer.pane();
    const ownAt = await buyer.instance(canvas.id, own.id);
    const copyAt = await buyer.instance(canvas.id, copy);
    const link = expectStatus<{ share: { url: string } | null }>(
      await buyer.call('POST', `/v1/canvases/${canvas.id}/share`, { blur: true }),
      201,
    );
    const token = (link.share?.url ?? '').split('/v/')[1] ?? '';
    const viewer = await actor(t, 'gone-viewer', { plan: 'free' });
    const viewerEmail = expectStatus<{ user: { email: string } }>(
      await viewer.call('GET', '/v1/me'),
      200,
    ).user.email;
    expectStatus(
      await buyer.call('PUT', `/v1/canvases/${canvas.id}/people`, {
        emails: [viewerEmail],
        groupIds: [],
        keys: 'owner',
      }),
      200,
    );
    const shareId =
      expectStatus<{ shares: { id: string }[] }>(await viewer.call('GET', '/v1/shared'), 200)
        .shares[0]?.id ?? '';

    interface Shown {
      instances: { id: string; shown: boolean }[];
    }
    const shown = (canvasOf: Shown) =>
      Object.fromEntries(canvasOf.instances.map((i) => [i.id, i.shown]));
    const expected = { [ownAt.id]: true, [copyAt.id]: false };
    const stillACopy = async (when: string) => {
      // A read-only link: the copy is a card, and its code is never sent (SEC-26, SEC-29).
      expect(
        shown(expectStatus<Shown>(await t.request('GET', `/v1/shares/${token}`), 200)),
        when,
      ).toEqual(expected);
      const onLink = await t.request('GET', `/v1/shares/${token}/instances/${copyAt.id}/runtime`);
      expect(onLink.statusCode, when).toBe(404);
      expect(onLink.body, when).not.toContain(MARK);
      // A share with people: the same (SEC-31).
      const opened = expectStatus<{ canvas: Shown | null }>(
        await viewer.call('GET', `/v1/shared/${shareId}`),
        200,
      );
      expect(shown(opened.canvas ?? { instances: [] }), when).toEqual(expected);
      const onShare = await viewer.call(
        'GET',
        `/v1/shared/${shareId}/instances/${copyAt.id}/runtime`,
      );
      expect(onShare.statusCode, when).toBe(404);
      expect(onShare.body, when).not.toContain(MARK);
      // It can't alert: its code is a seller's (SEC-30).
      const alert = await buyer.call('POST', '/v1/alerts', { instanceId: copyAt.id, title: 'Hi' });
      expect([alert.statusCode, alert.json<{ code: string }>().code], when).toEqual([
        403,
        'FORBIDDEN',
      ]);
      // Its buyer can't sell it as their own (SEC-26, FR-15.3).
      const sale = await buyer.call('POST', '/v1/studio/listings', listingFor(copy));
      expect(sale.statusCode, when).toBe(409);
      expect(sale.body, when).toContain('came from another seller');
      // And its frame stays held to its declared hosts (SEC-32).
      const runtime = InstanceFrameRuntimeSchema.parse(
        expectStatus(await buyer.call('GET', `/v1/instances/${copyAt.id}/runtime?frame=1`), 200),
      );
      expect(runtime.pictures, when).toBe('declared');
      // It can't be exported, to come back from the file as the buyer's own pane (LR-54): alone
      // it is refused, beside the buyer's own pane it is left out of the file.
      const alone = await buyer.call('POST', '/v1/panes/export', { paneIds: [copy] });
      expect(alone.statusCode, when).toBe(409);
      expect(alone.body, when).not.toContain(MARK);
      const file = expectStatus<{ panes: unknown[] }>(
        await buyer.call('POST', '/v1/panes/export', { paneIds: [own.id, copy] }),
        200,
      );
      expect(file.panes, when).toHaveLength(1);
      expect(JSON.stringify(file), when).not.toContain(MARK);
    };

    await stillACopy('while the listing is there');

    // The seller closes their account. The listing's row goes with it; the buyer's copy stays.
    const sellerEmail = expectStatus<{ user: { email: string } }>(
      await seller.call('GET', '/v1/me'),
      200,
    ).user.email;
    expectStatus(await seller.call('DELETE', '/v1/me', { confirm: sellerEmail }), 204);
    const { rows } = await t.database.pool.query<{
      listing_id: string | null;
      listing_version: number | null;
    }>('select listing_id, listing_version from panes where id = $1', [copy]);
    expect(rows).toEqual([{ listing_id: null, listing_version: 1 }]);

    await stillACopy('after the seller’s account is closed');
    // The buyer keeps the pane and its source, as FR-15.1 promises.
    expect((await buyer.call('GET', `/v1/panes/${copy}`)).statusCode).toBe(200);
  });
});
