'use client';
// Replacing a key and deleting one (OQ-116, screen 14; FR-08.2, FR-08.4).
import type { SecretSummary, SecretUsage } from '@dotpane/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { PaneThumb } from '../../components/ui/PaneThumb.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { Initial } from './Initial.tsx';
import { type KeyFields, KeyForm } from './KeyForm.tsx';
import { secretsKey } from './keys.ts';

export interface KeyDialogProps {
  secret: SecretSummary;
  /** The service's name, or the key's own for one the user made. */
  title: string;
  onClose: () => void;
}

/** A new value, or where it may be sent; the name stays. */
export function ReplaceKeyDialog({
  secret,
  title,
  details = false,
  onClose,
}: KeyDialogProps & { details?: boolean }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (fields: KeyFields) =>
      api.call(endpoints.updateSecret, {
        params: { id: secret.id },
        body:
          fields.value === ''
            ? { allowedHosts: fields.hosts, placement: fields.placement }
            : { value: fields.value, allowedHosts: fields.hosts, placement: fields.placement },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: secretsKey });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={details ? `Change the ${title} key` : `Replace the ${title} key`}
      // Which key, in the title row (OQ-127): its service's tile, its name and its last characters.
      description={`${secret.name} · ${secret.hint}`}
      lead={<Initial name={title} />}
    >
      <p className="text-sm text-muted">
        Panes that use it carry on with the new one. The old one is erased from Dotpane.
      </p>
      <KeyForm
        editing
        open={details}
        initial={{
          name: secret.name,
          hosts: [...secret.allowedHosts],
          placement: secret.placement,
        }}
        submitLabel="Save"
        secondary={<Button onClick={onClose}>Cancel</Button>}
        pending={save.isPending}
        error={save.error}
        onSubmit={(fields) => {
          save.mutate(fields);
        }}
      />
    </Dialog>
  );
}

type Pane = Pick<SecretUsage['panes'][number], 'paneName' | 'canvasId' | 'canvasName'>;

export function PaneRows({ panes, label }: { panes: readonly Pane[]; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {panes.map((pane, i) => (
        <li
          key={`${pane.canvasId}:${pane.paneName}:${String(i)}`}
          className="flex items-center gap-3"
        >
          <PaneThumb name={pane.paneName} />
          <span className="flex min-w-0 flex-col text-sm">
            <span className="truncate font-bold">{pane.paneName}</span>
            <span className="truncate text-xs text-muted">
              On{' '}
              <Link
                href={`/c/${pane.canvasId}`}
                className="underline decoration-border-strong underline-offset-2 hover:decoration-text"
              >
                {pane.canvasName}
              </Link>
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Says which panes stop before anything is deleted (FR-08.4), and that the key lives on at its service. */
export function DeleteKeyDialog({
  secret,
  title,
  panes,
  onClose,
}: KeyDialogProps & { panes: readonly Pane[] }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: (confirm: boolean) =>
      api.call(endpoints.deleteSecret, {
        params: { id: secret.id },
        ...(confirm ? { query: { confirm: 'true' } } : {}),
      }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: secretsKey }),
        // Bindings to it are gone: canvases show the needs-a-key state again.
        client.invalidateQueries({ queryKey: ['canvases'] }),
      ]);
      onClose();
    },
  });
  // A pane started using it after the page loaded: the api says which, and asks again.
  const late =
    remove.isError && isApiError(remove.error, 'SECRET_IN_USE')
      ? (remove.error.problem?.usages ?? [])
      : undefined;
  const stopping = late ?? panes;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Delete the ${title} key?`}
      description={`${secret.name} · ${secret.hint}`}
      lead={<Initial name={title} />}
      footer={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() => {
              remove.mutate(stopping.length > 0);
            }}
          >
            Delete the key
          </Button>
        </>
      }
    >
      {stopping.length > 0 && (
        <div role={late === undefined ? undefined : 'alert'} className="flex flex-col gap-3">
          <p className="text-sm">
            {stopping.length === 1
              ? 'This pane will stop getting data until you give it another key:'
              : `These ${String(stopping.length)} panes will stop getting data until you give them another key:`}
          </p>
          <PaneRows panes={stopping} label="Panes that will stop" />
        </div>
      )}
      <p className="rounded-control bg-surface-muted px-4 py-3 text-sm text-muted">
        The key is erased from Dotpane. It still works at{' '}
        {title === secret.name ? 'its service' : title}: revoke it there if it may have leaked.
      </p>
      {remove.isError && late === undefined && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(remove.error)}
        </p>
      )}
    </Dialog>
  );
}
