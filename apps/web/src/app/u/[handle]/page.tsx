import type { Metadata } from 'next';

import { SellerView } from '../../../features/market/SellerView.tsx';

export const metadata: Metadata = { title: 'Seller' };

/** FR-15.1: a seller's public page; it renders without a session (PUBLIC_PAGE_PREFIXES). */
export default async function SellerPage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  return <SellerView handle={decodeURIComponent(handle)} />;
}
