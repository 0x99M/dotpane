// TC-MK-009: store keys are trusted only for a live, paid purchase of the listing's product, and
// the store calls are fixed, short and never follow redirects (FR-15.6, SEC-26). TC-MK-010: keys.
import { MARKET } from '@dotpane/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { newKey } from './studio.service.ts';
import { gumroadAnswer, lemonAnswer, STORE_URLS, StoreClient } from './stores.ts';

const purchase = (over: Record<string, unknown> = {}) => ({
  success: true,
  purchase: { product_id: 'p1', refunded: false, disputed: false, chargebacked: false, ...over },
});

describe('TC-MK-009 store keys', () => {
  it('Gumroad: a live purchase of that product only', () => {
    expect(gumroadAnswer(purchase(), 'p1')).toBe('valid');
    expect(gumroadAnswer(purchase(), 'other')).toBe('invalid');
    for (const over of [
      { refunded: true },
      { disputed: true },
      { chargebacked: true },
      { subscription_cancelled_at: '2026-11-01T00:00:00Z' },
      { subscription_ended_at: '2026-11-01T00:00:00Z' },
      { subscription_failed_at: '2026-11-01T00:00:00Z' },
    ])
      expect(gumroadAnswer(purchase(over), 'p1'), JSON.stringify(over)).toBe('invalid');
    expect(gumroadAnswer({ success: false, message: 'nope' }, 'p1')).toBe('invalid');
    expect(gumroadAnswer('garbage', 'p1')).toBe('invalid');
  });

  it('Lemon Squeezy: valid, active or not yet activated, and for that product', () => {
    const ok = { valid: true, license_key: { status: 'active' }, meta: { product_id: 42 } };
    expect(lemonAnswer(ok, '42')).toBe('valid');
    expect(lemonAnswer(ok, '43')).toBe('invalid');
    // OQ-113: a fresh key is `inactive` until the buyer activates it somewhere; it counts.
    expect(lemonAnswer({ ...ok, license_key: { status: 'inactive' } }, '42')).toBe('valid');
    for (const status of ['expired', 'disabled', 'Active', 'unknown', ''])
      expect(lemonAnswer({ ...ok, license_key: { status } }, '42'), status).toBe('invalid');
    expect(lemonAnswer({ ...ok, valid: false }, '42')).toBe('invalid');
    expect(lemonAnswer({}, '42')).toBe('invalid');
  });

  it('calls the fixed endpoint, never follows redirects, and fails soft', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const answer = (status: number, body: unknown) =>
      ((url: string, init: RequestInit) => {
        seen.push({ url, init });
        return Promise.resolve(new Response(JSON.stringify(body), { status }));
      }) as unknown as typeof fetch;
    expect(
      await new StoreClient({ fetch: answer(200, purchase()) }).check('gumroad', 'p1', 'K'),
    ).toBe('valid');
    const sent = seen[0];
    expect(sent?.url).toBe(STORE_URLS.gumroad);
    expect(sent?.init.redirect).toBe('error');
    expect(sent?.init.body).toBeInstanceOf(URLSearchParams);
    expect((sent?.init.body as URLSearchParams).toString()).toBe(
      'product_id=p1&license_key=K&increment_uses_count=false',
    );
    expect(
      await new StoreClient({ fetch: answer(404, { success: false }) }).check('gumroad', 'p1', 'K'),
    ).toBe('invalid');
    expect(await new StoreClient({ fetch: answer(503, {}) }).check('lemonsqueezy', '42', 'K')).toBe(
      'unavailable',
    );
    expect(await new StoreClient({ fetch: answer(429, {}) }).check('lemonsqueezy', '42', 'K')).toBe(
      'unavailable',
    );
    const down = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    expect(await new StoreClient({ fetch: down }).check('gumroad', 'p1', 'K')).toBe('unavailable');
    expect(seen.at(-1)?.url).toBe(STORE_URLS.lemonsqueezy);
  });

  it('a body that isn’t JSON: unavailable when the store said OK, invalid when it refused', async () => {
    const text = (status: number) =>
      (() =>
        Promise.resolve(new Response('<html>busy</html>', { status }))) as unknown as typeof fetch;
    expect(await new StoreClient({ fetch: text(200) }).check('gumroad', 'p1', 'K')).toBe(
      'unavailable',
    );
    expect(await new StoreClient({ fetch: text(400) }).check('lemonsqueezy', '42', 'K')).toBe(
      'invalid',
    );
  });

  it('sends Lemon Squeezy the key alone', async () => {
    let sent: RequestInit | undefined;
    const lemon = ((_url: string, init: RequestInit) => {
      sent = init;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            valid: true,
            license_key: { status: 'active' },
            meta: { product_id: '42' },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;
    expect(await new StoreClient({ fetch: lemon }).check('lemonsqueezy', '42', 'K')).toBe('valid');
    expect((sent?.body as URLSearchParams).toString()).toBe('license_key=K');
    expect(sent?.redirect).toBe('error');
  });

  describe('without a fetch given', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('uses the global fetch', async () => {
      const urls: string[] = [];
      vi.stubGlobal('fetch', (url: string) => {
        urls.push(url);
        return Promise.resolve(new Response(JSON.stringify(purchase()), { status: 200 }));
      });
      expect(await new StoreClient().check('gumroad', 'p1', 'K')).toBe('valid');
      expect(urls).toEqual([STORE_URLS.gumroad]);
    });
  });

  it('Gumroad: a success without a purchase is no purchase', () => {
    expect(gumroadAnswer({ success: true }, 'p1')).toBe('invalid');
    // Gumroad checked the product itself (it was in the request): a purchase that doesn't
    // repeat its product id is still that product's.
    expect(gumroadAnswer({ success: true, purchase: { refunded: false } }, 'p1')).toBe('valid');
  });

  it('Lemon Squeezy: no product or no key status is not valid', () => {
    expect(lemonAnswer({ valid: true, license_key: { status: 'active' } }, '42')).toBe('invalid');
    expect(lemonAnswer({ valid: true, meta: { product_id: 42 } }, '42')).toBe('invalid');
  });
});

describe('TC-MK-010 Dotpane keys', () => {
  it('match the key pattern and don’t repeat', () => {
    const keys = Array.from({ length: 500 }, newKey);
    for (const k of keys) expect(k).toMatch(MARKET.keyPattern);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
