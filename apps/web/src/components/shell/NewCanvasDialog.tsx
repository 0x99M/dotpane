'use client';
import type { CanvasKind } from '@dotpane/shared';
import { CANVAS } from '@dotpane/shared/constants';
import { type SubmitEvent, useState } from 'react';

import { errorMessage } from '../../lib/api/index.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog, DialogBar } from '../ui/Dialog.tsx';
import { Input } from '../ui/Input.tsx';
import { KindPicker } from './KindPicker.tsx';
import { useCreateCanvas } from './useCreateCanvas.ts';

export function NewCanvasDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CanvasKind>('dashboard');
  const create = useCreateCanvas(() => {
    close();
  });

  /** Every way of closing (Cancel, Escape, ×, success) starts the next one from scratch. */
  function close() {
    onOpenChange(false);
    setName('');
    setKind('dashboard');
    create.reset();
  }

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() === '') return;
    create.mutate({ name: name.trim(), kind });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      title="New canvas"
      ruled
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Input
          label="Name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
          }}
          maxLength={CANVAS.maxNameLength}
          placeholder="For example, Home"
          required
          autoFocus
          {...(create.isError ? { error: errorMessage(create.error) } : {})}
        />
        <KindPicker value={kind} onChange={setKind} compact="narrow" />
        <DialogBar>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" className="ml-1" loading={create.isPending}>
            Create canvas
          </Button>
        </DialogBar>
      </form>
    </Dialog>
  );
}
