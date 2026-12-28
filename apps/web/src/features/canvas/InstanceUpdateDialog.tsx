'use client';
// LR-59 (OQ-114): a placed pane with keys connected runs the version they were connected to. A
// newer version saved elsewhere (by an AI agent) waits here: the dialog says what it adds, and
// only "Run it" moves the pane on, to the version shown.
//
// What the new version adds is the first thing to see (OQ-125;
// `docs/design/app/revamp/RunVersionGlance.dc.html`): each new host or key is a row marked New,
// the warning about the user's keys is in the warning colour, and "Run" is not the lime button
// while there is something new. A version that adds nothing says so in green.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog, DialogBar, QUIET_ACTION } from '../../components/ui/Dialog.tsx';
import { Icon, type IconName } from '../../components/ui/Icon.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';

export interface PlacementToUpdate {
  instanceId: string;
  /** For the way to its code, "Open in editor". */
  paneId: string;
  name: string;
  version: number;
  /** The Gallery pane it is a copy of, for its picture. */
  gallerySlug?: string | null | undefined;
}

/** One thing the new version adds, marked New. */
function Added({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <p className="flex min-h-[52px] items-center gap-3 rounded-control bg-surface-muted px-3.5 py-2 text-sm">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-surface">
        <Icon name={icon} size={18} />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      <span className="shrink-0 rounded-pill bg-warning-soft px-2.5 py-0.5 text-[11px] font-extrabold text-warning">
        New
      </span>
    </p>
  );
}

export function InstanceUpdateDialog({
  placement,
  canvasKey,
  onOpenChange,
}: {
  placement: PlacementToUpdate | undefined;
  canvasKey: readonly unknown[];
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const offer = useQuery({
    queryKey: ['instance-update', placement?.instanceId],
    queryFn: () =>
      api.call(endpoints.instanceUpdate, { params: { id: placement?.instanceId ?? '' } }),
    enabled: placement !== undefined,
    retry: false,
    staleTime: 0,
  });
  const accept = useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      api.call(endpoints.acceptInstanceUpdate, { params: { id }, body: { version } }),
    onSuccess: (instance) => {
      void client.invalidateQueries({ queryKey: canvasKey });
      void client.invalidateQueries({ queryKey: ['instance-update', instance.id] });
      onOpenChange(false);
      toast({ title: `${instance.paneName} runs v${String(instance.versionNumber ?? '')}` });
    },
  });
  const next = offer.data?.version ?? null;
  const adds =
    offer.data !== undefined &&
    (offer.data.addedHosts.length > 0 || offer.data.addedSlots.length > 0);
  return (
    <Dialog
      open={placement !== undefined}
      onOpenChange={(open) => {
        accept.reset();
        onOpenChange(open);
      }}
      title={`Run ${placement?.name ?? 'this pane'} v${String(next ?? '')}?`}
      description={`Now running v${String(placement?.version ?? '')}`}
      lead={<PaneLead name={placement?.name ?? ''} slug={placement?.gallerySlug} />}
    >
      <p className="text-sm text-muted">
        This pane has your keys connected, so it keeps running v{String(placement?.version ?? '')}{' '}
        until you choose the newer version. It was saved outside the editor, for example by an AI
        agent.
      </p>
      {offer.isSuccess && next === null && (
        <p className="text-sm text-muted">There is no newer version to run.</p>
      )}
      {adds && (
        <div role="status" className="flex flex-col gap-2">
          <h3 className="text-[13px] font-bold">What v{String(next ?? '')} adds</h3>
          {offer.data.addedHosts.length > 0 && (
            <Added icon="globe">
              This version also calls:{' '}
              {/* A comma between them, so two hosts are never read as one. */}
              {offer.data.addedHosts.map((h, n) => (
                <span key={h}>
                  {n > 0 && ', '}
                  <code className="font-bold [overflow-wrap:anywhere]">{h}</code>
                </span>
              ))}
            </Added>
          )}
          {offer.data.addedSlots.length > 0 && (
            <Added icon="key">
              It also asks for:{' '}
              <span className="font-bold">{offer.data.addedSlots.join(', ')}</span>
            </Added>
          )}
          <p className="mt-2 rounded-control bg-warning-soft px-3.5 py-3 text-[13px] font-semibold text-warning">
            Your keys connected to this pane would be sent to what it calls. Run it only if you
            trust the code; you can read it in the editor first.
          </p>
        </div>
      )}
      {offer.isSuccess && next !== null && !adds && (
        <p className="flex items-center gap-2.5 rounded-control bg-success-soft px-3.5 py-3 text-sm font-bold text-success">
          <Icon name="check" size={16} />
          It calls no new host and asks for no new key.
        </p>
      )}
      {(offer.isError || accept.isError) && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(offer.error ?? accept.error)}
        </p>
      )}
      <DialogBar>
        {placement !== undefined && (
          <Link href={`/panes/${placement.paneId}`} className={QUIET_ACTION}>
            <Icon name="pencil" size={16} />
            Open in editor
          </Link>
        )}
        <span className="flex-1" />
        <Button
          className="max-sm:px-4"
          onClick={() => {
            onOpenChange(false);
          }}
        >
          Not now
        </Button>
        {/* Lime only when the new version reaches nothing new. */}
        <Button
          variant={adds ? 'ink' : 'primary'}
          className="ml-1 max-sm:px-4"
          loading={accept.isPending}
          disabled={next === null}
          onClick={() => {
            if (placement !== undefined && next !== null)
              accept.mutate({ id: placement.instanceId, version: next });
          }}
        >
          Run v{String(next ?? '')}
        </Button>
      </DialogBar>
    </Dialog>
  );
}
