'use client';
// Keys (OQ-116, screen 14; UI-BASIC §3.5, FR-08): one card per key under its service's name, with
// where it may be sent, the panes that use it and when it was last used. Values are never shown
// (SEC-03). Deleting a key that panes use first says which will stop (FR-08.4).
import type { KeyService, SecretSummary, SecretUsage } from '@dotpane/shared';
import Link from 'next/link';
import { DropdownMenu as M } from 'radix-ui';
import { useState } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Badge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { errorMessage } from '../../lib/api/index.ts';
import { timeAgo } from '../../lib/format.ts';
import { AddKeyDialog, Initial } from './AddKeyDialog.tsx';
import { DeleteKeyDialog, PaneRows, ReplaceKeyDialog } from './KeyDialogs.tsx';
import { hostList, serviceFor, useKeyServices, useSecrets, useSecretUsages } from './keys.ts';

const LINK =
  'font-bold underline decoration-border-strong underline-offset-2 hover:decoration-text';
const MENU_ITEM =
  'flex h-10 cursor-pointer items-center rounded-row px-3 text-sm outline-none data-[highlighted]:bg-surface-muted';

const gallerySearch = (service: KeyService) => `/gallery?q=${encodeURIComponent(service.name)}`;

type Dialogs =
  | { kind: 'none' }
  | { kind: 'add'; name?: string }
  | { kind: 'replace' | 'change' | 'delete'; secret: SecretSummary };

interface KeyCardProps {
  secret: SecretSummary;
  service: KeyService | undefined;
  usage: SecretUsage | undefined;
  onOpen: (kind: 'replace' | 'change' | 'delete') => void;
}

