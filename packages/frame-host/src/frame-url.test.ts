// TC-RT-054 (SEC-27, SEC-32): the URL the app loads a pane's frame from.
import { describe, expect, it } from 'vitest';

import { frameUrlFor } from './frame-host.ts';

describe('the frame URL (SEC-27, SEC-32)', () => {
  const RUNTIME = 'https://uc.test/runtime/v1/abc/frame.html';

  it('TC-RT-054 names the pane’s hosts, and asks for pictures from them only when the code is someone else’s', () => {
    // The user's own code or the Gallery's: any picture, as before SEC-32.
    expect(frameUrlFor(RUNTIME, [], 'any')).toBe(RUNTIME);
    expect(frameUrlFor(RUNTIME, ['b.example.com', 'a.example.com'], 'any')).toBe(
      `${RUNTIME}?net=a.example.com%2Cb.example.com`,
    );
    // Someone else's code: `pic=net`, also when it declares no host at all.
    expect(frameUrlFor(RUNTIME, [], 'declared')).toBe(`${RUNTIME}?pic=net`);
    expect(frameUrlFor(RUNTIME, ['b.example.com', 'a.example.com'], 'declared')).toBe(
      `${RUNTIME}?net=a.example.com%2Cb.example.com&pic=net`,
    );
    // The same hosts in another order make the same URL, so the frame is not loaded again.
    expect(frameUrlFor(RUNTIME, ['a.example.com', 'b.example.com'], 'declared')).toBe(
      frameUrlFor(RUNTIME, ['b.example.com', 'a.example.com'], 'declared'),
    );
  });

  it('TC-RT-059 asks for the public site above the app only when told to (OQ-147)', () => {
    // The wall window's frames: no hosts, pictures from nowhere else, and `in=site`.
    expect(frameUrlFor(RUNTIME, [], 'declared', 'site')).toBe(`${RUNTIME}?pic=net&in=site`);
    // Everywhere else nothing is added: every address the app used before is unchanged.
    expect(frameUrlFor(RUNTIME, [], 'declared', 'app')).toBe(`${RUNTIME}?pic=net`);
    expect(frameUrlFor(RUNTIME, [], 'any', 'app')).toBe(RUNTIME);
    expect(frameUrlFor(RUNTIME, ['a.example.com'], 'any')).not.toContain('in=');
  });
});
