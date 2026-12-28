'use client';
// Adding a key in two steps (OQ-116, screen 14; step 1 redrawn in OQ-127,
// `docs/design/app/revamp/AddKeyBrowse.dc.html`). First, which service it is for: on the left a
// search and every service the Gallery's panes use, the most used first, each with how many
// Gallery panes its key runs and a mark where the user already has a key; on the right the chosen
// service, with pictures of some of those panes and where its key is found; "Continue" goes on.
// "Something else" is always in reach. Then paste it: for a known service the name, the hosts and
// the header-only rule are already filled in, so the user types none of them.
import { type KeyService, type SecretSummary, whereToFindKey } from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { cx } from '../../components/ui/cx.ts';
import { Dialog, FlushBar } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { PanePicture } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { StepMarks } from '../../components/ui/StepMarks.tsx';
import { api, endpoints } from '../../lib/api/index.ts';
import { galleryKey } from '../gallery/needs.ts';
import { Initial } from './Initial.tsx';
import { type KeyFields, KeyForm } from './KeyForm.tsx';
import {
  freeName,
  hostList,
  needsOwnHost,
  secretsKey,
  serviceFor,
  useKeyServices,
} from './keys.ts';

export { Initial };

const paneCount = (n: number) => (n === 1 ? '1 Gallery pane' : `${String(n)} Gallery panes`);
const serviceKey = (service: KeyService) => `${service.name} ${service.hosts.join(' ')}`;

/** Pictures of some of the Gallery panes a service's key runs, each with its name once known. */
function ServicePanes({
  service,
  names,
  className,
}: {
  service: KeyService;
  names: ReadonlyMap<string, string>;
  className: string;
}) {
  return (
    <ul aria-label={`Some Gallery panes a ${service.name} key runs`} className={className}>
      {service.slugs.map((slug) => (
        <li
          key={slug}
          className="flex min-w-0 flex-col gap-1.5 rounded-control bg-surface p-1.5 pb-2 shadow-card"
        >
          <span className="grid aspect-[3/2] place-items-center overflow-hidden rounded-[9px] bg-surface-muted">
            <PanePicture slug={slug} className="max-h-full max-w-full object-contain" />
          </span>
          <span className="truncate px-1 text-xs font-bold">{names.get(slug) ?? '\u00a0'}</span>
        </li>
      ))}
    </ul>
  );
}

type Choice = { kind: 'service'; service: KeyService; slot: number } | { kind: 'other' };

export interface AddKeyDialogProps {
  /** The user's keys, to pick a name none has. */
  secrets: readonly SecretSummary[];
  /** A slot name from a pane's "Add a key" link: opens at step 2, for its service if one has it. */
  initialName?: string | undefined;
  onClose: () => void;
}

