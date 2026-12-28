// TC-MK-037 (SEC-33, SEC-11, SEC-26): a picture a seller uploads is the first file from a user
// that Dotpane serves to other people. What it is comes from its bytes, it goes out only as that
// kind of image with headers that keep a browser from treating it as anything else, only its
// seller sets it, and nobody sees it before the owner approved its version.
import { MARKET } from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runMarketCli } from '../cli/market-cli.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { base64, pngOf, WEBP_320_240 } from '../testing/pictures.ts';
import { type Actor, actor, expectStatus } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

// Real animated files, four by three pixels (made with Pillow).
const APNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAEAAAAAwAAAAAAAAAAAAEACgAAzHMM+wAAABRJREFUeJxjPPEhgAEGmBiQAAoHAEw8Ag6ZeJThAAAAGmZjVEwAAAABAAAABAAAAAMAAAAAAAAAAAABAAoAAFcA5i8AAAAQZmRBVAAAAAJ4nGNgIAoAAAAnAAGqcT6yAAAAAElFTkSuQmCC',
  'base64',
);
const ANIMATED_WEBP = Buffer.from(
  'UklGRqYAAABXRUJQVlA4WAoAAAACAAAAAwAAAgAAQU5JTQYAAAAAAAAAAABBTk1GQgAAAAAAAAAAAAMAAAIAAGQAAAJWUDggKgAAADABAJ0BKgQAAwABQCYloAADcAD++N1f//27P//bs//9uz/r2/c3g4jAAEFOTUYwAAAAAAAAAAAAAwAAAgAAZAAAAFZQOCAYAAAANAEAnQEqBAADAAAAJiWkAANwAP79NmgA',
  'base64',
);

