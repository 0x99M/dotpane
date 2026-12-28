'use client';
// A Marketplace copy's update (FR-15.7): the seller's newer version becomes the pane's next
// version. Earlier versions stay in its history; changes not saved as a version block it, so
// nothing is ever overwritten.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';

export interface CopyToUpdate {
  paneId: string;
  name: string;
  version: number;
  latestVersion: number;
  seller: string | null;
}

export function UpdateCopyDialog({
  copy,
  onOpenChange,
}: {
  copy: CopyToUpdate | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  // LR-50: what the new version adds, shown before anything changes; the update names it.
  const offer = useQuery({
    queryKey: ['copy-update', copy?.paneId, copy?.latestVersion],
    queryFn: () => api.call(endpoints.copyUpdateOffer, { params: { id: copy?.paneId ?? '' } }),
    enabled: copy !== undefined,
    retry: false,
  });
  const update = useMutation({
    mutationFn: (paneId: string) =>
      api.call(endpoints.updateCopy, {
        params: { id: paneId },
        body: offer.data === undefined ? {} : { version: offer.data.latestVersion },
      }),
    onSuccess: (r, paneId) => {
      void client.invalidateQueries({ queryKey: ['panes'] });
      void client.invalidateQueries({ queryKey: ['panes', paneId] });
      onOpenChange(false);
      toast({ title: `Updated to v${String(r.version)}` });
    },
  });
  return (
    <Dialog
      open={copy !== undefined}
      onOpenChange={(open) => {
        update.reset();
        onOpenChange(open);
      }}
      title={`Update ${copy?.name ?? 'this pane'} to v${String(copy?.latestVersion ?? '')}?`}
      ruled
      description={`${copy?.seller ?? 'The seller'} published a new version (you have v${String(copy?.version ?? '')}). It becomes the pane’s next version: your earlier versions stay in its history, and every canvas using it runs the new one. Changes you haven’t saved as a version must be saved first.`}
      footer={
        <>
          <Button
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Not now
          </Button>
          <Button
            variant="primary"
            loading={update.isPending}
            disabled={offer.isPending}
            onClick={() => {
              if (copy !== undefined) update.mutate(copy.paneId);
            }}
          >
            Update
          </Button>
        </>
      }
    >
      {offer.data !== undefined &&
        (offer.data.addedHosts.length > 0 || offer.data.addedSlots.length > 0) && (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-control bg-surface-muted p-3 text-sm"
          >
            {offer.data.addedHosts.length > 0 && (
              <p>
                This version also calls:{' '}
                {offer.data.addedHosts.map((h) => (
                  <code key={h} className="mr-1 break-all">
                    {h}
                  </code>
                ))}
              </p>
            )}
            {offer.data.addedSlots.length > 0 && (
              <p>It also asks for: {offer.data.addedSlots.join(', ')}</p>
            )}
            <p className="text-muted">
              Your keys connected to this pane would be sent to what it calls. Update only if you
              trust the seller with them.
            </p>
          </div>
        )}
      {update.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(update.error)}
        </p>
      )}
    </Dialog>
  );
}
