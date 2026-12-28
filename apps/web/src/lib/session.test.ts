// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { leaveForSignIn } from './session.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('leaveForSignIn', () => {
  it('loads /sign-in, unless already there', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { pathname: '/account', assign });
    leaveForSignIn();
    vi.stubGlobal('location', { pathname: '/sign-in', assign });
    leaveForSignIn();
    expect(assign).toHaveBeenCalledExactlyOnceWith('/sign-in');
  });
});
