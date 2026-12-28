import type { Metadata } from 'next';

import { GalleryPaneView } from '../../../../features/gallery/GalleryPaneView.tsx';

export const metadata: Metadata = { title: 'Gallery pane' };

export default async function GalleryPanePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <GalleryPaneView slug={slug} />;
}
