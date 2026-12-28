import type { Metadata } from 'next';

import { InviteView } from '../../../features/invite/InviteView.tsx';

export const metadata: Metadata = { title: 'Invite friends' };

export default function InvitePage() {
  return <InviteView />;
}
