import type { Metadata } from 'next';

import { GroupsView } from '../../../../features/sharing/GroupsView.tsx';

export const metadata: Metadata = { title: 'Groups' };

/** FR-20.2: the owner's saved groups to share canvases with. */
export default function GroupsPage() {
  return <GroupsView />;
}
