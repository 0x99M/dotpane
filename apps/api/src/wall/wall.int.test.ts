// The public canvas, end to end through the api and the operator's desk (FR-21): an owner's pane
// from draft to public, the daily draw, the list, and reports. What nobody may see is in
// wall.sec.test.ts.
import { authRepository, setAccountDisabled } from '@dotpane/db';
import {
  WALL,
  WallCardSchema,
  WallCodeSchema,
  WallGallerySchema,
  WallListSchema,
  type WallMine,
  WallMineSchema,
  WallTodaySchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { galleryPane } from '@dotpane/gallery';

import { runWallCli } from '../cli/wall-cli.ts';
import { WALL_GALLERY, wallGalleryOrder } from './wall-gallery.ts';
import type { MailMessage } from '../mail/mailer.ts';
import { createTestApi, type TestApi } from '../testing/harness.ts';
import { type Actor, actor, expectStatus, manifestText } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

const DAY_MS = 86_400_000;
/** A manifest with no hosts and no keys: the only kind a public pane may have. */
const QUIET = manifestText({ secrets: {}, network: [] });

const details = (over: Record<string, unknown> = {}) => ({
  name: 'Pipekin',
  by: 'Pipekin',
  tagline: 'A CRM for teams of one to five.',
  link: 'https://pipekin.example',
  categories: ['saas'],
  ...over,
});

/** Every email the desk sent, the newest last. */
const mailed: MailMessage[] = [];

/** The operator's desk, on the test database: its exit code and what it printed. */
async function desk(...argv: string[]) {
  const out: string[] = [];
  const files: Record<string, string> = {};
  const code = await runWallCli(argv, t.database.db, {
    out: (line) => out.push(line),
    err: (line) => out.push(line),
    write: (_folder, name, text) => {
      files[name] = text;
    },
    mail: (message) => {
      mailed.push(message);
      return Promise.resolve();
    },
    appOrigin: 'https://app.test',
  });
  return { code, out: out.join('\n'), files };
}

/** An actor with a pane sent for review; `approve` makes it public. */
async function sent(
  label: string,
  options: {
    plan?: 'free' | 'pro' | 'max' | 'ultra';
    approve?: boolean;
    over?: Record<string, unknown>;
  } = {},
) {
  const a = await actor(t, label, { plan: options.plan ?? 'pro' });
  const pane = await a.pane({ manifest: QUIET, html: `<p>${label}</p>` });
  expectStatus(
    await a.call('PUT', '/v1/wall/mine', { paneId: pane.id, ...details(options.over) }),
    200,
  );
  const mine = WallMineSchema.parse(expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200));
  const id = mine.entry?.id ?? '';
  if (options.approve !== false) expect((await desk('approve', id)).code).toBe(0);
  return { a, id, paneId: pane.id };
}

const mineOf = async (a: Actor): Promise<WallMine> =>
  WallMineSchema.parse(expectStatus(await a.call('GET', '/v1/wall/mine'), 200));
const today = async () =>
  WallTodaySchema.parse(expectStatus(await t.request('GET', '/v1/wall'), 200));
const list = async (query = '') =>
  WallListSchema.parse(expectStatus(await t.request('GET', `/v1/wall/panes${query}`), 200));

