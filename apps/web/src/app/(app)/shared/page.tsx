import type { Metadata } from 'next';

import { SharedWithYouView } from '../../../features/sharing/SharedWithYou.tsx';

export const metadata: Metadata = { title: 'Shared with you' };

/** FR-20.4: every canvas shared with the signed-in user. */
export default function SharedPage() {
  return <SharedWithYouView />;
}
