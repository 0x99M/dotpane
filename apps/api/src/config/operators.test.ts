// TEST-PLAN §3.31 (DK): the operator list is the api's own setting, read strictly (SEC-36).
import { describe, expect, it } from 'vitest';

import { parseOperators } from './env.ts';

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

describe('the operator list (SEC-36)', () => {
  it('TC-DK-003 reads address:secret pairs, lower-cases the address, and refuses anything else whole', () => {
    expect(parseOperators(undefined)?.size).toBe(0);
    const one = parseOperators(`You@Example.com:${SECRET}`);
    expect([...(one?.keys() ?? [])]).toEqual(['you@example.com']);
    expect(one?.get('you@example.com')).toHaveLength(20);
    expect([
      ...(parseOperators(`a@example.com:${SECRET}, b@example.com:${SECRET}`)?.keys() ?? []),
    ]).toEqual(['a@example.com', 'b@example.com']);

    // One bad pair refuses the whole list: a desk is never opened by a setting half read.
    for (const bad of [
      'you@example.com',
      `:${SECRET}`,
      `not-an-address:${SECRET}`,
      'you@example.com:',
      'you@example.com:not base32!',
      // A secret shorter than 160 bits.
      'you@example.com:JBSWY3DPEHPK3PXP',
      // The same address twice.
      `a@example.com:${SECRET},a@example.com:${SECRET}`,
      `a@example.com:${SECRET},`,
    ])
      expect(parseOperators(bad), bad).toBeUndefined();
  });
});
