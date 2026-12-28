import { describe, expect, it } from 'vitest';

import { isReservedHandle, SaveSellerProfileRequestSchema } from './market.ts';

describe('seller handles (LR-53)', () => {
  it('TC-MK-026 handles that read as Dotpane or as a role are refused; ordinary ones pass', () => {
    for (const bad of [
      'dotpane',
      'dotpane-official',
      'd0tpane',
      'dotpaneteam',
      'the-dotpane-store',
      'official',
      'support-team',
      'admin',
      'security',
      'gallery',
      'staff',
      'help',
      'billing',
    ])
      expect(isReservedHandle(bad), bad).toBe(true);
    for (const ok of ['steamboat', 'ada-panes', 'weather-works', 'helpful-hen', 'galleryofone'])
      expect(isReservedHandle(ok), ok).toBe(false);
    const parsed = SaveSellerProfileRequestSchema.safeParse({
      handle: 'Dotpane-Official',
      displayName: 'x',
      bio: '',
      storeUrl: null,
    });
    expect(parsed.success).toBe(false);
  });
});
