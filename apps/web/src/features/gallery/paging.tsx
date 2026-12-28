// FR-13.1: the Gallery's lists show a page of panes at a time, with "Show more" for the rest,
// so hundreds of cards aren't drawn at once. A new search starts again from the first page.
import { useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';

export const GALLERY_PAGE = 48;

/** How many to show for `key` (the search), and a way to show one more page. */
export function useShowMore(key: string): { count: number; more: () => void } {
  const [state, setState] = useState({ key, count: GALLERY_PAGE });
  let count = state.count;
  if (state.key !== key) {
    count = GALLERY_PAGE;
    setState({ key, count });
  }
  return {
    count,
    more: () => {
      setState({ key, count: count + GALLERY_PAGE });
    },
  };
}

/** "Show 48 more", or nothing when every pane is shown. */
export function ShowMore({
  total,
  count,
  onMore,
}: {
  total: number;
  count: number;
  onMore: () => void;
}) {
  const left = total - count;
  if (left <= 0) return null;
  return (
    <div className="flex items-center gap-3">
      <Button variant="secondary" size="sm" onClick={onMore}>
        Show {Math.min(left, GALLERY_PAGE)} more
      </Button>
      <span className="text-sm text-muted">
        {count} of {total} shown
      </span>
    </div>
  );
}
