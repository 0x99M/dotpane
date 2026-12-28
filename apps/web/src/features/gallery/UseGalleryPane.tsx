'use client';
// "Use this pane" (FR-13.3): a name, the canvas to place it on (or none), its settings and its
// keys in one step. The api copies the pane into My panes, locked (FR-13.5), and places it. The
// form sits in place on the pane's page and in the canvas's "Add pane" (OQ-116, screens 5, 12).
import type { GalleryEntry, JsonValue } from '@dotpane/shared';
import { PANE } from '@dotpane/shared/constants';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Select } from '../../components/ui/Select.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { queryKeys } from '../../lib/query.ts';
import { Bindings, PropsForm } from '../canvas/PaneDialog.tsx';
import { ServiceInfo } from './service.tsx';

export interface UseGalleryPaneFormProps {
  entry: GalleryEntry;
  /** Place it on this canvas, without asking (the canvas's Add pane dialog). */
  canvasId?: string;
  /** Runs before the request (the canvas saves its layout first). */
  before?: () => Promise<void>;
  onUsed: (result: { paneId: string; canvasId: string | null }) => void;
  /** Left out where there is nothing to go back to (the Add pane dialog's side panel). */
  onCancel?: (() => void) | undefined;
  /** "Use pane", or "Add to canvas" where the canvas is already known. */
  submitLabel?: string;
  /** Leave out the line on what "Use" does, where the dialog around it already says. */
  plain?: boolean;
  /** Keys chosen to start with: slot → one of the user's secrets. */
  initialSlots?: Readonly<Record<string, string>>;
  /** Leave out the note on the service it calls, where the page around it already has it. */
  noService?: boolean;
  /** The submit button as wide as the form (a pane's page). */
  wide?: boolean;
  /**
   * The submit row stays at the bottom edge of a side panel that scrolls (Add pane, whose panel
   * has 16px of padding, 24px from 1024px up).
   */
  pinned?: boolean;
}

export function UseGalleryPaneForm({
  entry,
  canvasId: fixedCanvas,
  before,
  onUsed,
  onCancel,
  submitLabel = 'Use pane',
  plain = false,
  initialSlots,
  noService = false,
  wide = false,
  pinned = false,
}: UseGalleryPaneFormProps) {
  const client = useQueryClient();
  const canvases = useQuery({
    queryKey: queryKeys.canvases,
    queryFn: () => api.call(endpoints.listCanvases),
    enabled: fixedCanvas === undefined,
  });
  const [name, setName] = useState(entry.name);
  const [picked, setPicked] = useState<string>();
  const [props, setProps] = useState<Record<string, unknown>>({});
  const [slots, setSlots] = useState<Record<string, string>>(() => ({ ...initialSlots }));
  // Until the user picks, the first canvas; "" means only My panes.
  const canvasId = fixedCanvas ?? picked ?? canvases.data?.[0]?.id ?? '';

  const use = useMutation({
    mutationFn: async () => {
      await before?.();
      const onCanvas = canvasId !== '';
      return api.call(endpoints.useGalleryPane, {
        params: { slug: entry.slug },
        body: {
          name: name.trim(),
          canvasId: onCanvas ? canvasId : null,
          // PropsForm only produces JSON values (props-form.ts).
          ...(onCanvas ? { props: props as Record<string, JsonValue>, slots } : {}),
        },
      });
    },
    onSuccess: async (result) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['panes'], exact: true }),
        client.invalidateQueries({ queryKey: queryKeys.canvases }),
      ]);
      onUsed({ paneId: result.paneId, canvasId: canvasId === '' ? null : canvasId });
    },
  });

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() !== '') use.mutate();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {!plain && (
        <p className="text-sm text-muted">
          Adds a copy to My panes. You choose its settings and keys; its code opens on the Max plan.
        </p>
      )}
      <Input
        label="Name"
        value={name}
        maxLength={PANE.maxNameLength}
        required
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      {fixedCanvas === undefined && (
        <Select
          label="Put it on"
          value={canvasId}
          disabled={canvases.isPending}
          options={[
            ...(canvases.data ?? []).map((c) => ({ value: c.id, label: c.name })),
            { value: '', label: 'Only My panes, no canvas yet' },
          ]}
          onValueChange={setPicked}
        />
      )}
      {canvasId === '' ? (
        Object.keys(entry.manifest.props).length + Object.keys(entry.manifest.secrets).length >
          0 && (
          <p className="text-sm text-muted">
            Its settings and keys are chosen when you add it to a canvas.
          </p>
        )
      ) : (
        <>
          <PropsForm
            manifest={entry.manifest}
            stored={props}
            onProps={setProps}
            legend="Settings"
          />
          <Bindings
            manifest={entry.manifest}
            bindings={slots}
            onBind={(slot, id) => {
              setSlots((current) => {
                const rest = Object.entries(current).filter(([s]) => s !== slot);
                return Object.fromEntries(id === null ? rest : [...rest, [slot, id]]);
              });
            }}
            legend="Keys"
          />
        </>
      )}
      {!noService && (
        <ServiceInfo
          entry={entry}
          className="rounded-control bg-surface-muted p-3 text-sm text-muted"
        />
      )}
      {use.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(use.error)}
        </p>
      )}
      <div
        className={
          pinned
            ? 'sticky -bottom-4 flex justify-end gap-2 bg-surface py-3 lg:-bottom-6'
            : 'flex justify-end gap-2'
        }
      >
        {onCancel !== undefined && <Button onClick={onCancel}>Cancel</Button>}
        <Button
          type="submit"
          variant="primary"
          loading={use.isPending}
          className={wide ? 'w-full' : undefined}
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
