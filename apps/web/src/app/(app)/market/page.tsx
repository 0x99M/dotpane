import type { Metadata } from 'next';

import { MarketView } from '../../../features/market/MarketView.tsx';

export const metadata: Metadata = { title: 'Marketplace' };

export default function MarketPage() {
  return <MarketView />;
}
