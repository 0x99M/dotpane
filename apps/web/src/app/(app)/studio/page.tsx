import type { Metadata } from 'next';

import { StudioView } from '../../../features/studio/StudioView.tsx';

export const metadata: Metadata = { title: 'Seller studio' };

export default function StudioPage() {
  return <StudioView />;
}
