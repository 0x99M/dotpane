import type { Metadata } from 'next';

import { GalleryView } from '../../../features/gallery/GalleryView.tsx';

export const metadata: Metadata = { title: 'Gallery' };

export default async function GalleryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tag, q } = await searchParams;
  return (
    <GalleryView
      initialTag={typeof tag === 'string' && tag !== '' ? tag : undefined}
      initialText={typeof q === 'string' && q !== '' ? q : undefined}
    />
  );
}