describe('an owner’s public pane (FR-21.1 to FR-21.3)', () => {
  it('TC-WL-010 from nothing to a draft: the size is the plan’s, and nothing is public yet', async () => {
    const a = await actor(t, 'wl10', { plan: 'max' });
    expect(await mineOf(a)).toEqual({
      plan: 'max',
      size: { w: 4, h: 4 },
      // FR-21.14: how many panes are on today's wall (other tests' panes may be on it).
      drawnToday: expect.any(Number) as number,
      entry: null,
    });
    const pane = await a.pane({ manifest: QUIET });
    const saved = WallMineSchema.parse(
      expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId: pane.id, ...details() }), 200),
    );
    expect(saved.entry).toMatchObject({
      paneId: pane.id,
      details: details(),
      state: 'draft',
      isPublic: false,
      onWallToday: false,
      note: null,
      sentAt: null,
      publicSince: null,
    });
    // Saving again changes the one entry; there is never a second.
    expectStatus(
      await a.call('PUT', '/v1/wall/mine', { paneId: pane.id, ...details({ name: 'Pipekin 2' }) }),
      200,
    );
    expect((await mineOf(a)).entry?.details.name).toBe('Pipekin 2');
    expect((await list()).total).toBe(0);
    // Sizes for the other plans.
    for (const [plan, size] of [
      ['free', { w: 2, h: 2 }],
      ['pro', { w: 4, h: 2 }],
      ['ultra', { w: 6, h: 4 }],
    ] as const)
      expect((await mineOf(await actor(t, `wl10-${plan}`, { plan }))).size).toEqual(size);
  });

  it('TC-WL-011 only the owner’s own code that cannot call out can be sent', async () => {
    const a = await actor(t, 'wl11');
    const refusal = async () => {
      const res = await a.call('POST', '/v1/wall/mine/send');
      return [res.statusCode, res.json<{ detail: string }>().detail];
    };
    expect(await refusal()).toEqual([409, 'Save your pane’s details first.']);
    // Another user's pane is not found.
    const other = await (await actor(t, 'wl11-other')).pane({ manifest: QUIET });
    expect(
      (await a.call('PUT', '/v1/wall/mine', { paneId: other.id, ...details() })).statusCode,
    ).toBe(404);
    // A pane with a host or a key in its manifest.
    const calling = await a.pane();
    expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId: calling.id, ...details() }), 200);
    expect(await refusal()).toEqual([
      409,
      'A public pane can’t call out. Remove the hosts and keys from its manifest and save a version.',
    ]);
    // A pane with no saved version.
    const unsaved = await a.pane({ manifest: QUIET, version: false });
    expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId: unsaved.id, ...details() }), 200);
    expect(await refusal()).toEqual([409, 'Save a version of the pane first.']);
    // The pane deleted after it was chosen.
    const gone = await a.pane({ manifest: QUIET });
    expectStatus(await a.call('PUT', '/v1/wall/mine', { paneId: gone.id, ...details() }), 200);
    expectStatus(await a.call('DELETE', `/v1/panes/${gone.id}`), 204);
    expect(await refusal()).toEqual([409, 'The pane this was made from is gone. Choose another.']);
    expect((await mineOf(a)).entry).toMatchObject({ paneId: null, paneName: null, state: 'draft' });
    // What it says about itself is checked like any body.
    const good = await a.pane({ manifest: QUIET });
    for (const over of [
      { link: 'http://pipekin.example' },
      { categories: [] },
      { by: 'Dotpane' },
      { name: '' },
    ])
      expect(
        (await a.call('PUT', '/v1/wall/mine', { paneId: good.id, ...details(over) })).statusCode,
        JSON.stringify(over),
      ).toBe(400);
  });

  it('TC-WL-012 sent, taken back, sent again, approved; a change waits while the approved one stays', async () => {
    const { a, id, paneId } = await sent('wl12', { approve: false });
    expect((await mineOf(a)).entry).toMatchObject({ state: 'pending', isPublic: false });
    expect((await mineOf(a)).entry?.sentAt).not.toBeNull();
    expect((await list()).panes.map((p) => p.id)).not.toContain(id);
    // Taken back: a draft again, and the desk has nothing to approve.
    expect(
      WallMineSchema.parse(expectStatus(await a.call('POST', '/v1/wall/mine/withdraw'), 200)).entry
        ?.state,
    ).toBe('draft');
    expect((await desk('approve', id)).code).toBe(1);
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect((await desk('pending')).out).toContain(id);
    expect((await desk('approve', id)).out).toContain('approved');
    expect((await mineOf(a)).entry).toMatchObject({ state: 'public', isPublic: true, note: null });
    // Approved during the day, it is on the wall at once (OQ-160): on the list's first page, it is
    // in today's first rows.
    expect((await list()).panes.find((p) => p.id === id)).toMatchObject({
      name: 'Pipekin',
      w: 4,
      h: 2,
      onWall: true,
    });

    // A change: new code and a new name are sent; everyone still sees what was approved.
    await a.saveVersion(paneId, QUIET, { html: '<p>second</p>' });
    expectStatus(
      await a.call('PUT', '/v1/wall/mine', { paneId, ...details({ name: 'Pipekin Two' }) }),
      200,
    );
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect((await mineOf(a)).entry).toMatchObject({ state: 'pending', isPublic: true });
    const code = () => t.request('GET', `/v1/wall/panes/${id}/code`);
    expect(expectStatus<{ html: string }>(await code(), 200).html).toBe('<p>wl12</p>');
    expect(
      WallCardSchema.parse(expectStatus(await t.request('GET', `/v1/wall/panes/${id}`), 200)).name,
    ).toBe('Pipekin');
    // Sent back with a note: still the approved one.
    expect((await desk('reject', id, 'Remove', 'the', 'giveaway', 'line.')).code).toBe(0);
    expect((await mineOf(a)).entry).toMatchObject({
      state: 'rejected',
      isPublic: true,
      note: 'Remove the giveaway line.',
    });
    expect(expectStatus<{ html: string }>(await code(), 200).html).toBe('<p>wl12</p>');
    // Sent again and approved: the new one.
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect((await mineOf(a)).entry?.note).toBeNull();
    expect((await desk('approve', id)).code).toBe(0);
    expect(expectStatus<{ html: string }>(await code(), 200).html).toBe('<p>second</p>');
    expect((await list()).panes.find((p) => p.id === id)?.name).toBe('Pipekin Two');
  });

  it('TC-WL-013 the owner removes their pane, and it is gone for everyone', async () => {
    const { a, id } = await sent('wl13');
    expect((await t.request('GET', `/v1/wall/panes/${id}`)).statusCode).toBe(200);
    expectStatus(await a.call('DELETE', '/v1/wall/mine'), 204);
    expect((await mineOf(a)).entry).toBeNull();
    expect((await t.request('GET', `/v1/wall/panes/${id}`)).statusCode).toBe(404);
    expect((await a.call('DELETE', '/v1/wall/mine')).statusCode).toBe(404);
  });
});

