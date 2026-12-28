import { runtimeFrameUrl } from '@dotpane/frame-host';
import type { Metadata } from 'next';

import { RuntimeProvider } from '../../../components/RuntimeContext.tsx';
import { config } from '../../../config.ts';
import { SharedCanvasView } from '../../../features/share-link/SharedCanvasView.tsx';

export const metadata: Metadata = { title: 'Shared canvas', referrer: 'no-referrer' };

/**
 * FR-17.2: a read-only link; it renders without a session (PUBLIC_PAGE_PREFIXES). `?tv=1` shows
 * it in TV mode (FR-18.1).
 */
export default async function SharedCanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const { tv } = await searchParams;
  const runtimeUrl = runtimeFrameUrl(
    config().usercontentOrigin,
    process.env.DOTPANE_RUNTIME_BUILD_ID ?? '',
  );
  return (
    <RuntimeProvider value={{ runtimeUrl }}>
      <SharedCanvasView token={token} tv={tv === '1'} />
    </RuntimeProvider>
  );
}
