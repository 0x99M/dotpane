import type { Metadata } from 'next';

import { WallMineView } from '../../../../features/wall/WallMineView.tsx';

export const metadata: Metadata = { title: 'Your public pane' };

/** FR-21.1: the signed-in user's own pane on the public canvas. */
export default function WallMinePage() {
  return <WallMineView />;
}
