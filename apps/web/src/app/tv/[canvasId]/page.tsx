import { runtimeFrameUrl } from '@dotpane/frame-host';
import type { Metadata } from 'next';

import { RuntimeProvider } from '../../../components/RuntimeContext.tsx';
import { config } from '../../../config.ts';
import { OwnerTvView } from '../../../features/tv/OwnerTvView.tsx';

export const metadata: Metadata = { title: 'TV mode' };

/** FR-18.1: the signed-in owner's canvas in TV mode, outside the sidebar shell (the proxy requires a session). */
export default async function TvPage({ params }: { params: Promise<{ canvasId: string }> }) {
  const { canvasId } = await params;
  const runtimeUrl = runtimeFrameUrl(
    config().usercontentOrigin,
    process.env.DOTPANE_RUNTIME_BUILD_ID ?? '',
  );
  return (
    <RuntimeProvider value={{ runtimeUrl }}>
      <OwnerTvView canvasId={canvasId} />
    </RuntimeProvider>
  );
}
