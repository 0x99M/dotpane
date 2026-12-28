// What the operator desk works out for the reader (FR-24.3): the lines that changed between two
// versions of a file, and a short list of things checked. Nothing here decides anything; it only
// points at what to read.
import { countHidden, type DeskMarketVersion, type DeskWallVersion } from '@dotpane/shared';

export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** Files longer than this are shown whole, with no comparison: the table would be too large. */
export const DIFF_MAX_LINES = 1500;

/**
 * The lines of `after` against `before` (a longest common subsequence, line by line): what
 * stayed, what went and what came. Undefined when either is too long to compare.
 */
export function lineDiff(before: string, after: string): DiffLine[] | undefined {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  if (a.length > DIFF_MAX_LINES || b.length > DIFF_MAX_LINES) return undefined;
  const width = b.length + 1;
  // common[i * width + j]: how many lines a[i…] and b[j…] have in common, in order.
  const common = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      common[i * width + j] =
        a[i] === b[j]
          ? (common[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(common[(i + 1) * width + j] ?? 0, common[i * width + j + 1] ?? 0);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i] ?? '';
    const right = b[j] ?? '';
    if (left === right) {
      out.push({ kind: 'same', text: left });
      i += 1;
      j += 1;
    } else if ((common[(i + 1) * width + j] ?? 0) >= (common[i * width + j + 1] ?? 0)) {
      out.push({ kind: 'removed', text: left });
      i += 1;
    } else {
      out.push({ kind: 'added', text: right });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) out.push({ kind: 'removed', text: a[i] ?? '' });
  for (; j < b.length; j += 1) out.push({ kind: 'added', text: b[j] ?? '' });
  return out;
}

export function diffCount(lines: readonly DiffLine[]): { added: number; removed: number } {
  return {
    added: lines.filter((l) => l.kind === 'added').length,
    removed: lines.filter((l) => l.kind === 'removed').length,
  };
}

/** One thing checked: fine, or something to look at. */
export interface Check {
  ok: boolean;
  text: string;
}

const hidden = (...texts: string[]): Check => {
  const n = texts.reduce((sum, text) => sum + countHidden(text), 0);
  return n === 0
    ? { ok: true, text: 'Hidden characters in the code: none' }
    : {
        ok: false,
        text: `${String(n)} hidden character${n === 1 ? '' : 's'} in the code: written out where they are`,
      };
};

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const keys = (value: unknown): string[] =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.keys(value) : [];
const part = (manifest: unknown, name: string): unknown =>
  typeof manifest === 'object' && manifest !== null
    ? (manifest as Record<string, unknown>)[name]
    : undefined;

/** A manifest's hosts and the names of the keys it asks for, read as text: it is a seller's. */
export function manifestFacts(manifest: unknown): { hosts: string[]; slots: string[] } {
  return { hosts: list(part(manifest, 'network')), slots: keys(part(manifest, 'secrets')) };
}

export function wallChecks(version: DeskWallVersion): Check[] {
  return [
    { ok: true, text: 'Runs here with no network: a public pane can call nothing' },
    version.link.startsWith('https://')
      ? { ok: true, text: 'The link is https' }
      : { ok: false, text: 'The link is not https' },
    hidden(version.html, version.css, version.js, version.name, version.by, version.tagline),
    { ok: false, text: 'The link was not opened: look at where it leads yourself' },
  ];
}

export function marketChecks(listing: DeskMarketVersion): Check[] {
  const now = manifestFacts(listing.version.manifest);
  const before = listing.approved === null ? undefined : manifestFacts(listing.approved.manifest);
  const newHosts = before === undefined ? [] : now.hosts.filter((h) => !before.hosts.includes(h));
  const newSlots = before === undefined ? [] : now.slots.filter((s) => !before.slots.includes(s));
  return [
    now.hosts.length === 0
      ? { ok: true, text: 'Calls nothing' }
      : newHosts.length === 0
        ? {
            ok: true,
            text:
              before === undefined
                ? `Calls ${now.hosts.join(', ')}`
                : 'Calls the same hosts as the version buyers have',
          }
        : {
            ok: false,
            text: `New host${newHosts.length === 1 ? '' : 's'}: ${newHosts.join(', ')}`,
          },
    newSlots.length === 0
      ? {
          ok: true,
          text:
            now.slots.length === 0
              ? 'Asks for no key'
              : before === undefined
                ? `Asks for ${now.slots.join(', ')}`
                : 'Asks for the same keys as before',
        }
      : { ok: false, text: `Asks for a new key: ${newSlots.join(', ')}` },
    hidden(listing.version.html, listing.version.css, listing.version.js, listing.name),
    listing.pictures.length === 3
      ? { ok: true, text: 'Pictures: 3 of 3' }
      : { ok: false, text: `Pictures: ${String(listing.pictures.length)} of 3` },
  ];
}