describe('the wall and the list (FR-21.5, FR-21.6)', () => {
  it('TC-WL-014 every public pane is on the wall in the day’s order; the first rows are its first page, at the plans’ sizes', async () => {
    const day = new Date('2027-01-10T08:00:00.000Z');
    t.clock.set(day);
    const plans = ['ultra', 'max', 'pro', 'pro', 'free', 'free', 'free', 'free'] as const;
    const made: { a: Actor; id: string; paneId: string }[] = [];
    for (const [i, plan] of plans.entries()) made.push(await sent(`wl14-${String(i)}`, { plan }));
    const waiting = await sent('wl14-waiting', { approve: false });
    t.clock.advance(DAY_MS);

    const wall = await today();
    expect(wall.day).toBe('2027-01-11');
    expect(wall.nextDrawAt).toBe('2027-01-12T00:00:00.000Z');
    // The first rows are the first page of the order, every one marked so; nothing waiting.
    const first = await list();
    const ids = wall.panes.map((p) => p.id);
    expect(ids).toEqual(first.panes.map((p) => p.id));
    expect(ids).not.toContain(waiting.id);
    expect(wall.panes.every((p) => p.onWall)).toBe(true);
    expect(wall.panes.length).toBe(Math.min(WALL.pageSize, wall.total));
    // The placements are those of them that fit 12 × 6, in the order, none over another.
    const placed = wall.placements.map((p) => p.id);
    expect(placed.length).toBeGreaterThan(0);
    expect(placed).toEqual(ids.filter((id) => placed.includes(id)));
    const cells = new Set<string>();
    for (const p of wall.placements) {
      expect(p.x >= 0 && p.y >= 0 && p.x + p.w <= WALL.cols && p.y + p.h <= WALL.rows).toBe(true);
      for (let y = p.y; y < p.y + p.h; y += 1)
        for (let x = p.x; x < p.x + p.w; x += 1) {
          expect(cells.has(`${String(x)},${String(y)}`)).toBe(false);
          cells.add(`${String(x)},${String(y)}`);
        }
    }
    expect(wall.rows).toBe(Math.max(...wall.placements.map((p) => p.y + p.h)));
    // Every pane of this test is public at its plan's size, on the first page or a later one.
    const sizes = { ultra: [6, 4], max: [4, 4], pro: [4, 2], free: [2, 2] };
    for (const [i, m] of made.entries()) {
      const card = expectStatus<{ w: number; h: number; onWall: boolean }>(
        await t.request('GET', `/v1/wall/panes/${m.id}`),
        200,
      );
      expect([card.w, card.h]).toEqual(sizes[plans[i] ?? 'free']);
      expect(card.onWall).toBe(ids.includes(m.id));
    }
    // Asked again the same day: the same answer, however often.
    expect(await today()).toEqual(wall);
    const owner = made[0];
    if (owner === undefined) throw new Error('no pane was made');
    expect((await mineOf(owner.a)).entry?.onWallToday).toBe(ids.includes(owner.id));
    // FR-21.14: every public pane is on the wall, counted as the public route counts them.
    expect((await mineOf(owner.a)).drawnToday).toBe(wall.total);
    const onlooker = await actor(t, 'wl14-onlooker');
    expect(await mineOf(onlooker)).toMatchObject({ drawnToday: wall.total, entry: null });
    // A pane approved during the day takes its place in the order at once (OQ-160).
    expect((await desk('approve', waiting.id)).code).toBe(0);
    const after = await today();
    expect(after.total).toBe(wall.total + 1);
    const pages: string[] = [];
    for (let page = 1; page <= Math.ceil(after.total / WALL.pageSize); page += 1)
      pages.push(...(await list(`?page=${String(page)}`)).panes.map((p) => p.id));
    expect(pages).toContain(waiting.id);
    expect(after.panes.map((p) => p.id)).toEqual(pages.slice(0, WALL.pageSize));
    // The next day is another order.
    t.clock.advance(DAY_MS);
    const next = await today();
    expect(next.day).toBe('2027-01-12');
    expect(next.total).toBe(after.total);
  });

  it('TC-WL-015 the list: every public pane, by category and by word, a page at a time, in the day’s order', async () => {
    const before = (await list()).total;
    const game = await sent('wl15-game', {
      plan: 'free',
      over: {
        name: 'Gem Runner',
        by: 'Tam K.',
        tagline: 'Play in the browser',
        categories: ['games'],
      },
    });
    const both = await sent('wl15-both', {
      over: { name: 'Pico 100%_Charts', by: 'Dev', categories: ['developer-tools', 'open-source'] },
    });
    const all = await list();
    expect(all.total).toBe(before + 2);
    expect(all.page).toBe(1);
    expect(all.pages).toBe(Math.ceil(all.total / WALL.pageSize));
    expect((await list('?category=games')).panes.map((p) => p.id)).toContain(game.id);
    expect((await list('?category=games')).panes.map((p) => p.id)).not.toContain(both.id);
    expect((await list('?category=open-source')).panes.map((p) => p.id)).toContain(both.id);
    // A word is looked for in the name, who it is by and the line about it; % and _ are plain letters.
    expect((await list('?q=gem')).panes.map((p) => p.id)).toEqual([game.id]);
    expect((await list('?q=tam')).panes.map((p) => p.id)).toEqual([game.id]);
    expect((await list('?q=browser')).panes.map((p) => p.id)).toEqual([game.id]);
    expect((await list(`?q=${encodeURIComponent('100%_')}`)).panes.map((p) => p.id)).toEqual([
      both.id,
    ]);
    expect((await list(`?q=${encodeURIComponent('%')}`)).total).toBe(1);
    // The order is the same for everyone on one day.
    expect((await list()).panes.map((p) => p.id)).toEqual(all.panes.map((p) => p.id));
    // The wall's counts are of public panes.
    const wall = await today();
    expect(wall.total).toBe(all.total);
    expect(wall.counts.games).toBeGreaterThanOrEqual(1);
    for (const bad of ['?category=crypto', '?page=0', '?q=', '?sort=new'])
      expect((await t.request('GET', `/v1/wall/panes${bad}`)).statusCode, bad).toBe(400);
  });

  it('TC-WL-016 anyone can report a public pane, and the desk reads the reports', async () => {
    const { id } = await sent('wl16');
    expect(
      (
        await t.request('POST', `/v1/wall/panes/${id}/report`, {
          body: { reason: 'It asks for card numbers.' },
        })
      ).statusCode,
    ).toBe(204);
    const reports = await desk('reports');
    expect(reports.out).toContain(id);
    expect(reports.out).toContain('It asks for card numbers.');
    for (const body of [{}, { reason: '' }, { reason: 'x'.repeat(1001) }])
      expect((await t.request('POST', `/v1/wall/panes/${id}/report`, { body })).statusCode).toBe(
        400,
      );
  });
});

