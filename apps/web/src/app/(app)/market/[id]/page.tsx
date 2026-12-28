import type { Metadata } from 'next';

import { ListingView } from '../../../../features/market/ListingView.tsx';

export const metadata: Metadata = { title: 'Marketplace pane' };

export default async function MarketListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ListingView id={id} />;
}
