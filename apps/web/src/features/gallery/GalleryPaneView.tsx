'use client';
// One Gallery pane (FR-13.4; OQ-116, screen 12; `revamp/GalleryPane.dc.html`): its picture large
// on the dots and how it works on the left; on the right what it is, the facts (what it needs,
// the only hosts it can call, how often it updates, its size) and the setup in place: keys,
// settings, which canvas, and "Use this pane" (FR-13.3). Its code opens on Max only (FR-13.5).
import type { GalleryEntry } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { buttonClasses } from '../../components/ui/Button.tsx';
import { EmptyState } from '../../components/ui/EmptyState.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { PanePicture } from '../../components/ui/PaneThumb.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage, isApiError } from '../../lib/api/index.ts';
import { useKeyServices, useSecrets } from '../secrets/keys.ts';
import { PictureFallback } from './GalleryView.tsx';
import { keyFor, needLine } from './needs.ts';
import { topicName } from './topics.ts';
import { ServiceInfo } from './service.tsx';
import { UseGalleryPaneForm } from './UseGalleryPane.tsx';

const linkClass =
  'font-semibold text-text underline decoration-border-strong underline-offset-2 hover:decoration-text';
const CARD = 'rounded-card bg-surface shadow-card';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="font-semibold text-muted">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </>
  );
}

/** FR-13.7: a Max pane links to the Pro pane it extends, and a Pro pane to its Max versions. */
function Versions({ entry }: { entry: GalleryEntry }) {
  if (entry.plan === 'max')
    return (
      <p className="text-[13px] text-muted">
        <span className="mr-1.5 rounded-pill bg-text px-2 py-0.5 text-[11px] font-bold text-on-dark">
          Max
        </span>
        An extended pane for the Max plan
        {entry.extends !== null && (
          <>
            . The simpler version is{' '}
            <Link href={`/gallery/${entry.extends}`} className={linkClass}>
              in the Gallery for every plan
            </Link>
          </>
        )}
        .
      </p>
    );
  if (entry.extendedBy.length === 0) return null;
  return (
    <p className="text-[13px] text-muted">
      On Max: an extended version, and the code to change.{' '}
      {entry.extendedBy.map((slug, i) => (
        <span key={slug}>
          {i > 0 && ', '}
          <Link href={`/gallery/${slug}`} className={linkClass}>
            See what Max adds
          </Link>
        </span>
      ))}
    </p>
  );
}