describe('an owner who is away (FR-21.15)', () => {
  it('TC-WL-025 not seen for 90 days: the pane waits, shown to nobody, and is shown again the moment its owner signs in', async () => {
    const repo = authRepository(t.database.db);
    const seen = async (userId: string) => (await repo.users.byId(userId))?.lastSeenAt.getTime();
    const start = new Date('2027-06-01T08:00:00.000Z');
    t.clock.set(start);
    const away = await sent('wl25-away', { over: { name: 'Awaykin' } });
    const here = await sent('wl25-here', { over: { name: 'Herekin' } });
    const shown = async (id: string) =>
      (await t.request('GET', `/v1/wall/panes/${id}`)).statusCode === 200;
    const found = async (word: string) => (await list(`?q=${word}`)).panes.map((p) => p.id);
    // Signing in is being seen.
    expect(await seen(away.a.userId)).toBe(start.getTime());
    expect(await shown(away.id)).toBe(true);
    const before = (await today()).total;

    // Using the app is being seen too, noted with the session (once a day at most). A session
    // lasts 30 days from its last use, so someone who keeps coming back stays signed in.
    for (const day of [20, 45, 70]) {
      t.clock.set(new Date(start.getTime() + day * DAY_MS));
      expectStatus(await here.a.call('GET', '/v1/wall/mine'), 200);
      expect(await seen(here.a.userId), `day ${String(day)}`).toBe(start.getTime() + day * DAY_MS);
    }
    expect(await seen(away.a.userId)).toBe(start.getTime());

    // Ninety days on, to the end of that day: still shown. The count is from the day's first
    // moment, so a day's wall never loses a pane in the middle of the day.
    t.clock.set(new Date(start.getTime() + 90 * DAY_MS));
    expect(await shown(away.id)).toBe(true);
    t.clock.set(new Date('2027-08-30T23:59:00.000Z'));
    expect(await shown(away.id)).toBe(true);
    expect(await found('Awaykin')).toEqual([away.id]);

    // The day after: it waits. Nobody finds it, runs it, counts it or reports it; the owner who
    // was seen keeps their place.
    t.clock.set(new Date('2027-08-31T00:01:00.000Z'));
    expect(await shown(away.id)).toBe(false);
    expect(await found('Awaykin')).toEqual([]);
    expect((await t.request('GET', `/v1/wall/panes/${away.id}/code`)).statusCode).toBe(404);
    expect(
      (await t.request('POST', `/v1/wall/panes/${away.id}/hit`, { body: { kind: 'open' } }))
        .statusCode,
    ).toBe(404);
    expect(
      (await t.request('POST', `/v1/wall/panes/${away.id}/report`, { body: { reason: 'x' } }))
        .statusCode,
    ).toBe(404);
    const wall = await today();
    expect(wall.placements.map((p) => p.id)).not.toContain(away.id);
    expect(wall.total).toBeLessThan(before);
    expect(await shown(here.id)).toBe(true);
    expect(await found('Herekin')).toEqual([here.id]);

    // It is still approved: its owner signs in, and it is shown again at once, with no review.
    const owner = await repo.users.byId(away.a.userId);
    await t.signIn(owner?.email ?? '');
    expect(await seen(away.a.userId)).toBe(t.clock.now().getTime());
    expect(await shown(away.id)).toBe(true);
    expect(await found('Awaykin')).toEqual([away.id]);
    expect((await desk('pending')).out).not.toContain(away.id);
  });
});

