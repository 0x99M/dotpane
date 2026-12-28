// SEC-35: what the public canvas shows to anyone, and what it never does. Only the version the
// operator approved leaves the api, only code that cannot call out can be sent, nothing about
// its owner goes with it, and the routes open to everyone are limited per address.
import { DEFAULT_LIMITS, WALL, WallMineSchema } from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { galleryIndex } from '@dotpane/gallery';

import { runWallCli } from '../cli/wall-cli.ts';
import { parseManifest } from '../panes/manifest.ts';
import { WALL_GALLERY, wallGalleryRefusal } from './wall-gallery.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { actor, expectStatus, manifestText } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

const QUIET = manifestText({ secrets: {}, network: [] });
const details = (over: Record<string, unknown> = {}) => ({
  name: 'Quiet pane',
  by: 'Someone',
  tagline: 'A line about it.',
  link: 'https://quiet.example',
  categories: ['saas'],
  ...over,
});
const desk = (...argv: string[]) =>
  runWallCli(argv, t.database.db, { out: () => undefined, err: () => undefined });

/** Every answer a signed-out visitor can get about the wall, as one text. */
async function everythingPublic(ids: readonly string[], from = '127.0.0.1'): Promise<string> {
  const urls = ['/v1/wall', '/v1/wall/panes', '/v1/wall/panes?page=2'];
  for (const id of ids) urls.push(`/v1/wall/panes/${id}`, `/v1/wall/panes/${id}/code`);
  const answers = [];
  for (const url of urls) answers.push((await t.request('GET', url, { remoteAddress: from })).body);
  return answers.join('\n');
}

