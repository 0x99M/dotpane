'use client';
// A listing's details (FR-15.3, FR-15.4; OQ-116, screen 22): three steps (About, Price, License)
// in a wide dialog, with what buyers will see beside them, and the buttons always in reach.
// Saving makes or changes the listing's words; a new version of the pane needs "Publish".
import {
  LICENSE_TEXT,
  MARKET,
  PANE,
  type SellerListing,
  type SellerProfile,
} from '@dotpane/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { Button } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Input } from '../../components/ui/Input.tsx';
import { PaneThumb } from '../../components/ui/PaneThumb.tsx';
import { Select } from '../../components/ui/Select.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { cx } from '../../components/ui/cx.ts';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { studioKeys } from './keys.ts';
import { OwnPicture, stateLines } from './ListingsTab.tsx';

type Access = SellerListing['access'];
type License = SellerListing['license'];

interface FormState {
  paneId: string;
  name: string;
  summary: string;
  description: string;
  tags: string[];
  access: Access;
  buyUrl: string;
  gumroadProductId: string;
  lemonSqueezyProductId: string;
  license: License;
  licenseText: string;
}

const fromListing = (l: SellerListing | undefined): FormState => ({
  paneId: l?.paneId ?? '',
  name: l?.name ?? '',
  summary: l?.summary ?? '',
  description: l?.description ?? '',
  tags: l?.tags ?? [],
  access: l?.access ?? 'key',
  buyUrl: l?.buyUrl ?? '',
  gumroadProductId: l?.gumroadProductId ?? '',
  lemonSqueezyProductId: l?.lemonSqueezyProductId ?? '',
  license: l?.license ?? 'personal',
  licenseText: l?.licenseText ?? '',
});

/** The api's body: empty optional fields are null. */
export function listingBody(f: FormState) {
  const orNull = (v: string) => (v.trim() === '' ? null : v.trim());
  return {
    paneId: f.paneId,
    name: f.name.trim(),
    summary: f.summary.trim(),
    description: f.description.trim(),
    tags: f.tags,
    access: f.access,
    buyUrl: orNull(f.buyUrl),
    gumroadProductId: f.access === 'key' ? orNull(f.gumroadProductId) : null,
    lemonSqueezyProductId: f.access === 'key' ? orNull(f.lemonSqueezyProductId) : null,
    license: f.license,
    licenseText: f.license === 'custom' ? f.licenseText.trim() : '',
  };
}

const TAG = /^[a-z0-9][a-z0-9-]{0,23}$/u;

/** Typed tags, split on commas and spaces: the ones to add, and why one wasn't. */
export function addTags(
  have: readonly string[],
  typed: string,
): { tags: string[]; problem?: string } {
  const tags = [...have];
  let problem: string | undefined;
  for (const raw of typed.split(/[,\s]+/u)) {
    const tag = raw.trim().toLowerCase();
    if (tag === '' || tags.includes(tag)) continue;
    if (!TAG.test(tag)) problem = `“${raw}” isn’t a tag: letters, digits and dashes, up to 24.`;
    else if (tags.length >= MARKET.maxTags) problem = `Up to ${String(MARKET.maxTags)} tags.`;
    else tags.push(tag);
  }
  return problem === undefined ? { tags } : { tags, problem };
}

const LICENSE_SHORT: Record<License, { title: string; text: string }> = {
  personal: {
    title: 'Personal use',
    text: 'Use and change it on their own canvases. No sharing or reselling the code.',
  },
  commercial: {
    title: 'Commercial use',
    text: 'Also in work for their clients. No reselling or re-publishing it as a pane.',
  },
  custom: { title: 'Your own terms', text: 'Write the text yourself, up to 2,000 characters.' },
};

const STEPS = ['About', 'Price', 'License'] as const;

function RadioCard({
  name,
  value,
  checked,
  title,
  text,
  onChange,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  title: string;
  text: string;
  onChange: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cx(
        'flex flex-col gap-2 rounded-row border-2 p-3.5',
        checked ? 'border-text' : 'border-border',
      )}
    >
      <label className="flex cursor-pointer gap-3">
        <input
          type="radio"
          name={name}
          value={value}
          checked={checked}
          onChange={onChange}
          className="mt-0.5 h-5 w-5 shrink-0 accent-text"
        />
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-bold">{title}</span>
          <span className="text-xs text-muted">{text}</span>
        </span>
      </label>
      {children}
    </div>
  );
}