describe('counts for the owner (FR-21.10)', () => {
  it('TC-WL-018 shown, opened and clicks: today and the last seven days, and nothing about who', async () => {
    t.clock.set(new Date('2027-03-10T09:00:00.000Z'));
    const { a, id } = await sent('wl18');
    const zero = { shown: 0, opened: 0, clicks: 0 };
    expect((await mineOf(a)).entry?.stats).toEqual({ today: zero, week: zero });
    const hit = (kind: string, pane = id) =>
      t.request('POST', `/v1/wall/panes/${pane}/hit`, { body: { kind } });
    // Each load of the code is one "shown"; an opening and a followed link are counted when sent.
    for (let i = 0; i < 3; i += 1)
      expectStatus(await t.request('GET', `/v1/wall/panes/${id}/code`), 200);
    expect((await hit('open')).statusCode).toBe(204);
    expect((await hit('open')).statusCode).toBe(204);
    expect((await hit('click')).statusCode).toBe(204);
    const first = { shown: 3, opened: 2, clicks: 1 };
    expect((await mineOf(a)).entry?.stats).toEqual({ today: first, week: first });
    // Three days on: today starts again, the week keeps both days.
    t.clock.advance(3 * DAY_MS);
    expectStatus(await t.request('GET', `/v1/wall/panes/${id}/code`), 200);
    expect((await mineOf(a)).entry?.stats).toEqual({
      today: { shown: 1, opened: 0, clicks: 0 },
      week: { shown: 4, opened: 2, clicks: 1 },
    });
    // On the eighth day the first day has left the week.
    t.clock.advance(4 * DAY_MS);
    expect((await mineOf(a)).entry?.stats).toEqual({
      today: zero,
      week: { shown: 1, opened: 0, clicks: 0 },
    });
    // What is kept is a count a day: no address, no visitor, no time.
    const { rows } = await t.database.pool.query(
      'select * from wall_stats where wall_pane_id = $1 order by day',
      [id],
    );
    expect(rows.map((r) => Object.keys(r as object).sort())).toEqual([
      ['clicks', 'day', 'opens', 'views', 'wall_pane_id'],
      ['clicks', 'day', 'opens', 'views', 'wall_pane_id'],
    ]);
    // A pane that is not public is not counted, and an unknown kind is refused.
    const waiting = await sent('wl18-waiting', { approve: false });
    expect((await hit('open', waiting.id)).statusCode).toBe(404);
    expect((await hit('share')).statusCode).toBe(400);
    expect((await t.request('POST', `/v1/wall/panes/${id}/hit`, { body: {} })).statusCode).toBe(
      400,
    );
    const none = await t.database.pool.query('select 1 from wall_stats where wall_pane_id = $1', [
      waiting.id,
    ]);
    expect(none.rows).toEqual([]);
  });
});

