// TC-AU-039 (LR-77): the per-address limit's key drops a +tag, and leaves anything else alone.
import { describe, expect, it } from 'vitest';

import { withoutTag } from './magic-link.service.ts';

describe('withoutTag (LR-77)', () => {
  it('TC-AU-039 drops the +tag of the local part only', () => {
    expect(withoutTag('you+tag@example.com')).toBe('you@example.com');
    expect(withoutTag('you+a+b@example.com')).toBe('you@example.com');
    expect(withoutTag('you@example.com')).toBe('you@example.com');
    // A local part that starts with + keeps it: there is nothing before the tag.
    expect(withoutTag('+tag@example.com')).toBe('+tag@example.com');
    // Not an address: unchanged.
    expect(withoutTag('no-at-sign')).toBe('no-at-sign');
    expect(withoutTag('@example.com')).toBe('@example.com');
  });
});
