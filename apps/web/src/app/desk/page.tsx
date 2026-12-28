import { runtimeFrameUrl } from '@dotpane/frame-host';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';

import { RuntimeProvider } from '../../components/RuntimeContext.tsx';
import { config } from '../../config.ts';
import { DeskView } from '../../features/desk/DeskView.tsx';

export const metadata: Metadata = {
  title: 'Desk',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

/**
 * The operator desk (FR-24, SEC-36). The page is there only for an operator: the server asks the
 * api, with this request's own cookie, whether the session's address is one, and anyone else is
 * given the app's ordinary missing page, with its 404, before a line of the desk is sent. The
 * api then checks every call again, and asks for a one-time code before it shows anything.
 */
export default async function DeskPage() {
  const cookie = (await cookies()).toString();
  // No answer from the api is the same as "no": the desk is shown only on a clear yes.
  const operator = await fetch(`${config().apiInternalUrl}/v1/desk`, {
    headers: { cookie, accept: 'application/json' },
    cache: 'no-store',
  }).then(
    (answer) => answer.ok,
    () => false,
  );
  if (!operator) notFound();
  const runtimeUrl = runtimeFrameUrl(
    config().usercontentOrigin,
    process.env.DOTPANE_RUNTIME_BUILD_ID ?? '',
  );
  return (
    <RuntimeProvider value={{ runtimeUrl }}>
      <DeskView />
    </RuntimeProvider>
  );
}
