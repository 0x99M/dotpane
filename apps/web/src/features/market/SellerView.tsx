'use client';
// A seller's public page (FR-15.1, FR-15.2): who they are, their panes and their "Get panes"
// link. It renders without a session, so a seller can share it anywhere.
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { LogoMark } from '../../components/shell/LogoMark.tsx';
import { Badge } from '../../components/ui/Badge.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { ApiError, api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { httpsUrl, LeaveDialog, ListingCard, marketKeys, useMarketPictures } from './parts.tsx';

/** "November 2026": since when a seller sells. */
const monthAndYear = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function SellerView({ handle }: { handle: string }) {
  const seller = useQuery({
    queryKey: marketKeys.seller(handle),
    queryFn: () => api.call(endpoints.getSeller, { params: { handle } }),
  });
  const pictures = useMarketPictures();
  const [leaving, setLeaving] = useState(false);

  let body;
  if (seller.isPending) body = <Skeleton className="h-64" />;
  else if (seller.isError)
    body =
      seller.error instanceof ApiError && seller.error.status === 404 ? (
        <section className="flex flex-col items-start gap-2 rounded-card bg-surface p-8 shadow-card">
          <h1 className="text-2xl font-extrabold">No seller here</h1>
          <p className="text-sm text-muted">There is no seller called @{handle} on Dotpane.</p>
          <Link href="/market" className="mt-2 text-sm font-bold underline">
            See the Marketplace
          </Link>
        </section>
      ) : (
        <ErrorState
          message={errorMessage(seller.error)}
          onRetry={() => {
            void seller.refetch();
          }}
        />
      );
  else {
    const s = seller.data;
    const store = httpsUrl(s.storeUrl);
    body = (
      <>
        <section
          aria-labelledby="seller-name"
          className="flex flex-wrap items-center gap-6 rounded-card bg-surface p-6 shadow-card md:p-8"
        >
          <span
            aria-hidden="true"
            className="grid size-20 shrink-0 place-items-center rounded-full bg-accent text-3xl font-extrabold md:size-24 md:text-4xl"
          >
            {s.displayName.trim().charAt(0).toUpperCase()}
          </span>
          <div className="flex min-w-0 flex-[999_1_320px] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 id="seller-name" className="text-3xl font-bold tracking-tight">
                {s.displayName}
              </h1>
              <Badge>@{s.handle}</Badge>
            </div>
            {s.bio !== '' && <p className="max-w-2xl text-muted">{s.bio}</p>}
            <p className="text-xs text-muted">
              {s.listings.length === 1 ? '1 pane' : `${String(s.listings.length)} panes`} · selling
              since {monthAndYear(s.since)}
            </p>
          </div>
          {store !== null && (
            <div className="flex flex-[1_1_200px] flex-col items-stretch gap-1.5">
              <Button
                variant="primary"
                onClick={() => {
                  setLeaving(true);
                }}
              >
                Get panes
              </Button>
              <span className="text-center text-xs text-muted">
                Opens {store.host} in a new tab
              </span>
            </div>
          )}
        </section>
        <section aria-labelledby="seller-panes" className="flex flex-col gap-3">
          <h2 id="seller-panes" className="text-xl font-bold">
            Panes by {s.displayName}
          </h2>
          {s.listings.length === 0 ? (
            <p className="text-sm text-muted">Nothing published yet.</p>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
              {s.listings.map((l) => (
                <ListingCard key={l.id} listing={l} pictures={pictures.get(l.id)} sellerPage />
              ))}
            </ul>
          )}
        </section>
        <LeaveDialog
          url={s.storeUrl}
          seller={s.displayName}
          open={leaving}
          onOpenChange={setLeaving}
        />
      </>
    );
  }

  return (
    <div className="dp-dots min-h-screen">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 p-4 md:p-8">
        <header className="flex flex-wrap items-center gap-3">
          <Link href="/" className="flex min-h-11 items-center gap-2.5 text-[19px] font-bold">
            <LogoMark />
            Dotpane
          </Link>
          <Link href="/market" className="ml-auto text-sm font-bold underline">
            Marketplace
          </Link>
        </header>
        <main className="flex flex-col gap-6">{body}</main>
        <p className="text-xs text-muted">
          Panes on Dotpane run in a sandbox and can reach only the places each one lists. You buy on
          the seller’s own store, not on Dotpane.
        </p>
      </div>
    </div>
  );
}
