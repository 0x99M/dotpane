'use client';
// The seller's public profile (FR-15.1; OQ-116, screen 19): the form, and beside it what buyers
// see at /u/<handle> as it is typed, with the seller's live panes.
import type { SellerListing, SellerProfile } from '@dotpane/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { httpsUrl } from '../market/parts.tsx';
import { studioKeys } from './keys.ts';
import { OwnPicture } from './ListingsTab.tsx';

const CARD = 'rounded-card bg-surface shadow-card';
const BIO_MAX = 400;

const plural = (n: number, one: string, many: string) =>
  n === 1 ? `1 ${one}` : `${String(n)} ${many}`;

function Preview({
  displayName,
  handle,
  bio,
  storeUrl,
  listings,
}: {
  displayName: string;
  handle: string;
  bio: string;
  storeUrl: string;
  listings: SellerListing[];
}) {
  const store = httpsUrl(storeUrl.trim() === '' ? null : storeUrl.trim());
  const live = listings.filter((l) => l.liveVersion !== null);
  const name = displayName.trim() === '' ? 'Your name' : displayName.trim();
  return (
    <section aria-label="What buyers see" className="flex flex-col gap-3">
      <h2 className="text-xs font-bold tracking-wide text-muted uppercase">What buyers see</h2>
      <div className={`${CARD} flex flex-col gap-4 p-5`}>
        <div className="flex items-center gap-3.5">
          <span
            aria-hidden="true"
            className="grid size-14 shrink-0 place-items-center rounded-full bg-accent text-xl font-extrabold"
          >
            {name.charAt(0).toUpperCase()}
          </span>
          <div className="flex min-w-0 flex-col">
            <p className="truncate text-lg font-extrabold">{name}</p>
            <p className="truncate text-xs text-muted">
              /u/{handle.trim() === '' ? 'your-handle' : handle.trim().toLowerCase()} ·{' '}
              {plural(live.length, 'pane', 'panes')}
            </p>
          </div>
        </div>
        {bio.trim() !== '' && <p className="text-sm text-muted">{bio.trim()}</p>}
        {store !== null && (
          <div className="flex flex-col items-start gap-1">
            <span className="inline-flex min-h-10 items-center rounded-pill bg-accent px-4 text-sm font-bold">
              Get panes
            </span>
            <span className="text-xs text-muted">Opens {store.host}</span>
          </div>
        )}
        {live.length > 0 && (
          <ul aria-label="Your panes on the Marketplace" className="grid grid-cols-3 gap-2">
            {live.slice(0, 6).map((l) => (
              <li key={l.id} className="flex min-w-0 flex-col gap-1">
                <OwnPicture listing={l} className="h-16 w-full" />
                <span className="truncate text-xs font-bold">{l.name}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function ProfileTab({
  profile,
  listings,
}: {
  profile: SellerProfile | null;
  listings: SellerListing[];
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [storeUrl, setStoreUrl] = useState(profile?.storeUrl ?? '');
  const save = useMutation({
    mutationFn: () =>
      api.call(endpoints.saveStudioProfile, {
        body: {
          handle: handle.trim().toLowerCase(),
          displayName: displayName.trim(),
          bio: bio.trim(),
          storeUrl: storeUrl.trim() === '' ? null : storeUrl.trim(),
        },
      }),
    onSuccess: (p) => {
      client.setQueryData(studioKeys.profile, { profile: p });
      toast({ title: 'Profile saved' });
    },
  });
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <section aria-labelledby="profile-form" className={`${CARD} p-5 md:p-6`}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="profile-form" className="text-base font-extrabold">
              Your public page
            </h2>
            {profile !== null && (
              <Link href={`/u/${profile.handle}`} className="text-sm font-bold underline">
                Open /u/{profile.handle}
              </Link>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Name shown"
              maxLength={60}
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
              }}
            />
            <Input
              label="Handle"
              hint="3–30 letters, digits and dashes. Your page is /u/ and then this."
              maxLength={30}
              autoCapitalize="none"
              spellCheck={false}
              value={handle}
              onChange={(e) => {
                setHandle(e.target.value);
              }}
            />
          </div>
          <Input
            label="Your store’s link"
            type="url"
            placeholder="https://"
            hint="The “Get panes” button goes here. Buyers see where it leads before they leave Dotpane."
            value={storeUrl}
            onChange={(e) => {
              setStoreUrl(e.target.value);
            }}
          />
          <Textarea
            label="About you"
            rows={3}
            maxLength={BIO_MAX}
            hint={`${String(bio.length)} of ${String(BIO_MAX)}`}
            value={bio}
            onChange={(e) => {
              setBio(e.target.value);
            }}
          />
          {save.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(save.error)}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              type="submit"
              variant="primary"
              disabled={handle.trim() === '' || displayName.trim() === ''}
              loading={save.isPending}
            >
              Save profile
            </Button>
            <p className="text-xs text-muted">Changes show on your page as soon as you save.</p>
          </div>
        </form>
      </section>
      <Preview
        displayName={displayName}
        handle={handle}
        bio={bio}
        storeUrl={storeUrl}
        listings={listings}
      />
    </div>
  );
}
