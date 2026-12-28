'use client';
// Rename a pane from My panes (OQ-116, screen 10). The name is the user's for any pane, a
// Gallery copy or a bought one included; canvases show the new name at once.
import { PANE } from '@dotpane/shared/constants';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { PaneLead } from '../../components/ui/PaneThumb.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';

export function RenamePaneDialog({
  pane,
  onOpenChange,
}: {
  pane: { id: string; name: string; gallerySlug?: string | null } | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [from, setFrom] = useState<string>();
  if (pane !== undefined && from !== pane.id) {
    setFrom(pane.id);
    setName(pane.name);
  }
  const rename = useMutation({
    mutationFn: () =>
      api.call(endpoints.renamePane, {
        params: { id: pane?.id ?? '' },
        body: { name: name.trim() },
      }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['panes'] }),
        client.invalidateQueries({ queryKey: ['canvases'] }),
      ]);
      close();
    },
  });
  const close = () => {
    onOpenChange(false);
    setFrom(undefined);
    rename.reset();
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() === '') return;
    if (name.trim() === pane?.name) close();
    else rename.mutate();
  };
  return (
    <Dialog
      open={pane !== undefined}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Rename pane"
      // Which pane, in the title row (OQ-126): its tile and the name it has now.
      description={pane?.name ?? ''}
      lead={<PaneLead name={pane?.name ?? ''} slug={pane?.gallerySlug} />}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Input
          label="Name"
          value={name}
          maxLength={PANE.maxNameLength}
          required
          autoFocus
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        {rename.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(rename.error)}
          </p>
        )}
        <DialogBar>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" className="ml-1" loading={rename.isPending}>
            Rename
          </Button>
        </DialogBar>
      </form>
    </Dialog>
  );
}