describe('the public canvas (SEC-35)', () => {
  it('TC-WL-020 only an approved version is ever shown: not a draft, one waiting, or one sent back', async () => {
    const a = await actor(t, 'sec35a');
    const pane = await a.pane({ manifest: QUIET, html: '<p>marker-first</p>' });
    expectStatus(
      await a.call('PUT', '/v1/wall/mine', {
        paneId: pane.id,
        ...details({ name: 'marker-draft-name' }),
      }),
      200,
    );
    const id =
      WallMineSchema.parse(expectStatus(await a.call('GET', '/v1/wall/mine'), 200)).entry?.id ?? '';
    // A draft.
    expect(await everythingPublic([id])).not.toMatch(/marker-/u);
    // Waiting.
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect(await everythingPublic([id])).not.toMatch(/marker-/u);
    expect((await t.request('GET', `/v1/wall/panes/${id}/code`)).statusCode).toBe(404);
    // Sent back.
    expect(await desk('reject', id, 'no')).toBe(0);
    expect(await everythingPublic([id])).not.toMatch(/marker-/u);
    // Approved: exactly what was sent, and nothing sent after it.
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect(await desk('approve', id)).toBe(0);
    expect(await everythingPublic([id])).toContain('marker-first');
    await a.saveVersion(pane.id, QUIET, { html: '<p>marker-second</p>' });
    expectStatus(
      await a.call('PUT', '/v1/wall/mine', {
        paneId: pane.id,
        ...details({ name: 'marker-second-name' }),
      }),
      200,
    );
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    const after = await everythingPublic([id]);
    expect(after).toContain('marker-first');
    expect(after).not.toMatch(/marker-second/u);
    // The pane's later saves, with nothing sent, change nothing either.
    expect(await desk('reject', id, 'no')).toBe(0);
    await a.saveVersion(pane.id, QUIET, { html: '<p>marker-third</p>' });
    expect(await everythingPublic([id])).not.toMatch(/marker-third/u);
  });

  it('TC-WL-021 nothing about the owner goes out, and code only from the code route', async () => {
    const a = await actor(t, 'sec35b');
    const pane = await a.pane({ manifest: QUIET, html: '<p>code-marker</p>' });
    expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId: pane.id, ...details() }), 200);
    const mine = WallMineSchema.parse(
      expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200),
    );
    const id = mine.entry?.id ?? '';
    expect(await desk('approve', id)).toBe(0);
    const { rows } = await t.database.pool.query<{ email: string }>(
      'select email from users where id = $1',
      [a.userId],
    );
    const cards = [
      (await t.request('GET', '/v1/wall')).body,
      (await t.request('GET', '/v1/wall/panes')).body,
      (await t.request('GET', `/v1/wall/panes/${id}`)).body,
    ].join('\n');
    // (The counts kept for the owner, FR-21.10, are not in any of them either.)
    expect(cards).not.toMatch(/"(stats|shown|opened|clicks|views)"/u);
    for (const secret of [a.userId, rows[0]?.email ?? 'no-email', pane.id, 'code-marker'])
      expect(cards.includes(secret), secret).toBe(false);
    const code = expectStatus(await t.request('GET', `/v1/wall/panes/${id}/code`), 200);
    expect(Object.keys(code).sort()).toEqual(['css', 'html', 'js']);
  });

  it('TC-WL-022 a pane that is not the owner’s own code, or that can call out, is never sent', async () => {
    const a = await actor(t, 'sec35c', { plan: 'max' });
    const send = async (paneId: string) => {
      expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId, ...details() }), 200);
      return (await a.call('POST', '/v1/wall/mine/send')).statusCode;
    };
    // A Gallery copy is Dotpane's code.
    const copy = expectStatus<{ paneId: string }>(
      await a.call('POST', '/v1/gallery/clock/use', { name: 'Clock', canvasId: null }),
      201,
    );
    expect(await send(copy.paneId)).toBe(409);
    // A host alone, or a host with a key: either is refused.
    for (const manifest of [manifestText({ secrets: {} }), manifestText()]) {
      const pane = await a.pane({ manifest });
      expect(await send(pane.id)).toBe(409);
    }
    const { rows } = await t.database.pool.query<{ n: string }>(
      'select count(*)::text as n from wall_panes where pending is not null and user_id = $1',
      [a.userId],
    );
    expect(rows[0]?.n).toBe('0');
  });

  it('TC-WL-023 the owner’s routes need a session; another account never sees or changes an entry', async () => {
    for (const [method, url] of [
      ['GET', '/v1/wall/mine'],
      ['PUT', '/v1/wall/mine'],
      ['POST', '/v1/wall/mine/send'],
      ['POST', '/v1/wall/mine/withdraw'],
      ['DELETE', '/v1/wall/mine'],
    ] as const)
      expect((await t.request(method, url, { body: {} })).statusCode, `${method} ${url}`).toBe(401);
    const a = await actor(t, 'sec35d');
    const b = await actor(t, 'sec35e');
    const pane = await a.pane({ manifest: QUIET });
    expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId: pane.id, ...details() }), 200);
    expect(
      WallMineSchema.parse(expectStatus(await b.call('GET', '/v1/wall/mine'), 200)).entry,
    ).toBeNull();
    expect(
      (await b.call('PUT', '/v1/wall/mine', { paneId: pane.id, ...details() })).statusCode,
    ).toBe(404);
    expect((await b.call('DELETE', '/v1/wall/mine')).statusCode).toBe(404);
    expect((await b.call('POST', '/v1/wall/mine/send')).statusCode).toBe(409);
    expect(
      WallMineSchema.parse(expectStatus(await a.call('GET', '/v1/wall/mine'), 200)).entry?.state,
    ).toBe('draft');
  });

  it('TC-WL-024 limits: sends per account a day, reports and reads per address (SEC-19)', async () => {
    const a = await actor(t, 'sec35f');
    const pane = await a.pane({ manifest: QUIET });
    expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId: pane.id, ...details() }), 200);
    for (let i = 0; i < WALL.sendsPerDay; i += 1)
      expect((await a.call('POST', '/v1/wall/mine/send')).statusCode, String(i)).toBe(200);
    expect((await a.call('POST', '/v1/wall/mine/send')).statusCode).toBe(429);
    const id =
      WallMineSchema.parse(expectStatus(await a.call('GET', '/v1/wall/mine'), 200)).entry?.id ?? '';
    expect(await desk('approve', id)).toBe(0);

    const report = (from: string) =>
      t.request('POST', `/v1/wall/panes/${id}/report`, {
        body: { reason: 'spam' },
        remoteAddress: from,
      });
    for (let i = 0; i < WALL.reportsPerHour; i += 1)
      expect((await report('203.0.113.7')).statusCode, String(i)).toBe(204);
    expect((await report('203.0.113.7')).statusCode).toBe(429);
    expect((await report('203.0.113.8')).statusCode).toBe(204);
    // A report of a pane that is not public is refused, not kept.
    expect(
      (
        await t.request('POST', '/v1/wall/panes/0190a3c4-5b6d-7e8f-9a0b-000000000001/report', {
          body: { reason: 'x' },
          remoteAddress: '203.0.113.9',
        })
      ).statusCode,
    ).toBe(404);

    // Opens and clicks are counted for the owner: an address can send only so many a minute.
    const hit = (from: string) =>
      t.request('POST', `/v1/wall/panes/${id}/hit`, {
        body: { kind: 'open' },
        remoteAddress: from,
      });
    let overHits = 0;
    for (let i = 0; i < WALL.hitsPerMinute + 3; i += 1)
      if ((await hit('203.0.113.30')).statusCode === 429) overHits += 1;
    expect(overHits).toBe(3);
    expect((await hit('203.0.113.31')).statusCode).toBe(204);

    const read = (from: string) => t.request('GET', '/v1/wall/panes', { remoteAddress: from });
    let refused = 0;
    for (let i = 0; i < WALL.publicReadsPerMinute + 5; i += 1)
      if ((await read('203.0.113.20')).statusCode === 429) refused += 1;
    expect(refused).toBe(5);
    expect((await read('203.0.113.21')).statusCode).toBe(200);
  });
});

