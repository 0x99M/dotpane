// LR-88: the notice a pane shows when its saved data didn't load or a change wasn't saved.
import { describe, expect, it } from 'vitest';

import { storageText } from './PaneFrame.tsx';

describe('storageText (LR-88)', () => {
  it('TC-STO-010 says what failed and what to do, without the code', () => {
    expect(storageText({ problem: 'not_loaded', code: 'SERVICE_BUSY' })).toBe(
      "This pane's saved data didn't load, so nothing is saved over it. Reload the pane to try again.",
    );
    expect(storageText({ problem: 'not_saved', code: 'STORAGE_NOT_LOADED' })).toMatch(
      /^A change wasn't saved: this pane's saved data didn't load\./u,
    );
    expect(storageText({ problem: 'not_saved', code: 'LIMIT_REACHED' })).toBe(
      "A change wasn't saved: this pane's storage is full.",
    );
    expect(storageText({ problem: 'not_saved', code: 'VALIDATION_FAILED' })).toMatch(/too large/u);
    expect(storageText({ problem: 'not_saved', code: 'INTERNAL' })).toBe(
      "A change wasn't saved. Try again in a moment.",
    );
  });
});
