// The services the Gallery's panes take a key for (OQ-116, screen 14): what the app's Keys page
// offers when a user adds a key, with the slot name and hosts a Gallery pane expects, so a key
// added there fits those panes without the user typing a host name.
//
// Nothing here is written by hand per pane: a service is read from the panes' own manifests. Its
// name is the words every label of a slot starts with, up to the first general word ("GitHub
// token with …" → "GitHub"); the few labels that don't start with the service's name are named
// in NAMES below, and the test fails on a name that isn't a name.
import * as z from 'zod';

/** What is read of a pane: a `GalleryIndexEntry` has all of it. */
export interface PaneWithSlots {
  slug: string;
  order: number;
  /** manifest.json as text. */
  manifest: string;
  example?: true | undefined;
  extends?: string | undefined;
}

export interface KeySlot {
  /** The slot's name in pane code, and the name the key gets: `GITHUB_TOKEN`. */
  name: string;
  /**
   * What to paste, in the panes' own words: the label when every pane says the same, otherwise
   * what the labels share ("GitHub token", or "GitHub key" when they share only the name); each
   * pane then says which access it needs.
   */
  label: string;
  /** True when panes ask for different access, so `label` is only the common part. */
  varies: boolean;
}

export interface KeyService {
  name: string;
  /** Where its keys may be sent: the hosts the panes' slots name. */
  hosts: string[];
  /** One, or the two parts some services need (Trello's key and token). */
  slots: KeySlot[];
  /** How many of the Gallery's panes use it, counting an extended (Max) pane with its base. */
  panes: number;
  /** A few of them, in the Gallery's order. */
  slugs: string[];
}

// Words a service's name ends before.
const GENERAL = new Set(
  (
    'token tokens key keys api personal restricted classic access database repository account ' +
    'demo secret auth oauth bot webhook read app private integration service legacy user ' +
    'project workspace team organization admin write bearer application developer rest public ' +
    'client management read-only server site live test internal with password stats uptime ' +
    'data free'
  ).split(' '),
);

// Slots whose label doesn't begin with the service's name.
const NAMES: Readonly<Record<string, string>> = {
  CRUX_API_KEY: 'Chrome UX Report',
  DB_API_KEY: 'Deutsche Bahn',
  DB_CLIENT_ID: 'Deutsche Bahn',
  ENTSOE_TOKEN: 'ENTSO-E',
  FIRMS_MAP_KEY: 'NASA FIRMS',
  HONEYCOMB_API_KEY: 'Honeycomb',
  ICAL_PATH: 'Google Calendar',
  JIRA_EMAIL: 'Jira',
  JIRA_TOKEN: 'Jira',
  KIT_KEY: 'Kit',
  STEAM_API_KEY: 'Steam',
  TRAFIKLAB_KEY: 'Trafiklab',
  TURSO_TOKEN: 'Turso',
  WRIKE_TOKEN: 'Wrike',
};

const SlotsSchema = z.looseObject({
  secrets: z
    .record(z.string(), z.looseObject({ label: z.string(), hosts: z.array(z.string()) }))
    .default({}),
});

function sharedWords(labels: readonly string[]): string[] {
  let words = (labels[0] ?? '').split(' ');
  for (const label of labels.slice(1)) {
    const other = label.split(' ');
    let n = 0;
    while (n < words.length && words[n] === other[n]) n += 1;
    words = words.slice(0, n);
  }
  return words;
}

function nameFrom(labels: readonly string[]): string {
  const out: string[] = [];
  for (const word of sharedWords(labels)) {
    if (word.startsWith('(') || GENERAL.has(word.toLowerCase().replace(/[(),:]/gu, ''))) break;
    out.push(word);
  }
  return out.join(' ').replace(/[,:]$/u, '');
}

/**
 * What the labels share, ended at "token", "key" or "ID" so it reads as a thing to paste
 * ("GitHub token with Issues read access" and "GitHub token with …" → "GitHub token"). Labels
 * that share no such word leave only the service's name: "GitHub key".
 */
function commonLabel(labels: readonly string[], name: string): string {
  const words = sharedWords(labels);
  while (words.length > 0 && !/^(token|key|id)$/iu.test(words.at(-1) ?? '')) words.pop();
  return words.length === 0 ? `${name} key` : words.join(' ');
}

interface Found {
  slot: string;
  hosts: string[];
  labels: Set<string>;
  /** Base panes (a Max pane counts as the pane it extends). */
  bases: Map<string, number>;
}

/** Every service the given panes take a key for, the most used first. */
export function keyServices(index: readonly PaneWithSlots[]): KeyService[] {
  const found = new Map<string, Found>();
  for (const pane of index) {
    if (pane.example === true) continue;
    const { secrets } = SlotsSchema.parse(JSON.parse(pane.manifest));
    for (const [slot, { label, hosts }] of Object.entries(secrets)) {
      const key = `${slot} ${[...hosts].sort().join(' ')}`;
      const entry: Found = found.get(key) ?? {
        slot,
        hosts,
        labels: new Set<string>(),
        bases: new Map<string, number>(),
      };
      entry.labels.add(label);
      const base = pane.extends ?? pane.slug;
      entry.bases.set(base, Math.min(entry.bases.get(base) ?? pane.order, pane.order));
      found.set(key, entry);
    }
  }

  const services = new Map<string, KeyService & { order: Map<string, number> }>();
  for (const entry of found.values()) {
    const labels = [...entry.labels].sort();
    const name = NAMES[entry.slot] ?? nameFrom(labels);
    // A slot no pane's label names (an optional second calendar, say) isn't a service to offer.
    if (name === '' || /^(Calendar|Second|Third)\b/u.test(name)) continue;
    const key = `${name} ${[...entry.hosts].sort().join(' ')}`;
    const service = services.get(key) ?? {
      name,
      hosts: entry.hosts,
      slots: [],
      panes: 0,
      slugs: [],
      order: new Map<string, number>(),
    };
    service.slots.push({
      name: entry.slot,
      label: labels.length === 1 ? (labels[0] ?? '') : commonLabel(labels, name),
      varies: labels.length > 1,
    });
    for (const [slug, order] of entry.bases) service.order.set(slug, order);
    services.set(key, service);
  }

  return [...services.values()]
    .map(({ order, ...service }) => {
      const slugs = [...order].sort((a, b) => a[1] - b[1]).map(([slug]) => slug);
      return {
        ...service,
        slots: service.slots.sort((a, b) => a.name.localeCompare(b.name)),
        panes: slugs.length,
        slugs: slugs.slice(0, 4),
      };
    })
    .sort((a, b) => b.panes - a.panes || a.name.localeCompare(b.name));
}