function KeyCard({ secret, service, usage, onOpen }: KeyCardProps) {
  const title = service?.name ?? secret.name;
  const panes = usage?.panes ?? [];
  const inUse = secret.bindingCount > 0;
  return (
    <li
      aria-label={`${title} key`}
      className="flex flex-col gap-4 rounded-card bg-surface p-5 shadow-card"
    >
      <div className="flex items-start gap-3">
        <Initial name={title} dark={inUse} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-base font-extrabold">{title}</h2>
          <p className="truncate font-mono text-xs text-muted">
            {service === undefined ? secret.hint : `${secret.name} · ${secret.hint}`}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          {secret.weak && <Badge tone="warning">Short value</Badge>}
          {inUse ? <Badge tone="success">In use</Badge> : <Badge>Not used yet</Badge>}
        </div>
      </div>
      <p className="text-sm">
        <span className="text-muted">Sent only to</span>{' '}
        <span className="font-semibold break-all">{hostList(secret.allowedHosts)}</span>
        {secret.placement === 'anywhere' && (
          <span className="text-muted"> · may go in the address or the body</span>
        )}
      </p>
      {panes.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-bold text-muted">Used by</h3>
          <PaneRows panes={panes} label={`Panes that use the ${title} key`} />
        </div>
      ) : inUse ? (
        // In use in a pane's preview only, or the list of panes hasn't arrived.
        <p className="text-sm text-muted">
          {secret.bindingCount === 1
            ? '1 pane uses it.'
            : `${String(secret.bindingCount)} panes use it.`}
        </p>
      ) : (
        <p className="text-sm text-muted">
          No pane uses it yet.
          {service !== undefined && (
            <>
              {' '}
              {service.panes === 1
                ? `1 Gallery pane works with a ${service.name} key.`
                : `${String(service.panes)} Gallery panes work with a ${service.name} key.`}{' '}
              <Link href={gallerySearch(service)} className={`${LINK} text-text`}>
                See {service.panes === 1 ? 'it' : 'them'}
              </Link>
            </>
          )}
        </p>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
        <p className="text-xs text-muted">
          {secret.lastUsedAt !== null
            ? `Last used ${timeAgo(secret.lastUsedAt)}`
            : usage === undefined
              ? 'Never used'
              : `Added ${timeAgo(usage.createdAt)}`}
        </p>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            aria-label={`Replace the ${title} key`}
            onClick={() => {
              onOpen('replace');
            }}
          >
            Replace
          </Button>
          <M.Root>
            <M.Trigger
              aria-label={`More for the ${title} key`}
              className="grid h-10 w-10 place-items-center rounded-pill text-muted hover:bg-surface-muted hover:text-text"
            >
              <Icon name="more" size={18} />
            </M.Trigger>
            <M.Portal>
              <M.Content
                align="end"
                sideOffset={4}
                className="z-50 flex min-w-52 flex-col rounded-control border border-border bg-surface p-1.5 shadow-overlay"
              >
                <M.Item
                  className={MENU_ITEM}
                  onSelect={() => {
                    onOpen('change');
                  }}
                >
                  Change where it’s sent
                </M.Item>
                <M.Item
                  className={`${MENU_ITEM} text-danger`}
                  onSelect={() => {
                    onOpen('delete');
                  }}
                >
                  Delete…
                </M.Item>
              </M.Content>
            </M.Portal>
          </M.Root>
        </div>
      </div>
    </li>
  );
}

const STEPS = [
  'A pane asks for data. It never sees your key, and neither does your browser.',
  'Dotpane adds the key on its server, where it is stored encrypted.',
  'The request goes only to the service you allowed, and nowhere else.',
];

function HowItStaysSafe() {
  return (
    <section
      aria-labelledby="keys-safe"
      className="flex flex-col gap-3 rounded-card bg-accent-soft p-5"
    >
      <h2 id="keys-safe" className="text-base font-extrabold">
        How a key stays safe
      </h2>
      <ol className="flex flex-col gap-3 text-sm">
        {STEPS.map((step, i) => (
          <li key={step} className="flex gap-3">
            <span
              aria-hidden="true"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-pill bg-text text-xs font-extrabold text-on-dark"
            >
              {i + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      {/* The page is /docs/keys now; this older address redirects to it, and works on the site
          as deployed before the redesign too, so the app can go out first. */}
      <a
        href="https://dotpane.com/docs/secrets"
        target="_blank"
        rel="noreferrer"
        className={`${LINK} self-start text-sm`}
      >
        How the proxy works
      </a>
    </section>
  );
}

/** Gallery panes that would work with a key the user has and no pane uses yet. */
function PanesForYourKeys({ services }: { services: readonly KeyService[] }) {
  if (services.length === 0) return null;
  return (
    <section
      aria-labelledby="keys-panes"
      className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-card"
    >
      <h2 id="keys-panes" className="text-base font-extrabold">
        Panes for the keys you have
      </h2>
      <ul className="flex flex-col gap-2 text-sm">
        {services.map((service) => (
          <li key={service.name}>
            <Link
              href={gallerySearch(service)}
              className="flex items-center gap-3 rounded-row p-1 hover:bg-surface-muted"
            >
              <Initial name={service.name} />
              <span className="flex min-w-0 flex-col">
                <span className="font-bold">
                  {service.panes === 1 ? '1 pane' : `${String(service.panes)} panes`}
                </span>
                <span className="text-xs text-muted">Use your {service.name} key</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/gallery" className={`${LINK} self-start text-sm`}>
        See all in the Gallery
      </Link>
    </section>
  );
}

export function KeysView({ createName }: { createName?: string | undefined }) {
  const secrets = useSecrets();
  const usages = useSecretUsages();
  const catalogue = useKeyServices();
  const [dialog, setDialog] = useState<Dialogs>(() =>
    createName === undefined ? { kind: 'none' } : { kind: 'add', name: createName },
  );
  const close = () => {
    setDialog({ kind: 'none' });
  };
  const services = catalogue.data?.services ?? [];
  const list = secrets.data ?? [];
  const usageOf = (secret: SecretSummary) =>
    usages.data?.secrets.find((u) => u.secretId === secret.id);
  const titleOf = (secret: SecretSummary) => serviceFor(secret, services)?.name ?? secret.name;
  const add = (
    <Button
      variant="primary"
      onClick={() => {
        setDialog({ kind: 'add' });
      }}
    >
      Add a key
    </Button>
  );

  let body;
  if (secrets.isPending) body = <Skeleton className="h-56" />;
  else if (secrets.isError)
    body = (
      <ErrorState
        message={errorMessage(secrets.error)}
        onRetry={() => {
          void secrets.refetch();
        }}
      />
    );
  else {
    const unused = list.filter((s) => s.bindingCount === 0);
    const ready = [
      ...new Map(
        unused
          .map((s) => serviceFor(s, services))
          .filter((s): s is KeyService => s !== undefined)
          .map((s) => [s.name, s]),
      ).values(),
    ];
    body = (
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <ul aria-label="Your keys" className="grid gap-4 xl:grid-cols-2">
          {list.map((secret) => (
            <KeyCard
              key={secret.id}
              secret={secret}
              service={serviceFor(secret, services)}
              usage={usageOf(secret)}
              onOpen={(kind) => {
                setDialog({ kind, secret });
              }}
            />
          ))}
          <li className="flex">
            <button
              type="button"
              className="flex min-h-40 flex-1 flex-col items-center justify-center gap-1 rounded-card border-2 border-dashed border-border-strong p-5 text-center hover:bg-surface"
              onClick={() => {
                setDialog({ kind: 'add' });
              }}
            >
              <span className="grid h-10 w-10 place-items-center rounded-pill bg-accent text-on-accent">
                <Icon name="plus" size={18} strokeWidth={2.2} />
              </span>
              <span className="text-base font-extrabold">
                {list.length === 0 ? 'Add your first key' : 'Add a key'}
              </span>
              <span className="text-sm text-muted">
                GitHub, Stripe, Todoist, Paddle and many more
              </span>
            </button>
          </li>
        </ul>
        <aside className="flex flex-col gap-4">
          <HowItStaysSafe />
          <PanesForYourKeys services={ready} />
        </aside>
      </div>
    );
  }

  const used = new Set(
    (usages.data?.secrets ?? []).flatMap((u) => u.panes.map((p) => `${p.canvasId}:${p.paneId}`)),
  ).size;
  const summary =
    secrets.data === undefined
      ? undefined
      : list.length === 0
        ? 'A key lets a pane get your data from a service, without the pane or your browser ever seeing it.'
        : `${list.length === 1 ? '1 key' : `${String(list.length)} keys`}${
            used === 0
              ? ''
              : ` · ${used === 1 ? '1 pane uses' : `${String(used)} panes use`} ${list.length === 1 ? 'it' : 'them'}`
          }`;

  return (
    <>
      <PageHeader title="Keys" actions={add} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {summary !== undefined && <p className="-mt-2 text-sm text-muted">{summary}</p>}
        {body}
      </div>
      {dialog.kind === 'add' && (
        <AddKeyDialog secrets={list} initialName={dialog.name} onClose={close} />
      )}
      {(dialog.kind === 'replace' || dialog.kind === 'change') && (
        <ReplaceKeyDialog
          secret={dialog.secret}
          title={titleOf(dialog.secret)}
          details={dialog.kind === 'change'}
          onClose={close}
        />
      )}
      {dialog.kind === 'delete' && (
        <DeleteKeyDialog
          secret={dialog.secret}
          title={titleOf(dialog.secret)}
          panes={usageOf(dialog.secret)?.panes ?? []}
          onClose={close}
        />
      )}
    </>
  );
}