export function AddKeyDialog({ secrets, initialName, onClose }: AddKeyDialogProps) {
  const client = useQueryClient();
  const services = useKeyServices();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Choice>();
  // Step 1: the service being looked at, before "Continue" picks it.
  const [looking, setLooking] = useState<string>();
  // The Gallery's own names for the panes in the pictures; without them the pictures stand alone.
  const gallery = useQuery({
    queryKey: galleryKey,
    queryFn: () => api.call(endpoints.listGallery),
    enabled: picked === undefined && initialName === undefined,
  });
  const taken = secrets.map((s) => s.name);

  // A pane asked for a slot by name: go straight to its service once the list is here.
  let choice = picked;
  if (choice === undefined && initialName !== undefined && !services.isPending) {
    const service = services.data?.services.find((s) =>
      s.slots.some((slot) => slot.name === initialName),
    );
    choice =
      service === undefined
        ? { kind: 'other' }
        : {
            kind: 'service',
            service,
            slot: service.slots.findIndex((slot) => slot.name === initialName),
          };
  }

  const save = useMutation({
    mutationFn: (fields: KeyFields) =>
      api.call(endpoints.createSecret, {
        body: {
          name: fields.name,
          value: fields.value,
          allowedHosts: fields.hosts,
          placement: fields.placement,
        },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: secretsKey });
      onClose();
    },
  });

  const close = (open: boolean) => {
    if (!open) onClose();
  };
  const back = (
    <Button
      onClick={() => {
        save.reset();
        if (initialName === undefined) setPicked(undefined);
        else onClose();
      }}
    >
      {initialName === undefined ? 'Back' : 'Cancel'}
    </Button>
  );

  // Opened for a slot by name: wait for the services rather than show a step the user will skip.
  if (choice === undefined && initialName !== undefined)
    return (
      <Dialog open onOpenChange={close} title="Add a key">
        <Skeleton className="h-44" />
      </Dialog>
    );

  if (choice === undefined) {
    const all = services.data?.services ?? [];
    const text = search.trim().toLowerCase();
    const shown =
      text === ''
        ? all
        : all.filter(
            (s) => s.name.toLowerCase().includes(text) || s.hosts.some((h) => h.includes(text)),
          );
    const current = shown.find((s) => serviceKey(s) === looking) ?? shown[0];
    const names = new Map((gallery.data ?? []).map((g) => [g.slug, g.name]));
    // The services the user already has a key for.
    const held = new Set(secrets.map((secret) => serviceFor(secret, all)?.name));
    const pick = (service: KeyService) => {
      setPicked({ kind: 'service', service, slot: 0 });
    };
    const find = current === undefined ? undefined : whereToFindKey(current.name);
    return (
      <Dialog
        open
        onOpenChange={close}
        title="Add a key"
        layout="browser"
        size="wide"
        titleBeside={
          <p className="flex flex-wrap items-center gap-x-2 text-[13px] font-semibold text-muted">
            Step 1 of 2 · Which service is it for?
            <StepMarks step={1} />
          </p>
        }
      >
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3 lg:w-[372px] lg:flex-none lg:border-r lg:border-border lg:p-4">
            <div className="relative shrink-0">
              <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted">
                <Icon name="search" />
              </span>
              <input
                type="search"
                aria-label="Search services"
                placeholder="Search services"
                value={search}
                className="h-12 w-full rounded-control bg-surface-muted pr-4 pl-11 text-sm outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-text"
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
              />
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
              {services.isPending ? (
                <Skeleton className="h-44" />
              ) : (
                <ul aria-label="Services" className="flex flex-col gap-0.5">
                  {shown.map((service) => {
                    const on = current !== undefined && serviceKey(service) === serviceKey(current);
                    return (
                      <li key={serviceKey(service)} className="flex flex-col">
                        <button
                          type="button"
                          aria-pressed={on}
                          className={cx(
                            'flex min-h-14 w-full items-center gap-3 rounded-row px-2.5 py-2 text-left',
                            on
                              ? 'bg-surface-muted ring-2 ring-text ring-inset'
                              : 'hover:bg-surface-muted',
                          )}
                          onClick={() => {
                            setLooking(serviceKey(service));
                          }}
                          // A second click, or Enter, goes straight on.
                          onDoubleClick={() => {
                            pick(service);
                          }}
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter') return;
                            e.preventDefault();
                            pick(service);
                          }}
                        >
                          <Initial name={service.name} />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm font-bold">{service.name}</span>
                            <span className="text-xs text-muted">{paneCount(service.panes)}</span>
                          </span>
                          {held.has(service.name) && (
                            <span className="flex shrink-0 items-center gap-1 rounded-pill bg-success-soft px-2.5 py-0.5 text-[11px] font-extrabold text-success">
                              <Icon name="check" size={12} strokeWidth={3} />
                              You have one
                            </span>
                          )}
                        </button>
                        {/* Under 1024px the chosen service opens in place. */}
                        {on && (
                          <div className="mt-1 mb-1.5 flex flex-col gap-2 rounded-row bg-surface-muted p-2.5 lg:hidden">
                            <p className="text-xs text-muted">
                              Your key is sent only to {hostList(service.hosts)}
                            </p>
                            <ServicePanes
                              service={service}
                              names={names}
                              className="grid grid-cols-2 gap-1.5"
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {!services.isPending && shown.length === 0 && (
                <p className="text-sm text-muted">
                  No Gallery pane uses a service by that name. Choose “Something else” to add its
                  key yourself.
                </p>
              )}
              {services.isError && (
                <p className="text-sm text-muted">
                  The list of services couldn’t be loaded. You can still add a key yourself.
                </p>
              )}
            </div>
            <button
              type="button"
              className="flex shrink-0 flex-col gap-0.5 rounded-control border-2 border-dashed border-border-strong px-4 py-2.5 text-left hover:bg-surface-muted"
              onClick={() => {
                setPicked({ kind: 'other' });
              }}
            >
              <span className="text-sm font-bold">Something else</span>
              <span className="text-xs text-muted">
                Any service: you name the key and say where it may be sent
              </span>
            </button>
          </div>

          {/* From 1024px up the chosen service has the right side. */}
          <section
            aria-label="The chosen service"
            className="hidden min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto bg-bg p-6 lg:flex"
          >
            {current !== undefined && (
              <>
                <div className="flex items-center gap-3.5">
                  <span
                    aria-hidden="true"
                    className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-control bg-text text-[22px] font-extrabold text-accent"
                  >
                    {current.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <div className="flex min-w-0 flex-col">
                    <h3 className="truncate text-[22px] leading-tight font-extrabold tracking-[-0.02em]">
                      {current.name}
                    </h3>
                    <p className="text-[13px] text-muted">
                      Your key is sent only to {hostList(current.hosts)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <h4 className="text-[13px] font-bold">
                      A {current.name} key runs {paneCount(current.panes)}
                    </h4>
                    <Link
                      href={`/gallery?q=${encodeURIComponent(current.name)}`}
                      className="shrink-0 text-[13px] font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text"
                    >
                      See {current.panes === 1 ? 'it' : `all ${String(current.panes)}`}
                    </Link>
                  </div>
                  <ServicePanes
                    service={current}
                    names={names}
                    className="grid grid-cols-2 gap-2 xl:grid-cols-4"
                  />
                </div>
                {find !== undefined && (
                  <p className="rounded-control bg-surface px-4 py-3 text-[13px]">
                    <b>Where to find it:</b> {find}
                  </p>
                )}
              </>
            )}
          </section>
        </div>
        <FlushBar>
          <p className="text-[13px] text-muted max-sm:hidden">
            Next: paste the key. It is encrypted on the server.
          </p>
          <span className="flex-1" />
          <Button
            variant="primary"
            disabled={current === undefined}
            onClick={() => {
              if (current !== undefined) pick(current);
            }}
          >
            {current === undefined ? 'Continue' : `Continue with ${current.name}`}
          </Button>
        </FlushBar>
      </Dialog>
    );
  }

  if (choice.kind === 'other')
    return (
      <Dialog
        open
        onOpenChange={close}
        title="Add a key"
        description={
          <>
            Step 2 of 2 · Paste it, name it, and say where it may be sent. <StepMarks step={2} />
          </>
        }
        ruled
      >
        <KeyForm
          open
          initial={{ name: initialName ?? '', hosts: [], placement: 'header' }}
          submitLabel="Save key"
          secondary={back}
          pending={save.isPending}
          error={save.error}
          onSubmit={(fields) => {
            save.mutate(fields);
          }}
        />
      </Dialog>
    );

  const { service } = choice;
  const slot = service.slots[choice.slot] ?? service.slots[0];
  if (slot === undefined) return null;
  const own = needsOwnHost(service);
  const name = freeName(slot.name, taken);
  const find = whereToFindKey(service.name);
  return (
    <Dialog
      open
      onOpenChange={close}
      title={`Your ${service.name} key`}
      description={
        <>
          Step 2 of 2 <StepMarks step={2} />
        </>
      }
      lead={<Initial name={service.name} />}
    >
      {find !== undefined && (
        <p className="rounded-control bg-surface-muted px-4 py-3 text-sm">
          <b>Where to find it:</b> {find}
        </p>
      )}
      {service.slots.length > 1 && (
        <div
          role="radiogroup"
          aria-label={`${service.name} needs ${String(service.slots.length)} keys. Which one is this?`}
          className="flex flex-col gap-2"
        >
          <p className="text-sm font-bold">
            {service.name} needs {service.slots.length} keys. Which one is this?
          </p>
          {service.slots.map((s, i) => (
            <button
              key={s.name}
              type="button"
              role="radio"
              aria-checked={i === choice.slot}
              className={cx(
                'rounded-control px-4 py-3 text-left text-sm',
                i === choice.slot
                  ? 'bg-surface font-bold outline-2 -outline-offset-2 outline-text'
                  : 'bg-surface-muted hover:bg-border',
              )}
              onClick={() => {
                save.reset();
                setPicked({ kind: 'service', service, slot: i });
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <KeyForm
        // A different key of the service starts a fresh form.
        key={slot.name}
        open={own}
        initial={{
          name,
          hosts: own ? [] : service.hosts.slice(0, 10),
          placement: 'header',
        }}
        hostsHint={
          own
            ? `Your own ${service.name} address: it ends in ${service.hosts
                .map((h) => h.replace(/^\*/u, ''))
                .join(' or ')}.`
            : undefined
        }
        submitLabel="Save key"
        secondary={back}
        pending={save.isPending}
        error={save.error}
        onSubmit={(fields) => {
          save.mutate(fields);
        }}
      >
        <p className="rounded-control bg-accent-soft px-4 py-3 text-sm">
          <span className="font-bold">What to paste:</span> {slot.label}.
          {slot.varies && ' Each pane says which access it needs.'}
        </p>
        {name !== slot.name && (
          <p className="text-sm text-muted">
            You already have {slot.name}, so this one will be called {name}.
          </p>
        )}
      </KeyForm>
    </Dialog>
  );
}
