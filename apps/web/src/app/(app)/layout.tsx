import { runtimeFrameUrl } from '@dotpane/frame-host';
import type { ReactNode } from 'react';

import { RuntimeProvider } from '../../components/RuntimeContext.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { config } from '../../config.ts';

/** Signed-in pages: the sidebar shell (the proxy has already checked for a session cookie). */
export default function AppLayout({ children }: { children: ReactNode }) {
  const runtimeUrl = runtimeFrameUrl(
    config().usercontentOrigin,
    process.env.DOTPANE_RUNTIME_BUILD_ID ?? '',
  );
  return (
    <RuntimeProvider value={{ runtimeUrl }}>
      <AppShell>{children}</AppShell>
    </RuntimeProvider>
  );
}
