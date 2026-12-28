// FR-17.2, FR-20.5, SEC-26: what a viewer gets from a shared canvas, and what its panes need.
import type { Repositories } from '@dotpane/db';
import { describe, expect, it } from 'vitest';

import { canvasNeeds, sharedCanvas } from './shared-canvas.ts';

const OWNER = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const CANVAS = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60';
const SECTION = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a61',
  name: 'Deploys',
  color: 'lime',
  x: 0,
  y: 0,
  w: 12,
  h: 6,
};

const manifest = (secrets: Record<string, string[]>, network: string[]) => ({
  name: 'Fixture',
  size: { default: [2, 2] },
  secrets: Object.fromEntries(
    Object.entries(secrets).map(([slot, hosts]) => [slot, { label: slot, hosts, required: true }]),
  ),
  network,
});

interface Placed {
  id: string;
  paneName: string;
  pinned?: number | null;
  latest: number | null;
  listingVersion?: number | null;
  manifest?: unknown;
}

/** Repositories that know one owner's canvas and its placements. */
function repos(canvas: Record<string, unknown> | undefined, placed: Placed[]): Repositories {
  return {
    canvases: {
      get: (userId: string, id: string) =>
        Promise.resolve(userId === OWNER && id === CANVAS ? canvas : undefined),
    },
    instances: {
      listByCanvas: () =>
        Promise.resolve(
          placed.map((p, i) => ({
            instance: { id: p.id, pinnedVersionNumber: p.pinned ?? null, x: 0, y: i, w: 2, h: 2 },
            paneName: p.paneName,
            latestVersionNumber: p.latest,
            listingVersion: p.listingVersion ?? null,
          })),
        ),
      manifestsByCanvas: () =>
        Promise.resolve(
          placed
            .filter((p) => p.manifest !== undefined)
            .map((p) => ({ instanceId: p.id, manifest: p.manifest })),
        ),
    },
  } as unknown as Repositories;
}

const dashboard = { name: 'Ops', kind: 'dashboard', columns: 12, cellHeight: 80, sections: [] };

describe('a shared canvas (FR-17.2, SEC-26)', () => {
  it('a canvas that is gone is the same 404', async () => {
    await expect(sharedCanvas(repos(undefined, []), OWNER, CANVAS, false)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    // Another owner's id for the same canvas.
    await expect(sharedCanvas(repos(dashboard, []), CANVAS, CANVAS, false)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('a board shows its sections; a dashboard none, whatever it stores', async () => {
    const board = { ...dashboard, kind: 'board', sections: [SECTION] };
    expect(await sharedCanvas(repos(board, []), OWNER, CANVAS, true)).toMatchObject({
      kind: 'board',
      sections: [SECTION],
      blur: true,
    });
    const stale = { ...dashboard, sections: [SECTION] };
    expect((await sharedCanvas(repos(stale, []), OWNER, CANVAS, false)).sections).toEqual([]);
  });

  it('a placement runs its pinned version, else the latest; a Marketplace copy is listed but not shown', async () => {
    const r = repos(dashboard, [
      { id: 'i1', paneName: 'Pinned', pinned: 2, latest: 5 },
      { id: 'i2', paneName: 'Latest', latest: 5 },
      { id: 'i3', paneName: 'Bought', latest: 1, listingVersion: 3 },
      { id: 'i4', paneName: 'Draft', latest: null },
    ]);
    const canvas = await sharedCanvas(r, OWNER, CANVAS, false);
    expect(canvas.instances.map((i) => [i.paneName, i.versionNumber, i.shown])).toEqual([
      ['Pinned', 2, true],
      ['Latest', 5, true],
      ['Bought', 1, false],
      ['Draft', null, true],
    ]);
  });
});

describe('what a shared canvas’s panes need (FR-20.5, FR-20.6)', () => {
  it('only shown panes with a version count; slots merge their hosts and panes', async () => {
    const r = repos(dashboard, [
      {
        id: 'i1',
        paneName: 'Weather',
        latest: 1,
        manifest: manifest({ TOKEN: ['b.dotpane.com'] }, ['b.dotpane.com', 'a.dotpane.com']),
      },
      {
        id: 'i2',
        paneName: 'Rain',
        latest: 1,
        manifest: manifest({ TOKEN: ['c.dotpane.com'], KEY: ['c.dotpane.com'] }, ['c.dotpane.com']),
      },
      // A Marketplace copy and a pane with no version yet reach nothing for the viewer.
      {
        id: 'i3',
        paneName: 'Bought',
        latest: 1,
        listingVersion: 2,
        manifest: manifest({ SELLER: ['seller.dotpane.com'] }, ['seller.dotpane.com']),
      },
      { id: 'i4', paneName: 'Draft', latest: null },
    ]);
    const canvas = await sharedCanvas(r, OWNER, CANVAS, false);
    const needs = await canvasNeeds(r, OWNER, CANVAS, canvas);
    expect(needs.hosts).toEqual(['a.dotpane.com', 'b.dotpane.com', 'c.dotpane.com']);
    expect(
      Object.fromEntries(
        [...needs.slots].map(([slot, n]) => [slot, { hosts: [...n.hosts], panes: [...n.panes] }]),
      ),
    ).toEqual({
      TOKEN: { hosts: ['b.dotpane.com', 'c.dotpane.com'], panes: ['Weather', 'Rain'] },
      KEY: { hosts: ['c.dotpane.com'], panes: ['Rain'] },
    });
    expect([...needs.manifests.keys()]).toEqual(['i1', 'i2']);
  });

  it('a shown pane whose version is missing is a 404, not a pane that needs nothing', async () => {
    const r = repos(dashboard, [{ id: 'i1', paneName: 'Gone', latest: 3 }]);
    const canvas = await sharedCanvas(r, OWNER, CANVAS, false);
    await expect(canvasNeeds(r, OWNER, CANVAS, canvas)).rejects.toMatchObject({ status: 404 });
  });
});
