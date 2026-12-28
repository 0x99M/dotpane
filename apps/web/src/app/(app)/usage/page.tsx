import type { Metadata } from 'next';

import { UsageView } from '../../../features/usage/UsageView.tsx';

export const metadata: Metadata = { title: 'Usage' };

export default function UsagePage() {
  return <UsageView />;
}
