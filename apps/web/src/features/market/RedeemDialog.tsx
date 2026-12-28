'use client';
// Redeem a key (FR-15.5, FR-15.6): the key is checked first and the buyer sees every pane it opens,
// what each reaches and its license; only after accepting it are the panes added to My panes.
import type { RedeemCheckResponseSchema } from '@dotpane/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import type * as z from 'zod';

import { Button } from '../../components/ui/Button.tsx';
import { Checkbox } from '../../components/ui/Checkbox.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { StepMarks } from '../../components/ui/StepMarks.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { formatDate } from '../../lib/format.ts';
import { LICENSE_NAMES, ListingLead, ReachChips } from './parts.tsx';

const KIND_NAMES = {
  dotpane: 'Dotpane key',
  gumroad: 'Gumroad key',
  lemonsqueezy: 'Lemon Squeezy key',
} as const;

export function RedeemDialog({
  open,
  onOpenChange,
  listingId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The pane the key was bought for: needed for a store's own key. */
  listingId?: string | undefined;
}) {
  const client = useQueryClient();
  const [key, setKey] = useState('');
  const [checked, setChecked] = useState<z.infer<typeof RedeemCheckResponseSchema>>();
  const [accepted, setAccepted] = useState(false);
  const body = () => ({ key: key.trim(), ...(listingId === undefined ? {} : { listingId }) });
  const check = useMutation({
    mutationFn: () => api.call(endpoints.checkKey, { body: body() }),
    onSuccess: (r) => {
      setChecked(r);
      setAccepted(false);
    },
  });
  const redeem = useMutation({
    mutationFn: () =>
      api.call(endpoints.redeemKey, { body: { ...body(), acceptLicense: true as const } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['panes'] });
    },
  });
  const reset = () => {
    setKey('');
    setChecked(undefined);
    setAccepted(false);
    check.reset();
    redeem.reset();
  };
  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  let title = 'Redeem a key';
  let content;
  let footer;
  // The two steps, said under the title (OQ-128); the result has none.
  let note: ReactNode = (
    <>
      Step 1 of 2 <StepMarks step={1} />
    </>
  );
  let lead: ReactNode;
  if (redeem.isSuccess) {
    title = 'Added to My panes';
    note = undefined;
    content = (
      <div className="flex flex-col gap-3">
        <p
          role="status"
          className="flex items-center gap-2.5 rounded-control bg-accent-soft px-3.5 py-3 font-bold"
        >
          <Icon name="check" size={16} />
          {redeem.data.panes.length === 1
            ? `${redeem.data.panes[0]?.name ?? 'The pane'} is in My panes, with its source.`
            : `${String(redeem.data.panes.length)} panes are in My panes, with their source.`}
        </p>
        <ul className="flex flex-col gap-1">
          {redeem.data.panes.map((p) => (
            <li key={p.paneId}>
              <Link href={`/panes/${p.paneId}`} className="text-sm font-bold underline">
                Open {p.name}
              </Link>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          Place it on a canvas with Add pane. On Pro, Max and Ultra you can change it in the editor;
          on Free it runs as it is. When the seller publishes a new version, My panes offers the
          update.
        </p>
      </div>
    );
    footer = (
      <>
        <Button onClick={reset}>Redeem another key</Button>
        <Button
          variant="primary"
          onClick={() => {
            close(false);
          }}
        >
          Done
        </Button>
      </>
    );
  } else if (checked !== undefined) {
    const one = checked.listings.length === 1;
    title = one ? (checked.listings[0]?.name ?? 'Check the pane') : 'Check the panes';
    note = (
      <>
        Step 2 of 2 <StepMarks step={2} />
      </>
    );
    const [first] = checked.listings;
    if (one && first !== undefined) lead = <ListingLead listing={first} />;
    content = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">
          {KIND_NAMES[checked.kind]}, valid
          {checked.expiresAt === null ? '' : ` until ${formatDate(checked.expiresAt)}`}.{' '}
          {one ? 'It opens this pane.' : `It opens ${String(checked.listings.length)} panes.`}
        </p>
        <ul className="flex flex-col gap-3">
          {checked.listings.map((l) => (
            <li key={l.id} className="flex flex-col gap-2 rounded-row border border-border p-3.5">
              <span className="font-bold">
                {l.name} <span className="font-normal text-muted">by {l.seller.displayName}</span>
              </span>
              <ReachChips reach={l.reach} />
              <span className="text-sm font-bold">License: {LICENSE_NAMES[l.license]}</span>
              <span className="text-sm text-muted">{l.licenseText}</span>
            </li>
          ))}
        </ul>
        <Checkbox
          label="I accept the seller’s license"
          checked={accepted}
          onChange={(e) => {
            setAccepted(e.target.checked);
          }}
        />
        {redeem.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(redeem.error)}
          </p>
        )}
      </div>
    );
    footer = (
      <>
        <Button
          onClick={() => {
            setChecked(undefined);
            redeem.reset();
          }}
        >
          Back
        </Button>
        <Button
          variant="primary"
          disabled={!accepted}
          loading={redeem.isPending}
          onClick={() => {
            redeem.mutate();
          }}
        >
          Add to My panes
        </Button>
      </>
    );
  } else {
    content = (
      <form
        id="redeem-key"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim() !== '') check.mutate();
        }}
      >
        <Input
          label="License key"
          value={key}
          autoComplete="off"
          spellCheck={false}
          inputClassName="min-h-14 font-mono tracking-wide"
          placeholder="DP-XXXX-XXXX-XXXX-XXXX"
          hint={
            listingId === undefined
              ? 'A Dotpane key works here. A key from the seller’s store (Gumroad, Lemon Squeezy) goes on the pane’s own page.'
              : 'The key the seller’s store sent you after you paid.'
          }
          error={check.isError ? errorMessage(check.error) : undefined}
          onChange={(e) => {
            setKey(e.target.value);
            if (check.isError) check.reset();
          }}
        />
      </form>
    );
    footer = (
      <>
        <Button
          onClick={() => {
            close(false);
          }}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          form="redeem-key"
          variant="primary"
          disabled={key.trim() === ''}
          loading={check.isPending}
        >
          Check key
        </Button>
      </>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={title}
      footer={footer}
      ruled
      {...(lead === undefined ? {} : { lead })}
      {...(note === undefined ? {} : { titleNote: note })}
    >
      {content}
    </Dialog>
  );
}
