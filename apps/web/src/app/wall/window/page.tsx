import { runtimeFrameUrl } from '@dotpane/frame-host';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RuntimeProvider } from '../../../components/RuntimeContext.tsx';
import { config } from '../../../config.ts';
import { WallWindowView } from '../../../features/wall/WallWindowView.tsx';

/** The public canvas itself is the page to list (FR-21.12); this is only a view of it. */
export function generateMetadata(): Metadata {
  return {
    title: 'The public canvas',
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
    alternates: { canonical: `${config().appOrigin}/wall` },
  };
}

/**
 * OQ-147: today's wall alone, for the public site to show inside its landing page. It is the one
 * page of the app that another page may frame, and only the site may (SEC-17; the header is set
 * in server/proxy-handler.ts). It reads no cookie and offers nothing that acts on an account:
 * the day's panes, running with no way out as on the public canvas (SEC-35), and links that open
 * the public canvas in the whole tab. Where no site is named there is no such page.
 */
export default function WallWindowPage() {
  const { siteOrigin, usercontentOrigin, wallWindowMinPanes } = config();
  if (siteOrigin === undefined) notFound();
  const runtimeUrl = runtimeFrameUrl(usercontentOrigin, process.env.DOTPANE_RUNTIME_BUILD_ID ?? '');
  return (
    <RuntimeProvider value={{ runtimeUrl }}>
      <WallWindowView siteOrigin={siteOrigin} minPanes={wallWindowMinPanes} />
    </RuntimeProvider>
  );
}
