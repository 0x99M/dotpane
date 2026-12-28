import type { Metadata } from 'next';

import { PanesView } from '../../../features/panes/PanesView.tsx';

export const metadata: Metadata = { title: 'My panes' };

export default function PanesPage() {
  return <PanesView />;
}
