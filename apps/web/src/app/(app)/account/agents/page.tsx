import type { Metadata } from 'next';

import { AgentsSection } from '../../../../features/account/AgentsSection.tsx';
import { SettingsShell } from '../../../../features/account/SettingsShell.tsx';

export const metadata: Metadata = { title: 'AI agents' };

/** Settings → AI agents (FR-14; OQ-116, screen 18). */
export default function AgentsPage() {
  return (
    <SettingsShell section="agents">
      <AgentsSection />
    </SettingsShell>
  );
}