function Tags({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();
  const add = () => {
    if (typed.trim() === '') return;
    const result = addTags(tags, typed);
    onChange(result.tags);
    setProblem(result.problem);
    if (result.problem === undefined) setTyped('');
  };
  return (
    <div className="flex flex-col gap-2">
      {tags.length > 0 && (
        <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <li
              key={t}
              className="flex min-h-8 items-center gap-1 rounded-pill bg-surface-muted py-0.5 pr-1 pl-3 text-[13px] font-semibold"
            >
              {t}
              <button
                type="button"
                aria-label={`Remove the tag ${t}`}
                className="grid size-6 place-items-center rounded-pill text-muted hover:bg-border hover:text-text"
                onClick={() => {
                  onChange(tags.filter((x) => x !== t));
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        label="Add a tag"
        hint="Like finance or github. Press Enter to add it."
        {...(problem === undefined ? {} : { error: problem })}
        autoCapitalize="none"
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
        }}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add();
          }
        }}
      />
    </div>
  );
}

function BuyersSee({
  form,
  listing,
  seller,
  reaches,
}: {
  form: FormState;
  listing: SellerListing | undefined;
  seller: SellerProfile | null;
  reaches: readonly string[] | null | undefined;
}) {
  const name = form.name.trim() === '' ? 'Its name' : form.name.trim();
  return (
    <div className="flex flex-col gap-3">
      <article
        aria-label="The pane’s card on the Marketplace"
        className="flex flex-col gap-2.5 rounded-card bg-surface p-3 pb-3.5 shadow-card"
      >
        <span className="relative flex h-36 items-center justify-center overflow-hidden rounded-row bg-surface-muted">
          <OwnPicture
            listing={{ id: listing?.id ?? '', name, latestVersion: listing?.latestVersion ?? null }}
            className="h-full w-full"
          />
          <span
            className={cx(
              'absolute top-2.5 left-2.5 inline-flex items-center rounded-pill px-2.5 py-1 text-xs font-extrabold',
              form.access === 'free' ? 'bg-accent text-text' : 'bg-text text-on-dark',
            )}
          >
            {form.access === 'free' ? 'Free' : 'Paid, with a key'}
          </span>
        </span>
        <p className="px-1.5 text-[15px] font-extrabold break-words">{name}</p>
        {form.summary.trim() !== '' && (
          <p className="px-1.5 text-sm break-words text-muted">{form.summary.trim()}</p>
        )}
        <p className="flex flex-wrap gap-x-2 px-1.5 text-xs text-muted">
          <span className="font-semibold text-text">{seller?.displayName ?? 'Your name'}</span>
          {reaches !== undefined && reaches !== null && (
            <span>
              {reaches.length === 0 ? 'Doesn’t use the internet' : `Reaches ${reaches.join(', ')}`}
            </span>
          )}
        </p>
      </article>
      <p className="text-xs text-muted">
        The picture is taken from the pane itself when you publish. “Reaches” comes from the pane’s
        settings; you can’t type it.
      </p>
    </div>
  );
}