describe('the owner is told (FR-21.11)', () => {
  it('TC-WL-019 an email for each decision, to the owner only, and a decision stands when none can be sent', async () => {
    const { a, id } = await sent('wl19', {
      approve: false,
      over: { name: 'Pipekin\r\nBcc: x@example.com' },
    });
    const { rows } = await t.database.pool.query<{ email: string }>(
      'select email from users where id = $1',
      [a.userId],
    );
    const owner = rows[0]?.email ?? '';
    mailed.length = 0;
    expect((await desk('approve', id)).out).toContain('the owner was emailed');
    expect((await desk('reject', id, 'x')).code).toBe(1);
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect((await desk('reject', id, 'Remove', 'the', '<b>giveaway</b>', 'line.')).code).toBe(0);
    expect((await desk('remove', id, 'It', 'links', 'to', 'a', 'scam.')).code).toBe(0);
    expect(mailed.map((m) => [m.to, m.subject])).toEqual([
      [owner, 'Your pane is on the public canvas'],
      [owner, 'Your public pane was sent back'],
      [owner, 'Your public pane was taken down'],
    ]);
    // The subject is Dotpane's words; the pane's name is in the body with no line break in it.
    for (const m of mailed) {
      expect(m.subject).not.toMatch(/Pipekin|Bcc/u);
      expect(m.text).toContain('“Pipekin Bcc: x@example.com”');
      expect(m.text).toContain('https://app.test/wall/mine');
    }
    expect(mailed[1]?.text).toContain('Our note: Remove the <b>giveaway</b> line.');
    // In the HTML part the note is text: its angle brackets are escaped.
    expect(mailed[1]?.html).toContain('Remove the &#60;b&#62;giveaway&#60;/b&#62; line.');
    expect(mailed[1]?.html).not.toContain('<b>giveaway</b>');
    expect(mailed[2]?.text).toContain('Our note: It links to a scam.');

    // No mailer, or one that fails: the decision is made all the same, and the desk says so.
    const quiet: string[] = [];
    const io = { out: (line: string) => quiet.push(line), err: (line: string) => quiet.push(line) };
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect(await runWallCli(['approve', id], t.database.db, io)).toBe(0);
    expect(quiet.join('\n')).toContain('the owner was not emailed');
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect(
      await runWallCli(['approve', id], t.database.db, {
        ...io,
        mail: () => Promise.reject(new Error('resend responded 500')),
      }),
    ).toBe(0);
    expect(quiet.join('\n')).toContain('the owner could not be emailed');
    expect((await mineOf(a)).entry?.state).toBe('public');
  });
});

