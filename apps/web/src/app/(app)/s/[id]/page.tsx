import type { Metadata } from 'next';

import { ViewerCanvasView } from '../../../../features/sharing/ViewerCanvasView.tsx';

export const metadata: Metadata = { title: 'Shared canvas', referrer: 'no-referrer' };

/** FR-20.4: a canvas shared with the signed-in user, read-only. */
export default async function SharedCanvasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ViewerCanvasView id={id} />;
}