export function ListingFormDialog({
  listing,
  seller,
  open,
  onOpenChange,
}: {
  /** The listing to change, or undefined for a new one. */
  listing?: SellerListing | undefined;
  seller: SellerProfile | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const ids = useId();
  const [form, setForm] = useState<FormState>(() => fromListing(listing));
  const [step, setStep] = useState(0);
  const [fullText, setFullText] = useState<License>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const panes = useQuery({
    queryKey: ['panes'],
    queryFn: () => api.call(endpoints.listPanes),
    enabled: open,
  });
  // What the listing's newest version reaches, for the card. The form doesn't wait for it.
  const sources = useQuery({
    queryKey: studioKeys.sources,
    queryFn: () => api.call(endpoints.studioSources),
    enabled: open && listing !== undefined,
    retry: false,
  });
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
  };
  const save = useMutation({
    mutationFn: () => {
      const body = listingBody(form);
      return listing === undefined
        ? api.call(endpoints.createListing, { body })
        : api.call(endpoints.updateListing, { params: { id: listing.id }, body });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: studioKeys.all });
      onOpenChange(false);
    },
  });
  // Only the seller's own panes with a saved version: not Gallery copies, not bought panes.
  const own = (panes.data ?? []).filter(
    (p) =>
      p.gallerySlug === null &&
      p.latestVersionNumber !== null &&
      (p.listing === null || p.id === listing?.paneId),
  );
  const options = own.map((p) => ({
    value: p.id,
    label: `${p.name} · version ${String(p.latestVersionNumber)}`,
  }));
  const chosen = own.find((p) => p.id === form.paneId);
  const ready =
    form.paneId !== '' &&
    form.name.trim() !== '' &&
    (form.license !== 'custom' || form.licenseText.trim() !== '');
  const last = step === STEPS.length - 1;
  const state = listing === undefined ? undefined : stateLines(listing, false).now;
  const reaches = sources.data?.listings.find((s) => s.listingId === listing?.id)?.reaches;

  const about = (
    <>
      <div className="flex items-end gap-3">
        <PaneThumb name={chosen?.name ?? form.name} className="mb-0.5 h-11" />
        <Select
          label="Pane"
          className="min-w-0 flex-1"
          value={form.paneId}
          options={[{ value: '', label: 'Choose a pane' }, ...options]}
          onValueChange={(value) => {
            set('paneId', value);
          }}
        />
      </div>
      <p className="-mt-2 text-xs text-muted">
        One of your panes with a saved version. Buyers get the version you publish, not your later
        edits.
      </p>
      <Input
        label="Name"
        maxLength={PANE.maxNameLength}
        value={form.name}
        onChange={(e) => {
          set('name', e.target.value);
        }}
      />
      <Input
        label="One line"
        maxLength={140}
        hint={`${String(form.summary.length)} of 140`}
        value={form.summary}
        onChange={(e) => {
          set('summary', e.target.value);
        }}
      />
      <Textarea
        label="Description"
        rows={4}
        maxLength={4000}
        hint="What it does, what the buyer needs (a key? which service?), and what they get."
        value={form.description}
        onChange={(e) => {
          set('description', e.target.value);
        }}
      />
      <Tags
        tags={form.tags}
        onChange={(tags) => {
          set('tags', tags);
        }}
      />
    </>
  );

  const price = (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-bold">How buyers get it</legend>
        <RadioCard
          name={`${ids}-access`}
          value="free"
          checked={form.access === 'free'}
          title="Free"
          text="Anyone adds it in one click."
          onChange={() => {
            set('access', 'free');
          }}
        />
        <RadioCard
          name={`${ids}-access`}
          value="key"
          checked={form.access === 'key'}
          title="Paid, with a key"
          text="You sell it on your own store. Buyers redeem the key you give them."
          onChange={() => {
            set('access', 'key');
          }}
        />
      </fieldset>
      <Input
        label="Where to buy it (optional)"
        type="url"
        placeholder="https://"
        hint="Left empty, buyers go to your profile’s store link."
        value={form.buyUrl}
        onChange={(e) => {
          set('buyUrl', e.target.value);
        }}
      />
      {form.access === 'key' && (
        <details
          className="rounded-row bg-surface-muted p-3.5"
          {...(form.gumroadProductId !== '' || form.lemonSqueezyProductId !== ''
            ? { open: true }
            : {})}
        >
          <summary className="cursor-pointer text-sm font-bold">
            Selling on Gumroad or Lemon Squeezy?
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-xs text-muted">
              Add the product’s id and the keys that store sends work here too. You don’t need to
              make keys in Dotpane.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Gumroad product id"
                value={form.gumroadProductId}
                onChange={(e) => {
                  set('gumroadProductId', e.target.value);
                }}
              />
              <Input
                label="Lemon Squeezy product id"
                value={form.lemonSqueezyProductId}
                onChange={(e) => {
                  set('lemonSqueezyProductId', e.target.value);
                }}
              />
            </div>
          </div>
        </details>
      )}
    </>
  );

  const license = (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-bold">What buyers may do with it</legend>
        {(['personal', 'commercial', 'custom'] as const).map((l) => (
          <RadioCard
            key={l}
            name={`${ids}-license`}
            value={l}
            checked={form.license === l}
            title={LICENSE_SHORT[l].title}
            text={LICENSE_SHORT[l].text}
            onChange={() => {
              set('license', l);
            }}
          >
            {l !== 'custom' && (
              <>
                <button
                  type="button"
                  aria-expanded={fullText === l}
                  className="ml-8 self-start text-xs font-bold underline"
                  onClick={() => {
                    setFullText((now) => (now === l ? undefined : l));
                  }}
                >
                  {fullText === l ? 'Hide the full text' : 'Read the full text'}
                  <span className="sr-only"> of {LICENSE_SHORT[l].title}</span>
                </button>
                {fullText === l && <p className="ml-8 text-xs">{LICENSE_TEXT[l]}</p>}
              </>
            )}
          </RadioCard>
        ))}
      </fieldset>
      {form.license === 'custom' && (
        <Textarea
          label="Your license"
          rows={5}
          maxLength={2000}
          hint={`${String(form.licenseText.length)} of 2,000`}
          value={form.licenseText}
          onChange={(e) => {
            set('licenseText', e.target.value);
          }}
        />
      )}
      <p className="text-xs text-muted">
        Buyers see the license on the pane’s page before they buy.
      </p>
    </>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setForm(fromListing(listing));
          setStep(0);
        }
        save.reset();
        onOpenChange(next);
      }}
      size="wide"
      title={listing === undefined ? 'New listing' : `Edit “${listing.name}”`}
      description={state ?? 'Saved as a draft. Publish it from the list when it’s ready.'}
    >
      <form
        id={`${ids}-form`}
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save.mutate();
        }}
      >
        <ol aria-label="Steps" className="flex flex-wrap gap-1.5">
          {STEPS.map((name, i) => (
            <li key={name}>
              <button
                type="button"
                {...(i === step ? { 'aria-current': 'step' as const } : {})}
                className={cx(
                  'flex min-h-10 items-center gap-2 rounded-pill pr-4 pl-1.5 text-[13px] font-bold',
                  i === step ? 'bg-text text-on-dark' : 'text-muted hover:bg-surface-muted',
                )}
                onClick={() => {
                  setStep(i);
                }}
              >
                <span
                  aria-hidden="true"
                  className={cx(
                    'grid size-7 place-items-center rounded-pill text-xs',
                    i === step ? 'bg-surface text-text' : 'bg-surface-muted',
                  )}
                >
                  {i + 1}
                </span>
                {name}
              </button>
            </li>
          ))}
        </ol>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            {step === 0 ? about : step === 1 ? price : license}
          </div>
          <aside aria-label="What buyers see" className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold tracking-wide text-muted uppercase">
                What buyers see
              </h3>
              <button
                type="button"
                aria-expanded={previewOpen}
                className="min-h-9 rounded-pill px-2.5 text-[13px] font-bold underline lg:hidden"
                onClick={() => {
                  setPreviewOpen((v) => !v);
                }}
              >
                {previewOpen ? 'Hide it' : 'See what buyers see'}
              </button>
            </div>
            <div className={cx(!previewOpen && 'hidden lg:block')}>
              <BuyersSee form={form} listing={listing} seller={seller} reaches={reaches} />
            </div>
          </aside>
        </div>
        {save.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error)}
          </p>
        )}
        {/* Always in reach: the dialog's content scrolls under it. */}
        <div className="sticky -bottom-7 -mx-7 -mb-7 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-7 py-4">
          {typeof listing?.liveVersion === 'number' && (
            <p className="mr-auto max-w-md text-xs text-muted">
              Changes to the words show to buyers when you save. A new version of the pane needs
              “Publish”.
            </p>
          )}
          <Button
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant={last ? 'primary' : 'secondary'}
            disabled={!ready}
            loading={save.isPending}
          >
            {listing === undefined ? 'Save draft' : 'Save changes'}
          </Button>
          {!last && (
            <Button
              variant="primary"
              onClick={() => {
                setStep((s) => s + 1);
              }}
            >
              Next: {STEPS[step + 1]}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