describe('the operator’s desk (FR-21.7)', () => {
  it('TC-WL-017 show, with a page to look at the pane; take down; a switched-off account', async () => {
    const { a, id } = await sent('wl17', { approve: false });
    const shown = await desk('show', id, 'out');
    expect(shown.code).toBe(0);
    expect(JSON.parse(shown.out.slice(0, shown.out.lastIndexOf('}') + 1))).toMatchObject({
      id,
      waiting: true,
      public: false,
      name: 'Pipekin',
      html: '<p>wl17</p>',
    });
    const page = shown.files[`${id}.html`] ?? '';
    expect(page).toContain('sandbox="allow-scripts"');
    expect(page).toContain("default-src 'none'");
    expect(page).toContain('&lt;p&gt;wl17&lt;/p&gt;');
    expect((await desk('approve', id)).code).toBe(0);

    // Taken down: gone for everyone, and its owner reads why.
    expect((await desk('remove', id, 'It', 'links', 'to', 'a', 'scam.')).code).toBe(0);
    expect((await t.request('GET', `/v1/wall/panes/${id}`)).statusCode).toBe(404);
    expect((await t.request('GET', `/v1/wall/panes/${id}/code`)).statusCode).toBe(404);
    expect((await list()).panes.map((p) => p.id)).not.toContain(id);
    expect((await mineOf(a)).entry).toMatchObject({
      state: 'removed',
      isPublic: false,
      note: 'It links to a scam.',
    });
    // A new version, approved, brings it back.
    expectStatus(await a.call('POST', '/v1/wall/mine/send'), 200);
    expect((await mineOf(a)).entry?.state).toBe('pending');
    expect((await t.request('GET', `/v1/wall/panes/${id}`)).statusCode).toBe(404);
    expect((await desk('approve', id)).code).toBe(0);
    expect((await t.request('GET', `/v1/wall/panes/${id}`)).statusCode).toBe(200);

    // LR-01: a switched-off account's pane is shown to nobody.
    const off = await sent('wl17-off');
    const { rows } = await t.database.pool.query<{ email: string }>(
      'select email from users where id = $1',
      [off.a.userId],
    );
    await setAccountDisabled(t.database.db, rows[0]?.email ?? '', true);
    expect((await t.request('GET', `/v1/wall/panes/${off.id}`)).statusCode).toBe(404);
    expect((await list()).panes.map((p) => p.id)).not.toContain(off.id);

    // Redraw: the day's sizes are forgotten and read from the plans again on the next visit.
    const fresh = await sent('wl17-fresh');
    t.clock.set(new Date());
    await today();
    expect((await desk('redraw')).out).toContain('forgotten');
    expect((await desk('redraw')).out).toContain('no sizes were read yet');
    expect((await today()).total).toBeGreaterThan(0);
    expect((await t.request('GET', `/v1/wall/panes/${fresh.id}`)).statusCode).toBe(200);

    // What the desk refuses.
    expect((await desk('approve', 'not-an-id')).code).toBe(2);
    expect((await desk('reject', id)).code).toBe(2);
    expect((await desk('remove', id, 'x'.repeat(501))).code).toBe(2);
    expect((await desk('show', '0190a3c4-5b6d-7e8f-9a0b-000000000001')).code).toBe(1);
    expect((await desk('nonsense')).code).toBe(2);
    // Every decision is in the audit log.
    const audit = await t.database.pool.query<{ action: string }>(
      `select action from audit_log where target_id = $1 order by created_at`,
      [id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'wall.approve',
      'wall.remove',
      'wall.approve',
    ]);
  });
});