export function GalleryPaneView({ slug }: { slug: string }) {
  const router = useRouter();
  const toast = useToast();
  const entry = useQuery({
    queryKey: ['gallery', slug],
    queryFn: () => api.call(endpoints.getGalleryEntry, { params: { slug } }),
  });
  const secrets = useSecrets(true);
  const services = useKeyServices(true);

  if (entry.isError && isApiError(entry.error, 'NOT_FOUND'))
    return (
      <>
        <PageHeader title="Not in the Gallery" />
        <div className="p-4 md:p-6">
          <EmptyState
            title="There's no such pane in the Gallery"
            action={
              <Link href="/gallery" className={buttonClasses('primary')}>
                Go to the Gallery
              </Link>
            }
          />
        </div>
      </>
    );
  if (entry.isError)
    return (
      <div className="p-4 md:p-6">
        <ErrorState
          message={errorMessage(entry.error)}
          onRetry={() => {
            void entry.refetch();
          }}
        />
      </div>
    );
  if (entry.data === undefined)
    return (
      <div className="p-4 md:p-6">
        <Skeleton className="h-64" />
      </div>
    );

  const data = entry.data;
  const { manifest } = data;
  const keys = secrets.data ?? [];
  const need = needLine(data, keys, services.data?.services ?? []);
  const [w, h] = manifest.size.default;
  const settings = Object.values(manifest.props);
  // The user's keys that fit are chosen to start with; the form waits for them, since it reads
  // its starting values once.
  const fitting = Object.fromEntries(
    Object.entries(manifest.secrets).flatMap(([slot, def]) => {
      const key = keyFor(def, keys);
      return key === undefined ? [] : [[slot, key.id] as const];
    }),
  );
  const needsKeys = Object.keys(manifest.secrets).length > 0;

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <Link
        href="/gallery"
        className="flex h-9 items-center gap-1.5 self-start rounded-pill bg-surface pr-3.5 pl-2.5 text-[13px] font-bold shadow-card hover:bg-surface-muted"
      >
        <Icon name="back" />
        Gallery
      </Link>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex h-[300px] items-center justify-center rounded-card bg-stage bg-[radial-gradient(var(--color-grid-dot)_1.2px,transparent_1.2px)] bg-[length:28px_28px] p-5 md:h-[400px] md:p-7">
            <PanePicture
              slug={data.slug}
              alt={`${data.name}, as it looks with sample data`}
              className="max-h-full max-w-full rounded-pane object-contain shadow-overlay"
              fallback={<PictureFallback name={data.name} />}
            />
          </div>
          <section aria-labelledby="how" className={`${CARD} flex flex-col gap-3 p-5 md:p-6`}>
            <h2 id="how" className="text-base font-extrabold">
              How it works
            </h2>
            <ol className="flex flex-col gap-2.5">
              {data.steps.map((step, i) => (
                <li key={step.head} className="flex gap-3 text-sm">
                  <span
                    aria-hidden="true"
                    className="grid size-6 shrink-0 place-items-center rounded-pill bg-surface-muted text-xs font-extrabold"
                  >
                    {i + 1}
                  </span>
                  <span>
                    <b>{step.head}</b> {step.text}
                  </span>
                </li>
              ))}
            </ol>
            <ServiceInfo entry={data} className="text-[13px] text-muted" />
            <p className="text-[13px] text-muted">
              Your copy runs on your canvases, and you choose its settings and keys. On the Max plan
              you can also open its code and change it.{' '}
              <Link href="/account/plan" className={linkClass}>
                See the plans
              </Link>
            </p>
          </section>
        </div>
        <section
          aria-labelledby="pane-name"
          className={`${CARD} flex shrink-0 flex-col gap-4 p-5 md:p-6 lg:w-[400px]`}
        >
          <div className="flex flex-col gap-1.5">
            <h1 id="pane-name" className="text-2xl font-extrabold tracking-[-0.03em]">
              {data.name}
            </h1>
            <p className="text-muted">{data.summary}</p>
          </div>
          <dl className="grid grid-cols-[80px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
            <Fact label="Needs">
              {need === undefined
                ? 'No key'
                : `${need.what}${need.ready ? (need.what.endsWith('keys') ? ' (you have them)' : ' (you have one)') : ''}`}
            </Fact>
            <Fact label="Calls">
              {manifest.network.length === 0
                ? 'Nothing outside Dotpane'
                : `${manifest.network.join(', ')} and nothing else`}
            </Fact>
            <Fact label="Updates">{data.refresh ?? 'Never calls out'}</Fact>
            <Fact label="Size">
              {`${String(w)} × ${String(h)} on the grid`}
              {manifest.size.min !== undefined &&
                ` (at least ${String(manifest.size.min[0])} × ${String(manifest.size.min[1])})`}
            </Fact>
            {settings.length > 0 && (
              <Fact label="Settings">{settings.map((p) => p.label).join(', ')}</Fact>
            )}
          </dl>
          <div role="group" aria-label="Topics" className="flex flex-wrap gap-1.5">
            {data.tags.map((tag) => (
              <Link
                key={tag}
                href={`/gallery?tag=${encodeURIComponent(tag)}`}
                className="inline-flex min-h-8 items-center rounded-pill bg-surface-muted px-3 text-xs font-bold hover:bg-border"
              >
                {topicName(tag)}
              </Link>
            ))}
          </div>
          <div className="border-t border-border pt-4">
            {!data.available ? (
              <Link href="/account/plan" className={`${buttonClasses('primary')} w-full`}>
                Get Max to use it
              </Link>
            ) : needsKeys && secrets.isPending ? (
              <Skeleton className="h-40" />
            ) : (
              <UseGalleryPaneForm
                key={data.slug}
                entry={data}
                plain
                noService
                wide
                submitLabel="Use this pane"
                initialSlots={fitting}
                onUsed={({ canvasId }) => {
                  toast(
                    canvasId === null
                      ? {
                          title: `${data.name} is in My panes`,
                          tone: 'success',
                          action: {
                            label: 'Open My panes',
                            onClick: () => {
                              router.push('/panes');
                            },
                          },
                        }
                      : {
                          title: `${data.name} is on your canvas`,
                          tone: 'success',
                          action: {
                            label: 'Open canvas',
                            onClick: () => {
                              router.push(`/c/${canvasId}`);
                            },
                          },
                        },
                  );
                }}
              />
            )}
          </div>
          <Versions entry={data} />
        </section>
      </div>
    </div>
  );
}
