// TEST-PLAN §3 (MK): a listing's pictures (FR-15.10, OQ-117) against real Postgres and Redis. The
// seller sets them for the version in review; the Marketplace shows them once that version is
// approved; the owner sees them at review.
import { schema } from '@dotpane/db';
import {
  ListingPictureSavedSchema,
  ListingPicturesResponseSchema,
  MARKET,
  SellerListingPicturesSchema,
  readImage,
} from '@dotpane/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runMarketCli } from '../cli/market-cli.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { base64, pngOf, WEBP_320_240 } from '../testing/pictures.ts';
import { type Actor, actor, expectStatus, manifestText } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
let n = 0;
const unique = () => `${String(Date.now())}-${String((n += 1))}`;

async function seller(label: string) {
  const s = await actor(t, label, { plan: 'ultra' });
  expectStatus(
    await s.call('PUT', '/v1/studio/profile', {
      handle: `${label}-${String(Date.now()).slice(-6)}`,
      displayName: `Seller ${label}`,
      bio: '',
      storeUrl: 'https://store.example.com',
    }),
    200,
  );
  return s;
}

/** A listing with version 1 published, waiting for review. */
async function listed(s: Actor, name = 'Runway') {
  const pane = await s.pane({ html: `<p>${unique()}</p>` });
  const listing = expectStatus<{ id: string }>(
    await s.call('POST', '/v1/studio/listings', {
      paneId: pane.id,
      name,
      summary: 'Months of cash left.',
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
  );
  expectStatus(
    await s.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
    201,
  );
  return { listingId: listing.id, paneId: pane.id };
}

const put = (s: Actor, listingId: string, kind: string, bytes: Uint8Array) =>
  s.call('PUT', `/v1/studio/listings/${listingId}/pictures/${kind}`, { data: base64(bytes) });
const shown = async () =>
  ListingPicturesResponseSchema.parse(
    expectStatus(await t.request('GET', '/v1/market/pictures'), 200),
  ).listings;
const cli = async (...argv: string[]) => {
  const out: string[] = [];
  const files = new Map<string, Buffer>();
  const exit = await runMarketCli(argv, t.database.db, {
    out: (l) => out.push(l),
    err: (l) => out.push(l),
    write: (folder, name, bytes) => files.set(`${folder}/${name}`, bytes),
  });
  return { exit, out, files };
};

describe('pictures of a listing (FR-15.10)', () => {
  it('TC-MK-035 the seller sets them for the version in review; buyers see them once it is approved', async () => {
    const s = await seller('mk35');
    const { listingId } = await listed(s);
    const usual = pngOf(640, 480);

    const saved = ListingPictureSavedSchema.parse(
      expectStatus(await put(s, listingId, 'usual', usual), 200),
    );
    expect(saved).toEqual({ version: 1, kind: 'usual', width: 640, height: 480 });
    expectStatus(await put(s, listingId, 'wide', WEBP_320_240), 200);
    // Taking one again replaces it.
    expectStatus(await put(s, listingId, 'usual', pngOf(600, 400)), 200);

    // The seller sees their own, in review.
    const mine = SellerListingPicturesSchema.parse(
      expectStatus(await s.call('GET', `/v1/studio/listings/${listingId}/pictures`), 200),
    );
    expect(mine).toEqual({
      version: 1,
      pictures: [
        { kind: 'usual', width: 600, height: 400 },
        { kind: 'wide', width: 320, height: 240 },
      ],
    });
    const own = await s.call('GET', `/v1/studio/listings/${listingId}/pictures/wide`);
    expect(own.statusCode).toBe(200);
    expect(own.headers['content-type']).toBe('image/webp');
    expect(own.headers['cache-control']).toBe('private, no-cache');
    expect(own.rawPayload.equals(WEBP_320_240)).toBe(true);

    // Nobody else does, until the owner approves the version.
    expect((await shown()).some((l) => l.listingId === listingId)).toBe(false);
    expect(
      (await t.request('GET', `/v1/market/listings/${listingId}/pictures/usual`)).statusCode,
    ).toBe(404);

    // The owner's desk lists them with the version, and saves them to look at.
    const show = await cli('show', listingId, '1');
    expect(JSON.parse(show.out.join('\n'))).toMatchObject({
      pictures: [
        { kind: 'usual', type: 'image/png', size: '600 × 400' },
        { kind: 'wide', type: 'image/webp', size: '320 × 240' },
      ],
    });
    const savedFiles = await cli('pictures', listingId, '1', 'review');
    expect(savedFiles.exit).toBe(0);
    expect([...savedFiles.files.keys()]).toEqual([
      `review/${listingId}-v1-usual.png`,
      `review/${listingId}-v1-wide.webp`,
    ]);
    expect(
      readImage(savedFiles.files.get(`review/${listingId}-v1-usual.png`) ?? Buffer.alloc(0)),
    ).toEqual({
      mime: 'image/png',
      width: 600,
      height: 400,
    });
    expect(savedFiles.out.at(-1)).toBe('2 of 3 pictures');
    expect((await cli('pictures', listingId, '9', 'review')).exit).toBe(1);
    expect((await cli('pictures', 'nope', '1', 'review')).exit).toBe(2);

    expect((await cli('approve', listingId, '1')).exit).toBe(0);
    expect((await shown()).find((l) => l.listingId === listingId)).toEqual({
      listingId,
      version: 1,
      kinds: ['usual', 'wide'],
    });
    const anyone = await t.request('GET', `/v1/market/listings/${listingId}/pictures/usual`);
    expect(anyone.statusCode).toBe(200);
    expect(anyone.headers['content-type']).toBe('image/png');
    expect(readImage(anyone.rawPayload)).toMatchObject({ width: 600, height: 400 });
    expect(
      (await t.request('GET', `/v1/market/listings/${listingId}/pictures/phone`)).statusCode,
    ).toBe(404);

    // Approved, they are what the owner saw: they can't change without a new version.
    const late = await put(s, listingId, 'usual', pngOf(640, 480));
    expect(late.statusCode).toBe(409);
    expect(late.json<{ detail: string }>().detail).toMatch(/Publish a new version/u);
  });

  it('TC-MK-036 a new version brings its own pictures; the old ones show until it is approved, then go', async () => {
    const s = await seller('mk36');
    const { listingId, paneId } = await listed(s);
    expectStatus(await put(s, listingId, 'usual', pngOf(400, 300)), 200);
    expect((await cli('approve', listingId, '1')).exit).toBe(0);

    // Code no other seller has published: the test database is shared between runs.
    await s.saveVersion(paneId, manifestText(), { html: `<p>two ${unique()}</p>` });
    expectStatus(
      await s.call('POST', `/v1/studio/listings/${listingId}/publish`, { notes: 'Two.' }),
      201,
    );
    expectStatus(await put(s, listingId, 'usual', pngOf(500, 300)), 200);
    expectStatus(await put(s, listingId, 'phone', pngOf(300, 500)), 200);

    // In review: buyers still see version 1's picture, the seller sees version 2's.
    const before = await t.request('GET', `/v1/market/listings/${listingId}/pictures/usual`);
    expect(readImage(before.rawPayload)).toMatchObject({ width: 400 });
    expect((await shown()).find((l) => l.listingId === listingId)).toMatchObject({
      version: 1,
      kinds: ['usual'],
    });
    expect(
      SellerListingPicturesSchema.parse(
        expectStatus(await s.call('GET', `/v1/studio/listings/${listingId}/pictures`), 200),
      ).version,
    ).toBe(2);

    expect((await cli('approve', listingId, '2')).exit).toBe(0);
    const after = await t.request('GET', `/v1/market/listings/${listingId}/pictures/usual`);
    expect(readImage(after.rawPayload)).toMatchObject({ width: 500 });
    expect((await shown()).find((l) => l.listingId === listingId)).toEqual({
      listingId,
      version: 2,
      kinds: ['phone', 'usual'],
    });
    // Version 1's are deleted, not only hidden.
    const rows = await t.database.db
      .select({ version: schema.listingPictures.version })
      .from(schema.listingPictures)
      .where(eq(schema.listingPictures.listingId, listingId));
    expect(rows.map((r) => r.version).sort()).toEqual([2, 2]);

    // A removed listing shows nothing, and its pictures go with it when the account does.
    expectStatus(await s.call('DELETE', `/v1/studio/listings/${listingId}`), 204);
    expect((await shown()).some((l) => l.listingId === listingId)).toBe(false);
    expect(
      (await t.request('GET', `/v1/market/listings/${listingId}/pictures/usual`)).statusCode,
    ).toBe(404);
  });

  it('TC-MK-036 only an Ultra seller with a version in review sets pictures', async () => {
    const s = await seller('mk36b');
    const pane = await s.pane();
    const draft = expectStatus<{ id: string }>(
      await s.call('POST', '/v1/studio/listings', {
        paneId: pane.id,
        name: 'Draft',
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
    );
    // A draft was never published: there is no version to picture.
    expect((await put(s, draft.id, 'usual', pngOf(400, 300))).statusCode).toBe(404);
    // So the seller's own list is empty, and no picture answers.
    expect(
      SellerListingPicturesSchema.parse(
        expectStatus(await s.call('GET', `/v1/studio/listings/${draft.id}/pictures`), 200),
      ),
    ).toEqual({ version: null, pictures: [] });
    expect((await s.call('GET', `/v1/studio/listings/${draft.id}/pictures/usual`)).statusCode).toBe(
      404,
    );
    // Another seller's listing is not there at all.
    const other = await seller('mk36c');
    expect((await other.call('GET', `/v1/studio/listings/${draft.id}/pictures`)).statusCode).toBe(
      404,
    );
    const pro = await actor(t, 'mk36-pro');
    const refused = await put(pro, draft.id, 'usual', pngOf(400, 300));
    expect(refused.statusCode).toBe(403);
    expect(code(refused)).toBe('FORBIDDEN');
    expect(MARKET.pictureKinds).toEqual(['usual', 'wide', 'phone']);
  });
});
