'use client';
// New pane (FR-04.1; OQ-116, screen 21; `revamp/SmallScreens.dc.html`): a name and one of three
// starting points, each a card with a small sketch and one line, then the editor opens.
import { PANE_TEMPLATES } from '@dotpane/shared';
import { PANE } from '@dotpane/shared/constants';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, type SubmitEvent, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, DialogBar } from '../../components/ui/Dialog.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';

type Template = (typeof PANE_TEMPLATES)[number];

const SKETCH = 'h-12 w-full rounded-row bg-surface-muted';

/** What each starting point is, in the app's words: the api's name for "Live data" is `fetch-json`. */
const TEMPLATES: Record<Template, { name: string; line: string; sketch: ReactNode }> = {
  blank: {
    name: 'Blank',
    line: 'An empty pane: your own HTML, CSS and JavaScript.',
    sketch: (
      <svg viewBox="0 0 120 48" aria-hidden="true" className={SKETCH}>
        <rect
          x="34"
          y="8"
          width="52"
          height="32"
          rx="5"
          className="fill-surface stroke-border-strong"
          strokeDasharray="4 3"
        />
      </svg>
    ),
  },
  'fetch-json': {
    name: 'Live data',
    line: 'Calls an API and shows what comes back.',
    sketch: (
      <span
        aria-hidden="true"
        className={cx(SKETCH, 'grid place-items-center font-mono text-xs text-muted')}
      >
        {'{ "ok": true }'}
      </span>
    ),
  },
  chart: {
    name: 'Chart',
    line: 'Draws a chart from numbers it loads.',
    sketch: (
      <svg viewBox="0 0 120 48" aria-hidden="true" className={SKETCH}>
        {[
          [36, 26, 14],
          [50, 18, 22],
          [64, 30, 10],
          [78, 12, 28],
        ].map(([x, y, h]) => (
          <rect key={x} x={x} y={y} width="9" height={h} rx="2" className="fill-border-strong" />
        ))}
      </svg>
    ),
  },
};

export function NewPaneDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<Template>('blank');
  const create = useMutation({
    mutationFn: () => api.call(endpoints.createPane, { body: { name: name.trim(), template } }),
    onSuccess: async (pane) => {
      await client.invalidateQueries({ queryKey: ['panes'] });
      router.push(`/panes/${pane.id}`);
    },
  });
  const close = () => {
    onOpenChange(false);
    setName('');
    setTemplate('blank');
    create.reset();
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (name.trim() !== '') create.mutate();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else close();
      }}
      title="New pane"
      size="medium"
      ruled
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
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-bold">Start from</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {PANE_TEMPLATES.map((t) => (
              <label
                key={t}
                className={cx(
                  'flex cursor-pointer flex-col gap-1 rounded-control border-2 p-3',
                  template === t ? 'border-text' : 'border-border',
                )}
              >
                {TEMPLATES[t].sketch}
                <span className="mt-1 flex items-center gap-2 text-sm font-extrabold">
                  <input
                    type="radio"
                    name="pane-template"
                    value={t}
                    checked={template === t}
                    onChange={() => {
                      setTemplate(t);
                    }}
                  />
                  {TEMPLATES[t].name}
                </span>
                <span className="text-[13px] text-muted">{TEMPLATES[t].line}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="text-[13px] text-muted">
          It opens in the editor. Nothing shows on a canvas until you save a version and add it.
        </p>
        {create.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(create.error)}
          </p>
        )}
        <DialogBar>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" className="ml-1" loading={create.isPending}>
            Create and open
          </Button>
        </DialogBar>
      </form>
    </Dialog>
  );
}
