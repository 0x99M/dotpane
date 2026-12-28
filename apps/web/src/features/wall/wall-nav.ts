// The side menu's "Public canvas" row (FR-21.14, OQ-148): a second line that says how many panes
// are on the wall, and where the user's own pane is today (OQ-160). One read, of the user's own page of the public
// canvas (a session route), kept for five minutes so the menu asks once a visit and not once a
// page. It never reads the public routes: those are limited per address, and the app's own menu
// must not spend a visitor's allowance.
import type { WallMine } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';

import { api, endpoints } from '../../lib/api/index.ts';
import { wallKeys } from './wall-keys.ts';

export interface WallNav {
  /** The row's second line. */
  line: string;
  /** The wall has panes: the row shows its dot. */
  live: boolean;
}

/** Before the wall is known, and whenever it can't be read. */
export const WALL_NAV_PLAIN = 'Show what you make';

export function wallNav(mine: Pick<WallMine, 'drawnToday' | 'entry'> | undefined): WallNav {
  if (mine === undefined) return { line: WALL_NAV_PLAIN, live: false };
  const drawn = mine.drawnToday;
  const live = drawn > 0;
  if (live && mine.entry?.onWallToday === true)
    return { line: 'Your pane is in today’s first rows', live };
  if (live && mine.entry?.isPublic === true) return { line: 'Your pane is on the wall', live };
  if (live)
    return {
      line: drawn === 1 ? '1 pane on the wall' : `${String(drawn)} panes on the wall`,
      live,
    };
  // No wall today. Someone with no pane of their own is asked for one; someone with one is told.
  return { line: mine.entry === null ? 'Add your pane' : 'Nothing on the wall yet', live };
}

export function useWallNav(): WallNav {
  const mine = useQuery({
    queryKey: wallKeys.mine,
    queryFn: () => api.call(endpoints.wallMine),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return wallNav(mine.data);
}
