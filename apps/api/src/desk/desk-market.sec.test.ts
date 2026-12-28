// TEST-PLAN §3.31 (DK), FR-24.3, FR-24.5: a Marketplace version at the operator desk, against real
// Postgres and Redis. What the operator reads is what the seller sent (the version, the one
// buyers have now beside it, its pictures), and a decision is the `market` command's decision,
// written to the log with who made it.
import { base32Decode, totpCode, totpStep } from '@dotpane/crypto';
import {
  DeskDecisionSchema,
  DeskLogSchema,
  DeskMarketQueueSchema,
  DeskMarketVersionSchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, email, type TestApi } from '../testing/harness.ts';
import { base64, pngOf } from '../testing/pictures.ts';
import { actor, expectStatus, manifestText, MOCK_HOST } from '../testing/resources.ts';

const OPERATOR = email('desk-market-operator');
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const key = base32Decode(SECRET) ?? Buffer.alloc(0);

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi({ env: { OPERATORS: `${OPERATOR}:${SECRET}` } });
});
afterAll(async () => {
  await t.close();
});

describe('the Marketplace at the operator desk (FR-24.3)', () => {
  it('TC-DK-013 a version is read with the approved one beside it and its pictures; only the newest can be approved; removing and blocking are the command’s, logged with who', async () => {
    // Code no other seller has published: the test database is shared between runs.
    const mark = `desk-${String(Date.now())}`;
    const seller = await actor(t, 'desk-seller', { plan: 'ultra' });
    const handle = `desk-${String(Date.now()).slice(-8)}`;
    expectStatus(
      await seller.call('PUT', '/v1/studio/profile', {
        handle,
        displayName: 'Desk seller',
        bio: '',
        storeUrl: 'https://store.example.com',
      }),
      200,
    );
    const listed = async (name: string, html: string) => {
      const pane = await seller.pane({ html });
      const listing = expectStatus<{ id: string }>(
        await seller.call('POST', '/v1/studio/listings', {
          paneId: pane.id,
          name,
          summary: 'Months of cash left.',
          description: '',
          tags: [],
          access: 'free',
          license: 'personal',
          licenseText: '',
          buyUrl: null,
          gumroadProductId: null,
          lemonSqueezyProductId: null,
        }),
        201,
      );
      expectStatus(
        await seller.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
        201,
      );
      return { id: listing.id, paneId: pane.id };
    };
    const { id, paneId } = await listed('Runway', `<p>${mark} one</p>`);
    const picture = pngOf(400, 300);
    expectStatus(
      await seller.call('PUT', `/v1/studio/listings/${id}/pictures/usual`, {
        data: base64(picture),
      }),
      200,
    );

    const operator = await t.signIn(OPERATOR);
    const call = (method: string, path: string, body?: unknown) =>
      t.request(method, `/v1/desk${path}`, {
        cookie: operator.cookie,
        ...(body === undefined ? {} : { body }),
      });
    expectStatus(
      await call('POST', '/unlock', {
        code: totpCode(key, totpStep(t.clock.now().getTime())),
      }),
      200,
    );
    const queued = async () =>
      DeskMarketQueueSchema.parse(expectStatus(await call('GET', '/market'), 200)).listings.find(
        (l) => l.id === id,
      );
    const version = async (number: number) =>
      DeskMarketVersionSchema.parse(
        expectStatus(await call('GET', `/market/${id}/versions/${String(number)}`), 200),
      );
    const decide = async (path: string, body?: unknown) =>
      DeskDecisionSchema.parse(expectStatus(await call('POST', `/market/${path}`, body), 200));
    const stored = async (listingId: string) => {
      const { rows } = await t.database.pool.query<{
        status: string;
        approved_version: number | null;
      }>('select status, approved_version from listings where id = $1', [listingId]);
      return rows[0];
    };

    // The first version: in the queue under the seller's handle, nothing approved beside it.
    expect(await queued()).toMatchObject({
      name: 'Runway',
      seller: handle,
      latestVersion: 1,
      approvedVersion: null,
      hosts: [MOCK_HOST],
    });
    const one = await version(1);
    expect(one.version.number).toBe(1);
    expect(one.version.html).toBe(`<p>${mark} one</p>`);
    expect(one.approved).toBeNull();
    // The seller's address is never shown whole.
    expect(one.seller).toMatch(/^.•••@e2e\.dotpane\.test$/);
    // The picture buyers will be shown, as the seller uploaded it.
    expect(one.pictures.map((p) => [p.kind, p.mime, p.width, p.height])).toEqual([
      ['usual', 'image/png', 400, 300],
    ]);
    expect(Buffer.from(one.pictures[0]?.data ?? '', 'base64').equals(picture)).toBe(true);
    // A version that was never sent is not there.
    expect((await call('GET', `/market/${id}/versions/2`)).statusCode).toBe(404);
    // Approving needs the version's number.
    expect((await call('POST', `/market/${id}/approve`, {})).statusCode).toBe(400);
    expect(await decide(`${id}/approve`, { version: 1 })).toEqual({ done: true, emailed: false });
    expect(await stored(id)).toEqual({ status: 'published', approved_version: 1 });
    expect(await queued()).toBeUndefined();

    // A second version that reaches a new host: read with the approved one beside it.
    await seller.saveVersion(paneId, manifestText({ network: [MOCK_HOST, 'api.example.com'] }), {
      html: `<p>${mark} two</p>`,
    });
    expectStatus(
      await seller.call('POST', `/v1/studio/listings/${id}/publish`, { notes: 'Two.' }),
      201,
    );
    expect(await queued()).toMatchObject({
      latestVersion: 2,
      approvedVersion: 1,
      hosts: [MOCK_HOST, 'api.example.com'],
    });
    const two = await version(2);
    expect(two.latestVersion).toBe(2);
    expect(two.version.html).toBe(`<p>${mark} two</p>`);
    expect(two.approved?.number).toBe(1);
    expect(two.approved?.html).toBe(`<p>${mark} one</p>`);
    expect((two.version.manifest as { network: string[] }).network).toEqual([
      MOCK_HOST,
      'api.example.com',
    ]);

    // Only the newest version can be approved: the old one, and one never sent, change nothing.
    expect(await decide(`${id}/approve`, { version: 1 })).toEqual({ done: false, emailed: false });
    expect(await decide(`${id}/approve`, { version: 3 })).toEqual({ done: false, emailed: false });
    expect(await stored(id)).toEqual({ status: 'published', approved_version: 1 });
    expect(await decide(`${id}/approve`, { version: 2 })).toEqual({ done: true, emailed: false });
    expect(await stored(id)).toEqual({ status: 'published', approved_version: 2 });

    // Removed, as `market remove` does; a second time there is nothing to remove.
    expect(await decide(`${id}/remove`)).toEqual({ done: true, emailed: false });
    expect((await stored(id))?.status).toBe('removed');
    expect(await decide(`${id}/remove`)).toEqual({ done: false, emailed: false });

    // Blocked, as `market block` does: the seller's other listing goes too, and they can't sell.
    const other = await listed('Burn', `<p>${mark} other</p>`);
    expect(await decide(`${id}/block`)).toEqual({ done: true, emailed: false });
    expect((await stored(other.id))?.status).toBe('removed');
    const blocked = await t.database.pool.query<{ blocked: boolean }>(
      'select selling_blocked_at is not null as blocked from users where id = $1',
      [seller.userId],
    );
    expect(blocked.rows).toEqual([{ blocked: true }]);
    // A listing that is not there: nothing done, and nothing said about why.
    expect(await decide('0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b/block')).toEqual({
      done: false,
      emailed: false,
    });

    // The log: each decision that did something, newest first, made at the desk.
    const log = DeskLogSchema.parse(expectStatus(await call('GET', '/log'), 200));
    expect(log.entries.filter((e) => e.target === id).map((e) => [e.action, e.by])).toEqual([
      ['listing.remove', 'desk'],
      ['listing.approve', 'desk'],
      ['listing.approve', 'desk'],
    ]);
    expect(
      log.entries.filter((e) => e.target === seller.userId).map((e) => [e.action, e.by]),
    ).toEqual([['seller.block', 'desk']]);
    // The audit rows carry the operator, and what was decided.
    const { rows } = await t.database.pool.query<{
      action: string;
      user_id: string;
      meta: Record<string, unknown>;
    }>(
      "select action, user_id, meta from audit_log where target_id = any($1) and action in ('listing.approve', 'listing.remove', 'seller.block') order by id",
      [[id, seller.userId]],
    );
    expect(rows).toEqual([
      { action: 'listing.approve', user_id: operator.userId, meta: { by: 'desk', version: 1 } },
      { action: 'listing.approve', user_id: operator.userId, meta: { by: 'desk', version: 2 } },
      { action: 'listing.remove', user_id: operator.userId, meta: { by: 'desk' } },
      {
        action: 'seller.block',
        user_id: operator.userId,
        meta: { by: 'desk', listingsRemoved: 1 },
      },
    ]);
  });
});
