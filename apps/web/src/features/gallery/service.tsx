// What a Gallery pane depends on outside Dotpane (FR-13.4, OQ-98): the service it calls is
// someone else's, with its own plan, limits and terms, and it can change or stop. Shown on the
// pane's page and in "Use this pane", with the pane's own note when it has one.
import type { GalleryEntry } from '@dotpane/shared';

export type ServiceKind = 'none' | 'public' | 'account';

/** A pane with a secret uses the user's account somewhere; one that calls out without, a public service. */
export function serviceKind(entry: Pick<GalleryEntry, 'manifest'>): ServiceKind {
  if (Object.keys(entry.manifest.secrets).length > 0) return 'account';
  return entry.manifest.network.length > 0 ? 'public' : 'none';
}

export const SERVICE_TEXT: Record<Exclude<ServiceKind, 'none'>, string> = {
  account:
    'It uses your own account with the service it calls. That service’s plan, limits, charges and terms apply to you, and its calls count against your allowance there. If the service changes or stops its API, this pane can stop working.',
  public:
    'It uses a free public service, with no key. Dotpane doesn’t run it: its data, limits and terms are its own. If it slows down, limits Dotpane or stops, this pane shows older data or stops working.',
};

/** The service text and the pane's note, or null for a pane that never calls out and has no note. */
export function ServiceInfo({
  entry,
  className,
}: {
  entry: Pick<GalleryEntry, 'manifest' | 'note'>;
  className?: string;
}) {
  const kind = serviceKind(entry);
  if (kind === 'none' && entry.note === null) return null;
  return (
    <div className={className}>
      {kind !== 'none' && <p>{SERVICE_TEXT[kind]}</p>}
      {entry.note !== null && (
        <p className={kind === 'none' ? undefined : 'mt-1'}>
          <b>Good to know:</b> {entry.note}
        </p>
      )}
    </div>
  );
}
