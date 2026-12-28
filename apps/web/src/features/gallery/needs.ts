// What a Gallery pane needs before it runs, in the words the app uses everywhere it lists
// Gallery panes (the Gallery, a pane's page, the canvas's "Add pane"): by service name, and
// whether the user already has a key for it.
import type { GalleryEntry, KeyService, SecretSummary } from '@dotpane/shared';

export const galleryKey = ['gallery'] as const;

type Slot = GalleryEntry['manifest']['secrets'][string];

/** A host as a manifest writes it (exact, or `*.example.com`) against one a key may go to. */
const hostMatches = (pattern: string, host: string) =>
  pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : pattern === host;

/** The user's first key that may be sent to one of the slot's hosts. */
export const keyFor = (slot: Slot, secrets: readonly SecretSummary[]) =>
  secrets.find((s) => slot.hosts.some((p) => s.allowedHosts.some((h) => hostMatches(p, h))));
export const hasKeyFor = (slot: Slot, secrets: readonly SecretSummary[]) =>
  keyFor(slot, secrets) !== undefined;

export const titled = (tag: string) =>
  tag.charAt(0).toUpperCase() + tag.slice(1).replace(/-/gu, ' ');
const article = (name: string) => (/^[aeiou]/iu.test(name) ? 'an' : 'a');

/**
 * What a Gallery pane needs before it runs, by service: "Uses your Todoist key" when the user
 * has one for every slot, "Needs an Asana key" otherwise; undefined for a pane with no key.
 * `what` names the thing alone ("A Todoist key"), for a list of facts. `ready` with "(you have
 * one)" is the reader's to add there.
 */
export function needLine(
  entry: GalleryEntry,
  secrets: readonly SecretSummary[],
  services: readonly KeyService[],
): { text: string; what: string; ready: boolean } | undefined {
  const slots = Object.entries(entry.manifest.secrets);
  if (slots.length === 0) return undefined;
  // The service's name when the Gallery's catalogue has the slot; otherwise the pane's own words.
  const serviceOf = (slot: string, def: Slot) =>
    services.find(
      (s) => s.slots.some((x) => x.name === slot) && s.hosts.some((h) => def.hosts.includes(h)),
    )?.name;
  const ready = slots.every(([, def]) => hasKeyFor(def, secrets));
  const [first] = slots;
  if (slots.length > 1 || first === undefined)
    return {
      text: ready ? 'Uses keys you have' : `Needs ${String(slots.length)} keys`,
      what: `${String(slots.length)} keys`,
      ready,
    };
  const service = serviceOf(first[0], first[1]);
  if (service === undefined)
    return {
      text: ready ? 'Uses a key you have' : `Needs: ${first[1].label}`,
      what: first[1].label,
      ready,
    };
  return {
    text: ready ? `Uses your ${service} key` : `Needs ${article(service)} ${service} key`,
    what: `${article(service) === 'an' ? 'An' : 'A'} ${service} key`,
    ready,
  };
}