describe('TC-WL-044 the Gallery panes that fill a young wall (FR-21.5, OQ-161)', () => {
  it('TC-WL-044 anyone reads the day’s list: every chosen pane once, in the day’s order, with its size and settings, never its code', async () => {
    t.clock.set(new Date('2026-12-06T10:00:00.000Z'));
    const list = WallGallerySchema.parse(
      expectStatus(await t.request('GET', '/v1/wall/gallery'), 200),
    );
    expect(list.day).toBe('2026-12-06');
    expect(list.panes.map((p) => p.slug)).toEqual(wallGalleryOrder(WALL_GALLERY, '2026-12-06'));
    const clock = list.panes.find((p) => p.slug === 'clock');
    const manifest = JSON.parse(galleryPane('clock')?.files.manifest ?? '{}') as {
      name: string;
      size: { default: [number, number] };
      props: Record<string, { default?: unknown }>;
    };
    expect(clock).toMatchObject({
      name: manifest.name,
      w: manifest.size.default[0],
      h: manifest.size.default[1],
    });
    const defaults = Object.fromEntries(
      Object.entries(manifest.props).flatMap(([name, def]) =>
        def.default === undefined ? [] : [[name, def.default]],
      ),
    );
    expect(clock?.props).toEqual(defaults);
    // The next day, another order of the same panes.
    t.clock.advance(DAY_MS);
    const next = WallGallerySchema.parse(
      expectStatus(await t.request('GET', '/v1/wall/gallery'), 200),
    );
    expect(next.day).toBe('2026-12-07');
    expect([...next.panes.map((p) => p.slug)].sort()).toEqual([...WALL_GALLERY].sort());
    expect(next.panes.map((p) => p.slug)).not.toEqual(list.panes.map((p) => p.slug));
  });

  it('TC-WL-044 a chosen pane’s code is the Gallery’s; any other slug is 404', async () => {
    const files = WallCodeSchema.parse(
      expectStatus(await t.request('GET', '/v1/wall/gallery/clock/code'), 200),
    );
    const clock = galleryPane('clock');
    expect(files).toEqual({ html: clock?.files.html, css: clock?.files.css, js: clock?.files.js });
    for (const slug of ['weather', 'nope', '..', 'clock.'])
      expect(
        (await t.request('GET', `/v1/wall/gallery/${encodeURIComponent(slug)}/code`)).statusCode,
        slug,
      ).toBe(404);
  });
});
