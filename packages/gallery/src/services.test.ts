// TC-GL-026: the services the Keys page offers are read from the Gallery's own panes (OQ-116).
import { KEY_HELP_SERVICES, whereToFindKey } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';

import { galleryIndex, type GalleryIndexEntry, keyServices } from './index.ts';

function pane(
  slug: string,
  order: number,
  secrets: Record<string, { label: string; hosts: string[] }>,
  more: Partial<GalleryIndexEntry> = {},
): GalleryIndexEntry {
  return {
    slug,
    order,
    plan: 'pro',
    summary: slug,
    tags: ['x'],
    refresh: 'Every 5 minutes',
    steps: [{ head: 'Ask.', text: 'x' }],
    manifest: JSON.stringify({ name: slug, secrets }),
    ...more,
  };
}

describe('keyServices', () => {
  it('TC-GL-026 names a service by what its labels share, and joins a service’s two keys', () => {
    const services = keyServices([
      pane('prs', 2, {
        GITHUB_TOKEN: {
          label: 'GitHub token with Pull requests read access',
          hosts: ['api.github.com'],
        },
      }),
      pane('issues', 1, {
        GITHUB_TOKEN: { label: 'GitHub token with Issues read access', hosts: ['api.github.com'] },
      }),
      pane(
        'issues-max',
        3,
        {
          GITHUB_TOKEN: {
            label: 'GitHub token with Issues read and write access',
            hosts: ['api.github.com'],
          },
        },
        { plan: 'max', extends: 'issues' },
      ),
      pane('board', 4, {
        TRELLO_KEY: {
          label: 'Trello API key (from your Power-Up’s admin page)',
          hosts: ['api.trello.com'],
        },
        TRELLO_TOKEN: { label: 'Trello token made with that key', hosts: ['api.trello.com'] },
      }),
      pane(
        'teaching',
        5,
        { DEMO_KEY: { label: 'Demo key', hosts: ['api.example.com'] } },
        { example: true },
      ),
      pane('clock', 6, {}),
    ]);
    expect(services).toEqual([
      {
        name: 'GitHub',
        hosts: ['api.github.com'],
        // What the labels share; each pane says which access it needs.
        slots: [{ name: 'GITHUB_TOKEN', label: 'GitHub token', varies: true }],
        // The Max pane counts with the pane it extends; the Gallery's order.
        panes: 2,
        slugs: ['issues', 'prs'],
      },
      {
        name: 'Trello',
        hosts: ['api.trello.com'],
        slots: [
          {
            name: 'TRELLO_KEY',
            label: 'Trello API key (from your Power-Up’s admin page)',
            varies: false,
          },
          { name: 'TRELLO_TOKEN', label: 'Trello token made with that key', varies: false },
        ],
        panes: 1,
        slugs: ['board'],
      },
    ]);
  });

  it('TC-GL-026 where to find a key: a sentence for each of the nine services shown first, and only for real services', () => {
    const services = keyServices(galleryIndex());
    const names = new Set(services.map((s) => s.name));
    // A renamed or dropped service can't leave a sentence behind.
    expect(KEY_HELP_SERVICES.filter((name) => !names.has(name))).toEqual([]);
    // The nine the "Add a key" dialog shows first each have one.
    expect(
      services
        .slice(0, 9)
        .map((s) => s.name)
        .filter((name) => whereToFindKey(name) === undefined),
    ).toEqual([]);
    // Each reads on from "Where to find it:" and ends as a sentence.
    for (const name of KEY_HELP_SERVICES) {
      const text = whereToFindKey(name) ?? '';
      expect(text, name).toMatch(/^[a-z]/u);
      expect(text, name).toMatch(/\.$/u);
      expect(text.length, name).toBeLessThanOrEqual(160);
    }
    expect(whereToFindKey('Something else')).toBeUndefined();
  });

  it('TC-GL-026 every service of the real Gallery has a proper name, hosts and a label', () => {
    const services = keyServices(galleryIndex());
    expect(services.length).toBeGreaterThan(100);
    expect(services[0]?.name).toBe('GitHub');
    const names = services.map((s) => s.name);
    for (const service of services) {
      // A name is a few words that start with a letter or digit, never a sentence's first words.
      expect(service.name, service.slots[0]?.name).toMatch(/^[\p{L}\p{N}][\p{L}\p{N} .&-]{1,29}$/u);
      expect(service.name, service.slots[0]?.name).not.toMatch(/^(The|From|Your|A|An)\b/u);
      expect(service.name.split(' ').length, service.name).toBeLessThanOrEqual(4);
      expect(service.hosts.length, service.name).toBeGreaterThan(0);
      expect(service.panes, service.name).toBeGreaterThan(0);
      for (const slot of service.slots) expect(slot.label.length, slot.name).toBeGreaterThan(3);
    }
    // The ones whose labels don't start with the service's name.
    expect(names).toEqual(expect.arrayContaining(['Jira', 'Google Calendar', 'Deutsche Bahn']));
    // A slot belongs to one service only.
    const slots = services.flatMap((s) =>
      s.slots.map((slot) => `${slot.name} ${s.hosts.join(' ')}`),
    );
    expect(new Set(slots).size).toBe(slots.length);
  });
});
