// TC-WL-041 (FR-21.14): the second line of the side menu's "Public canvas" row.
import type { WallMine } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { WALL_NAV_PLAIN, wallNav } from './wall-nav.ts';

const mine = (drawnToday: number, entry: { onWallToday: boolean; isPublic?: boolean } | null) =>
  ({ drawnToday, entry }) as unknown as Pick<WallMine, 'drawnToday' | 'entry'>;

describe('the side menu’s line about the public canvas (FR-21.14)', () => {
  it('TC-WL-041 says how many panes are on the wall, and first of all where the user’s own pane is (OQ-160)', () => {
    expect(wallNav(mine(9, null))).toEqual({ line: '9 panes on the wall', live: true });
    expect(wallNav(mine(1, { onWallToday: false }))).toEqual({
      line: '1 pane on the wall',
      live: true,
    });
    expect(wallNav(mine(9, { onWallToday: true, isPublic: true }))).toEqual({
      line: 'Your pane is in today’s first rows',
      live: true,
    });
    expect(wallNav(mine(9, { onWallToday: false, isPublic: true }))).toEqual({
      line: 'Your pane is on the wall',
      live: true,
    });
  });

  it('TC-WL-041 with no wall today it asks for a pane, or says there is none yet; unknown, it says the plain line', () => {
    expect(wallNav(mine(0, null))).toEqual({ line: 'Add your pane', live: false });
    expect(wallNav(mine(0, { onWallToday: false }))).toEqual({
      line: 'Nothing on the wall yet',
      live: false,
    });
    // A pane can't be "on the wall today" on a day with no wall: the count is what is believed.
    expect(wallNav(mine(0, { onWallToday: true })).line).toBe('Nothing on the wall yet');
    expect(wallNav(undefined)).toEqual({ line: WALL_NAV_PLAIN, live: false });
    expect(WALL_NAV_PLAIN).toBe('Show what you make');
  });
});
