import { runtimeFrameUrl } from '@dotpane/frame-host';
import type { Metadata } from 'next';

import { RuntimeProvider } from '../../../../components/RuntimeContext.tsx';
import { config } from '../../../../config.ts';
import { ViewerTvView } from '../../../../features/sharing/ViewerCanvasView.tsx';

export const metadata: Metadata = { title: 'TV mode', referrer: 'no-referrer' };

/** FR-18.1, FR-20.4: a canvas shared with the signed-in user, in TV mode (the proxy requires a session). */
export default async function SharedTvPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const runtimeUrl = runtimeFrameUrl(
    config().usercontentOrigin,
    process.env.DOTPANE_RUNTIME_BUILD_ID ?? '',
  );
  return (
    <RuntimeProvider value={{ runtimeUrl }}>
      <ViewerTvView id={id} />
    </RuntimeProvider>
  );
}
