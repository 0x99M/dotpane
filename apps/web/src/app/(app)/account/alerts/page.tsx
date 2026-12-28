import type { Metadata } from 'next';

import { AlertsSection } from '../../../../features/account/AlertsSection.tsx';
import { SettingsShell } from '../../../../features/account/SettingsShell.tsx';

export const metadata: Metadata = { title: 'Alerts' };

/** Settings → Alerts (FR-19; OQ-116, screen 18). */
export default function AlertsPage() {
  return (
    <SettingsShell section="alerts">
      <AlertsSection />
    </SettingsShell>
  );
}