let n = 0;
async function listed(label: string) {
  const s = await actor(t, label, { plan: 'ultra' });
  n += 1;
  const unique = `${String(Date.now())}-${String(n)}`;
  expectStatus(
    await s.call('PUT', '/v1/studio/profile', {
      handle: `${label}-${unique.slice(-8)}`,
      displayName: 'Seller',
      bio: '',
      storeUrl: 'https://store.example.com',
    }),
    200,
  );
  const pane = await s.pane({ html: `<p>${unique}</p>` });
  const listing = expectStatus<{ id: string }>(
    await s.call('POST', '/v1/studio/listings', {
      paneId: pane.id,
      name: 'Pictured',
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
  expectStatus(
    await s.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
    201,
  );
  return { s, id: listing.id };
}
const put = (s: Actor, id: string, bytes: Uint8Array, kind = 'usual') =>
  s.call('PUT', `/v1/studio/listings/${id}/pictures/${kind}`, { data: base64(bytes) });
const approve = (id: string) =>
  runMarketCli(['approve', id, '1'], t.database.db, { out: () => undefined, err: () => undefined });

describe('pictures of a listing (SEC-33)', () => {
  it('TC-MK-037 only a still PNG or WebP within the limits is kept, whatever is sent', async () => {
    const { s, id } = await listed('sec33a');
    const text = (v: string) => Buffer.from(v, 'utf8');
    const png = pngOf(400, 300);
    const refused: [string, Buffer][] = [
      [
        'an SVG with a script',
        text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      ],
      ['a page', text('<!doctype html><script>alert(document.cookie)</script>')],
      ['a GIF', Buffer.concat([text('GIF89a'), Buffer.alloc(40)])],
      ['a JPEG', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)])],
      ['an animated PNG', APNG],
      ['an animated WebP', ANIMATED_WEBP],
      ['a PNG with a page after it', Buffer.concat([png, text('<script>alert(1)</script>')])],
      ['a PNG cut short', png.subarray(0, png.length - 4)],
      ['a picture too small', pngOf(MARKET.pictureMinSide - 1, 300)],
      ['a picture too large', pngOf(MARKET.pictureMaxSide + 1, 200)],
    ];
    for (const [what, bytes] of refused) {
      const res = await put(s, id, bytes);
      expect(res.statusCode, what).toBe(422);
      expect(res.json(), what).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ path: 'data' }],
      });
    }
    // More bytes than a picture may have, even as a valid PNG: noise doesn't compress.
    const noisy = Buffer.alloc(MARKET.pictureMaxBytes + 1024);
    for (let i = 0; i < noisy.length; i += 1) noisy[i] = (i * 7919) % 251;
    const big = await put(s, id, noisy);
    expect([400, 422]).toContain(big.statusCode);
    // Not base64 at all, an unknown size, an unknown field: refused before anything is read.
    for (const [body, kind] of [
      [{ data: '<svg/>' }, 'usual'],
      [{ data: '' }, 'usual'],
      [{ data: base64(png), mime: 'text/html' }, 'usual'],
      [{ data: base64(png) }, 'huge'],
    ] as const)
      expect(
        (await s.call('PUT', `/v1/studio/listings/${id}/pictures/${kind}`, body)).statusCode,
      ).toBe(400);
    // Nothing of the above was kept.
    expect(
      expectStatus<{ pictures: unknown[] }>(
        await s.call('GET', `/v1/studio/listings/${id}/pictures`),
        200,
      ).pictures,
    ).toEqual([]);
  });

  it('TC-MK-037 a picture goes out as the image its bytes are, with headers that allow nothing else', async () => {
    const { s, id } = await listed('sec33b');
    expectStatus(await put(s, id, pngOf(400, 300)), 200);
    expectStatus(await put(s, id, WEBP_320_240, 'wide'), 200);
    expect(await approve(id)).toBe(0);

    const res = await t.request('GET', `/v1/market/listings/${id}/pictures/usual`);
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'content-disposition': 'inline; filename="usual.png"',
      'cache-control': 'public, max-age=300',
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    const wide = await t.request('GET', `/v1/market/listings/${id}/pictures/wide?v=1`);
    expect(wide.headers).toMatchObject({
      'content-type': 'image/webp',
      'content-disposition': 'inline; filename="wide.webp"',
      // Asked for by its version, the address never shows another picture.
      'cache-control': 'public, max-age=86400',
    });
    expect(
      (await t.request('GET', `/v1/market/listings/${id}/pictures/wide?v=7`)).headers[
        'cache-control'
      ],
    ).toBe('public, max-age=300');
    // The same picture again costs no bytes.
    const etag = String(res.headers.etag);
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/u);
    const again = await t.request('GET', `/v1/market/listings/${id}/pictures/usual`, {
      headers: { 'if-none-match': etag },
    });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
    // The list of pictures is words only.
    const list = await t.request('GET', '/v1/market/pictures');
    expect(list.headers['content-type']).toMatch(/^application\/json/u);
    expect(list.body).not.toContain('PNG');
    // Anything that isn't a picture's address is not found or refused, never a file.
    for (const path of [
      `/v1/market/listings/${id}/pictures/phone`,
      `/v1/market/listings/${id}/pictures/..%2Fusual`,
    ])
      expect([400, 404]).toContain((await t.request('GET', path)).statusCode);
  });

  it("TC-MK-037 only its seller sets a listing's pictures, and nobody sees them before approval (SEC-11, SEC-26)", async () => {
    const { s, id } = await listed('sec33c');
    const other = await listed('sec33d');
    expectStatus(await put(s, id, pngOf(400, 300)), 200);
    // Another seller: the listing doesn't exist for them, to write or to read.
    expect((await put(other.s, id, pngOf(400, 300))).statusCode).toBe(404);
    expect((await other.s.call('GET', `/v1/studio/listings/${id}/pictures`)).statusCode).toBe(404);
    expect((await other.s.call('GET', `/v1/studio/listings/${id}/pictures/usual`)).statusCode).toBe(
      404,
    );
    // Signed out: no studio at all.
    expect((await t.request('GET', `/v1/studio/listings/${id}/pictures/usual`)).statusCode).toBe(
      401,
    );
    expect(
      (
        await t.request('PUT', `/v1/studio/listings/${id}/pictures/usual`, {
          body: { data: base64(pngOf(400, 300)) },
        })
      ).statusCode,
    ).toBe(401);
    // In review: the public address says not found, to everyone, the seller included.
    expect((await t.request('GET', `/v1/market/listings/${id}/pictures/usual`)).statusCode).toBe(
      404,
    );
    expect((await s.call('GET', `/v1/market/listings/${id}/pictures/usual`)).statusCode).toBe(404);
    expect((await t.request('GET', '/v1/market/pictures')).body).not.toContain(id);
  });

  it('TC-MK-037 picture uploads are limited per seller', async () => {
    const { s, id } = await listed('sec33e');
    let last = 0;
    // Refused pictures count too: the limit is on attempts.
    for (let i = 0; i <= MARKET.pictureWritesPerHour; i += 1)
      last = (await put(s, id, Buffer.from('not a picture'))).statusCode;
    expect(last).toBe(429);
  });
});
