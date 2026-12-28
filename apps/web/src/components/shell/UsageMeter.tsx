'use client';
// The sidebar's usage meter (UI-BASIC §2): "42,180 / 100,000 this month". On Free it shows the
// calls with a key instead, which are counted once (OQ-136): "1,240 / 10,000, once".
import { onceText, usageText } from '../../lib/format.ts';
import { useCallsOnce, useMe } from '../../lib/hooks.ts';
import { Meter } from '../ui/Meter.tsx';

export function UsageMeter() {
  const me = useMe();
  const once = useCallsOnce();
  if (me.data === undefined) return null;
  if (me.data.plan === 'free') {
    if (once === undefined) return null;
    return (
      <div className="rounded-control bg-surface-muted px-3 py-3">
        <Meter
          label="Calls with a key"
          value={once.used}
          max={once.limit}
          valueText={onceText(once.used, once.limit)}
        />
      </div>
    );
  }
  const { proxyCalls } = me.data.usage;
  const limit = me.data.limits.proxyMonthly;
  return (
    <div className="rounded-control bg-surface-muted px-3 py-3">
      <Meter
        label="Proxy calls"
        value={proxyCalls}
        max={limit}
        valueText={usageText(proxyCalls, limit)}
      />
    </div>
  );
}
