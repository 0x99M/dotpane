'use client';
// The Seller studio (FR-15.1, FR-15.3, FR-15.5, FR-15.9; OQ-116, screens 19 and 22): an Ultra
// seller's listings, license keys and public profile. Other plans see what Ultra adds.
import type { SellerListing } from '@dotpane/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { PageHeader } from '../../components/shell/PageHeader.tsx';
import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { ErrorState } from '../../components/ui/ErrorState.tsx';
import { Skeleton } from '../../components/ui/Skeleton.tsx';
import { Tab, TabList, TabPanel, Tabs } from '../../components/ui/Tabs.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useMe } from '../../lib/hooks.ts';
import { studioKeys } from './keys.ts';
import { KeysTab } from './KeysTab.tsx';
import { ListingFormDialog } from './ListingForm.tsx';
import { ListingsTab } from './ListingsTab.tsx';
import { ProfileTab } from './ProfileTab.tsx';
import { StudioPreview } from './StudioPreview.tsx';

type TabName = 'listings' | 'keys' | 'profile';

export function StudioView() {
  const me = useMe();
  const ultra = me.data?.plan === 'ultra';
  const profile = useQuery({
    queryKey: studioKeys.profile,
    queryFn: () => api.call(endpoints.studioProfile),
    enabled: ultra,
  });
  const listings = useQuery({
    queryKey: studioKeys.listings,
    queryFn: () => api.call(endpoints.studioListings),
    enabled: ultra,
  });
  const [tab, setTab] = useState<TabName>('listings');
  const [editing, setEditing] = useState<SellerListing | 'new'>();
  // The listing "Make keys" was pressed on: chosen when the keys tab opens.
  const [keysFor, setKeysFor] = useState<string>();
  const ready = ultra && profile.isSuccess && listings.isSuccess;

  let body;
  if (me.isPending) body = <Skeleton className="h-40" />;
  else if (!ultra) body = <StudioPreview />;
  else if (profile.isPending || listings.isPending) body = <Skeleton className="h-40" />;
  else if (profile.isError || listings.isError)
    body = (
      <ErrorState
        message={errorMessage(profile.error ?? listings.error)}
        onRetry={() => {
          void profile.refetch();
          void listings.refetch();
        }}
      />
    );
  else
    body = (
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as TabName);
        }}
      >
        <TabList label="Seller studio">
          <Tab value="listings">Listings</Tab>
          <Tab value="keys">License keys</Tab>
          <Tab value="profile">Profile</Tab>
        </TabList>
        <TabPanel value="listings">
          <ListingsTab
            listings={listings.data}
            hasProfile={profile.data.profile !== null}
            onEdit={setEditing}
            onNew={() => {
              setEditing('new');
            }}
            onMakeKeys={(listing) => {
              setKeysFor(listing.id);
              setTab('keys');
            }}
            onProfile={() => {
              setTab('profile');
            }}
          />
        </TabPanel>
        <TabPanel value="keys">
          <KeysTab listings={listings.data} preselect={keysFor} />
        </TabPanel>
        <TabPanel value="profile">
          <ProfileTab profile={profile.data.profile} listings={listings.data} />
        </TabPanel>
      </Tabs>
    );

  const handle = profile.data?.profile?.handle;
  return (
    <>
      <PageHeader
        title="Seller studio"
        actions={
          ready ? (
            <>
              {handle !== undefined && (
                <Link href={`/u/${handle}`} className={buttonClasses('secondary', 'sm')}>
                  See your public page
                </Link>
              )}
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditing('new');
                }}
              >
                New listing
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="p-4 md:p-6">{body}</div>
      {ready && (
        <ListingFormDialog
          key={editing === undefined || editing === 'new' ? 'new' : editing.id}
          listing={editing === 'new' ? undefined : editing}
          seller={profile.data.profile}
          open={editing !== undefined}
          onOpenChange={(open) => {
            if (!open) setEditing(undefined);
          }}
        />
      )}
    </>
  );
}
