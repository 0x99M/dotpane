import { runtimeFrameUrl } from '@dotpane/frame-host';
import { AUTH } from '@dotpane/shared/constants';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import { RuntimeProvider } from '../../components/RuntimeContext.tsx';
import { config } from '../../config.ts';
import { WallView } from '../../features/wall/WallView.tsx';

/**
 * FR-21.12: the one page of the app that search engines may list. Everything on it is public
 * and reviewed; `/wall?pane=…` is the same page, so the address without it is the one to list.
 */
export function generateMetadata(): Metadata {
  return {
    title: 'The public canvas',
    description:
      'Products, services and portfolios from people who use Dotpane: one small pane each, on a wall drawn fresh every day.',
    referrer: 'no-referrer',
    robots: { index: true, follow: true },
    alternates: { canonical: `${config().appOrigin}/wall` },
  };
}

/**
 * FR-21: the public canvas; it renders without a session (PUBLIC_PAGES). Whether there is a
 * session cookie only decides what the page offers ("Your pane", or "Sign in"): everything it
 * shows is public. `?pane=<id>` opens one pane.
 */
export default async function WallPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { pane } = await searchParams;
  const signedIn = (await cookies()).has(AUTH.sessionCookie);
  const runtimeUrl = runtimeFrameUrl(
    config().usercontentOrigin,
    process.env.DOTPANE_RUNTIME_BUILD_ID ?? '',
  );
  const openId = typeof pane === 'string' && /^[0-9a-f-]{36}$/u.test(pane) ? pane : undefined;
  return (
    <RuntimeProvider value={{ runtimeUrl }}>
      <WallView signedIn={signedIn} openId={openId} />
    </RuntimeProvider>
  );
}