describe('the Gallery panes on a young wall (SEC-35, OQ-161)', () => {
  it('TC-WL-045 every chosen pane calls nowhere and needs no key; the rule refuses any that would', () => {
    const index = new Map(galleryIndex().map((p) => [p.slug, p]));
    for (const slug of WALL_GALLERY) {
      const entry = index.get(slug);
      expect(entry, slug).toBeDefined();
      const parsed = parseManifest(entry?.manifest ?? '', DEFAULT_LIMITS.manifestBytes);
      expect(parsed.ok, slug).toBe(true);
      if (!parsed.ok || entry === undefined) continue;
      expect(parsed.value.network, slug).toEqual([]);
      expect(parsed.value.secrets, slug).toEqual({});
      expect(wallGalleryRefusal(entry, parsed.value), slug).toBeNull();
    }
    const quiet = { network: [], secrets: {} };
    expect(wallGalleryRefusal({ plan: 'pro' }, { ...quiet, network: ['api.example.com'] })).toBe(
      'calls out',
    );
    expect(wallGalleryRefusal({ plan: 'pro' }, { ...quiet, secrets: { KEY: {} } })).toBe(
      'needs a key',
    );
    expect(wallGalleryRefusal({ plan: 'max' }, quiet)).toBe('is for Max only');
    expect(wallGalleryRefusal({ plan: 'pro', example: true }, quiet)).toBe('is a teaching example');
  });

  it('TC-WL-045 the gallery code route serves only the chosen panes, to anyone, limited per address', async () => {
    const chosen = new Set<string>(WALL_GALLERY);
    const others = galleryIndex()
      .map((p) => p.slug)
      .filter((slug) => !chosen.has(slug));
    expect(others.length).toBeGreaterThan(800);
    for (const slug of others.slice(0, 60))
      expect(
        (await t.request('GET', `/v1/wall/gallery/${slug}/code`, { remoteAddress: '203.0.113.50' }))
          .statusCode,
        slug,
      ).toBe(404);
    let refused = 0;
    for (let i = 0; i < WALL.codeReadsPerMinute + 2; i += 1)
      if (
        (await t.request('GET', '/v1/wall/gallery/clock/code', { remoteAddress: '203.0.113.51' }))
          .statusCode === 429
      )
        refused += 1;
    expect(refused).toBe(2);
    let listRefused = 0;
    for (let i = 0; i < WALL.publicReadsPerMinute + 2; i += 1)
      if (
        (await t.request('GET', '/v1/wall/gallery', { remoteAddress: '203.0.113.52' }))
          .statusCode === 429
      )
        listRefused += 1;
    expect(listRefused).toBe(2);
  });
});
