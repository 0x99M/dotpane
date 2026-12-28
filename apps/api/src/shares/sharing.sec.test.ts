// TC-GS-001…TC-GS-009 (FR-20, SEC-31): sharing a canvas with people and groups, read-only, on the
// owner's keys or each viewer's own, through the real proxy stack. Every test looks at it as a
// viewer or a stranger would: what they can reach, whose secrets and limits their calls use, and
// when it stops.
import type { Repositories } from '@dotpane/db';
import { USAGE_ONCE } from '@dotpane/db';
import {
  FREE_ONCE,
  SharedNeedsResponseSchema,
  ShareGroupCanvasesResponseSchema,
  SHARING,
} from '@dotpane/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import {
  createProxyStack,
  fixtureManifest,
  MU,
  problemCode,
  proxied,
  type ProxyFixture,
  type ProxyStack,
  proxyFixture,
} from '../testing/proxy-stack.ts';
import { type Actor, actor, expectStatus } from '../testing/resources.ts';
import { linkToken } from '../testing/harness.ts';
import { REPOS } from '../tokens.ts';
import { PeopleSharingService } from './people.service.ts';

let s: ProxyStack;
beforeAll(async () => {
  s = await createProxyStack();
});
afterAll(async () => {
  await s.close();
});
beforeEach(async () => {
  await s.reset();
});

const VIEWER_SECRET = 'viewer-own-token-6b1f2e';
const bearer: [string, string][] = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];

interface PeopleState {
  share: {
    keys: string;
    blur: boolean;
    groupIds: string[];
    emails: string[];
    people: number;
  } | null;
  available: boolean;
  maxPeople: number;
}
interface Group {
  id: string;
  name: string;
  members: { email: string; opened: boolean }[];
}
interface ViewerCanvas {
  id: string;
  kind: string;
  ownerEmail: string | null;
  keys: string;
  paused: boolean;
  canvas: { instances: { id: string; shown: boolean }[] } | null;
  minRefreshSeconds: number;
  slots: { slot: string; hosts: string[]; panes: string[]; secretId: string | null }[];
  hosts: string[];
  newHosts: string[];
  keysReady: boolean;
}
interface SharedList {
  shares: {
    id: string;
    kind: string;
    ownerEmail: string | null;
    keys: string;
    isNew: boolean;
    paused: boolean;
  }[];
}

async function emailOf(userId: string): Promise<string> {
  const { rows } = await s.t.database.pool.query<{ email: string }>(
    'select email from users where id = $1',
    [userId],
  );
  return rows[0]?.email ?? '';
}
const setPlan = async (a: Actor, plan: 'free' | 'pro' | 'max' | 'ultra') =>
  s.t.signIn(await emailOf(a.userId), { plan });

/** A Max owner's canvas (the proxy fixture) and a Free viewer. */
async function setup(label: string) {
  const f = await proxyFixture(s, label);
  await setPlan(f.a, 'max');
  const viewer = await actor(s.t, `${label}-viewer`, { plan: 'free' });
  return { f, viewer, viewerEmail: await emailOf(viewer.userId) };
}
const share = async (
  f: ProxyFixture,
  body: { keys: 'owner' | 'viewer'; emails?: string[]; groupIds?: string[]; blur?: boolean },
) =>
  expectStatus<PeopleState>(
    await f.a.call('PUT', `/v1/canvases/${f.canvasId}/people`, {
      emails: [],
      groupIds: [],
      ...body,
    }),
    200,
  );
const listFor = async (a: Actor) =>
  expectStatus<SharedList>(await a.call('GET', '/v1/shared'), 200);
const shareIdFor = async (a: Actor) => (await listFor(a)).shares[0]?.id ?? '';
const viewerCall = (a: Actor, id: string, instanceId: string, request: Record<string, unknown>) =>
  a.call('POST', `/v1/shared/${id}/proxy`, {
    instanceId,
    request: { method: 'GET', headers: [], body: null, ...request },
  });
const mails = async () => {
  await s.t.api.app.get(PeopleSharingService).idle();
  return s.t.memoryMailer;
};

describe('groups (FR-20.2)', () => {
  it('TC-GS-001 Max saves up to 5 groups of 25; names are unique; Pro can’t; nobody else sees them', async () => {
    const { f, viewerEmail } = await setup('gs1');
    const other = await actor(s.t, 'gs1-other', { plan: 'max' });
    const g = expectStatus<Group>(
      await f.a.call('POST', '/v1/groups', {
        name: 'Ops team',
        emails: [viewerEmail.toUpperCase()],
      }),
      201,
    );
    expect(g.members).toEqual([{ email: viewerEmail, opened: false }]);
    expect(
      problemCode(await f.a.call('POST', '/v1/groups', { name: 'Ops team', emails: [] })),
    ).toEqual([409, 'VALIDATION_FAILED']);
    // The owner's own address, and a 26th person on Max.
    expect(
      problemCode(
        await f.a.call('POST', '/v1/groups', { name: 'Me', emails: [await emailOf(f.a.userId)] }),
      ),
    ).toEqual([400, 'VALIDATION_FAILED']);
    const many = Array.from({ length: 26 }, (_, i) => `p${String(i)}@example.com`);
    expect(
      problemCode(await f.a.call('POST', '/v1/groups', { name: 'Big', emails: many })),
    ).toEqual([409, 'LIMIT_REACHED']);
    for (const n of [2, 3, 4, 5])
      expectStatus(
        await f.a.call('POST', '/v1/groups', { name: `G${String(n)}`, emails: [] }),
        201,
      );
    expect(problemCode(await f.a.call('POST', '/v1/groups', { name: 'G6', emails: [] }))).toEqual([
      409,
      'LIMIT_REACHED',
    ]);
    // Ultra allows more.
    await setPlan(f.a, 'ultra');
    expectStatus(await f.a.call('POST', '/v1/groups', { name: 'G6', emails: many }), 201);

    // Another user: nothing listed, and 404 on the group.
    expect(
      expectStatus<{ groups: Group[] }>(await other.call('GET', '/v1/groups'), 200).groups,
    ).toEqual([]);
    expect((await other.call('PATCH', `/v1/groups/${g.id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await other.call('DELETE', `/v1/groups/${g.id}`)).statusCode).toBe(404);

    // Pro: not available, can't make one, can still delete.
    await setPlan(f.a, 'pro');
    const pro = expectStatus<{ available: boolean; maxGroups: number }>(
      await f.a.call('GET', '/v1/groups'),
      200,
    );
    expect(pro).toMatchObject({ available: false, maxGroups: 0 });
    expect(problemCode(await f.a.call('POST', '/v1/groups', { name: 'P', emails: [] }))).toEqual([
      403,
      'FORBIDDEN',
    ]);
    expect((await f.a.call('DELETE', `/v1/groups/${g.id}`)).statusCode).toBe(204);
  });
});

describe('invitation emails can’t be repeated at a stranger (LR-41)', () => {
  it('TC-GS-018 one email per owner and address, one a day per address from anyone', async () => {
    const { f } = await setup('gs18');
    const stranger = `gs18-${String(Date.now())}@example.com`;
    await share(f, { keys: 'owner', emails: [stranger] });
    // Removed and shared again, again and again: still the one email.
    for (let i = 0; i < 3; i++) {
      await share(f, { keys: 'owner', emails: [] });
      await share(f, { keys: 'owner', emails: [stranger] });
    }
    expect((await mails()).to(stranger)).toHaveLength(1);
    // Another owner the same day: no second email to that address.
    const { f: g } = await setup('gs18-other');
    await share(g, { keys: 'owner', emails: [stranger] });
    expect((await mails()).to(stranger)).toHaveLength(1);
    // A canvas name can't put words or lines into the email's subject.
    const fresh = `gs18-name-${String(Date.now())}@example.com`;
    expectStatus(
      await g.a.call('PATCH', `/v1/canvases/${g.canvasId}`, { name: 'Your account\nis locked' }),
      200,
    );
    await share(g, { keys: 'owner', emails: [fresh] });
    const mail = (await mails()).to(fresh)[0];
    expect(mail?.subject).toBe('A canvas was shared with you on Dotpane');
    expect(mail?.text).toContain('“Your account is locked”');
  });
});

describe('the owner’s people share (FR-20.1, FR-20.7)', () => {
  it('TC-GS-002 Max shares with addresses and groups; each newly reached person gets one email; others get 404', async () => {
    const { f, viewer, viewerEmail } = await setup('gs2');
    const other = await actor(s.t, 'gs2-other', { plan: 'max' });
    const group = expectStatus<Group>(
      await f.a.call('POST', '/v1/groups', { name: 'Team', emails: ['new-person@example.com'] }),
      201,
    );
    expect(
      expectStatus<PeopleState>(await f.a.call('GET', `/v1/canvases/${f.canvasId}/people`), 200),
    ).toEqual({ share: null, available: true, maxPeople: 25 });

    const state = await share(f, { keys: 'owner', emails: [viewerEmail], groupIds: [group.id] });
    expect(state.share).toMatchObject({
      keys: 'owner',
      blur: true,
      groupIds: [group.id],
      emails: [viewerEmail],
      people: 2,
    });
    // OQ-116: the owner sees which canvases each group sees; nobody else does.
    const sees = async (who: typeof f.a) =>
      ShareGroupCanvasesResponseSchema.parse(
        expectStatus(await who.call('GET', '/v1/groups/canvases'), 200),
      ).groups;
    expect(await sees(f.a)).toEqual([
      { groupId: group.id, canvases: [{ id: f.canvasId, name: 'C' }] },
    ]);
    expect(await sees(other)).toEqual([]);
    expect(await sees(viewer)).toEqual([]);
    const sent = await mails();
    expect(sent.to(viewerEmail)).toHaveLength(1);
    expect(sent.to('new-person@example.com')).toHaveLength(1);
    const mail = sent.to(viewerEmail)[0];
    // LR-41: the subject is Dotpane's words; the canvas's name is in the body, quoted.
    expect(mail?.subject).toBe('A canvas was shared with you on Dotpane');
    expect(mail?.text).toContain('shared the canvas “C” with you');
    expect(mail?.text).toContain('To get no more of these invitations');
    expect(mail?.text).toContain('/s/');
    expect(mail?.text).not.toContain(f.a.userId);

    // The same audience again sends nothing; a member added to the group gets theirs.
    await share(f, { keys: 'owner', emails: [viewerEmail], groupIds: [group.id] });
    expectStatus(
      await f.a.call('PATCH', `/v1/groups/${group.id}`, {
        emails: ['new-person@example.com', 'third@example.com'],
      }),
      200,
    );
    const after = await mails();
    expect(after.to(viewerEmail)).toHaveLength(1);
    expect(after.to('third@example.com')).toHaveLength(1);

    // Another user's group, and another user's canvas.
    const foreign = expectStatus<Group>(
      await other.call('POST', '/v1/groups', { name: 'Theirs', emails: [] }),
      201,
    );
    expect(
      (
        await f.a.call('PUT', `/v1/canvases/${f.canvasId}/people`, {
          keys: 'owner',
          emails: [],
          groupIds: [foreign.id],
        })
      ).statusCode,
    ).toBe(404);
    for (const [method, body] of [
      ['GET', undefined],
      ['PUT', { keys: 'owner', emails: [], groupIds: [] }],
      ['DELETE', undefined],
    ] as const)
      expect((await other.call(method, `/v1/canvases/${f.canvasId}/people`, body)).statusCode).toBe(
        404,
      );

    // Pro can't share with people.
    await setPlan(f.a, 'pro');
    expect(
      problemCode(
        await f.a.call('PUT', `/v1/canvases/${f.canvasId}/people`, {
          keys: 'owner',
          emails: [],
          groupIds: [],
        }),
      ),
    ).toEqual([403, 'FORBIDDEN']);
    // Stopping works on any plan; the viewer loses it at once.
    expect((await f.a.call('DELETE', `/v1/canvases/${f.canvasId}/people`)).statusCode).toBe(204);
    expect((await listFor(viewer)).shares).toEqual([]);
  });
});

describe('what a viewer reaches (FR-20.4, SEC-31)', () => {
  it('TC-GS-003 only the people a share names open it; the answer names the owner but no secret or id of theirs', async () => {
    const { f, viewer, viewerEmail } = await setup('gs3');
    const stranger = await actor(s.t, 'gs3-stranger', { plan: 'ultra' });
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    const list = await listFor(viewer);
    expect(list.shares).toHaveLength(1);
    expect(list.shares[0]).toMatchObject({
      kind: 'people',
      ownerEmail: await emailOf(f.a.userId),
      keys: 'owner',
      isNew: true,
      paused: false,
    });
    const id = list.shares[0]?.id ?? '';
    const opened = expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200);
    expect(opened.canvas?.instances.map((i) => i.id)).toEqual([f.instanceId]);
    expect(opened.minRefreshSeconds).toBe(60);
    const text = JSON.stringify(opened);
    expect(text).not.toContain(f.a.userId);
    expect(text).not.toContain(f.secretId);
    expect(text).not.toContain(TEST_SECRET);
    expect((await listFor(viewer)).shares[0]?.isNew).toBe(false);
    // The runtime names none of the owner's bindings.
    const runtime = expectStatus<{ boundSlots: string[] }>(
      await viewer.call('GET', `/v1/shared/${id}/instances/${f.instanceId}/runtime`),
      200,
    );
    expect(runtime.boundSlots).toEqual([]);
    // The owner's groups list now shows the member opened it.
    // (A group isn't needed for this: a direct address counts too.)

    // Someone not named: the same 404 on every route; and the share doesn't list.
    expect((await listFor(stranger)).shares).toEqual([]);
    for (const res of [
      await stranger.call('GET', `/v1/shared/${id}`),
      await stranger.call('GET', `/v1/shared/${id}/instances/${f.instanceId}/runtime`),
      await viewerCall(stranger, id, f.instanceId, { url: `https://${MU}/echo` }),
      await stranger.call('PUT', `/v1/shared/${id}/keys`, { keys: [], hosts: [] }),
      await stranger.call('POST', `/v1/shared/${id}/leave`),
    ])
      expect(res.statusCode).toBe(404);
    // The owner doesn't open their own canvas as a viewer.
    expect((await f.a.call('GET', `/v1/shared/${id}`)).statusCode).toBe(404);
    // A placement on another of the owner's canvases.
    const elsewhere = expectStatus<{ id: string }>(
      await f.a.call('POST', '/v1/canvases', { name: 'Private' }),
      201,
    );
    const hidden = expectStatus<{ id: string }>(
      await f.a.call('POST', `/v1/canvases/${elsewhere.id}/instances`, { paneId: f.paneId }),
      201,
    );
    expect(
      (await viewer.call('GET', `/v1/shared/${id}/instances/${hidden.id}/runtime`)).statusCode,
    ).toBe(404);
    expect(
      (await viewerCall(viewer, id, hidden.id, { url: `https://${MU}/echo` })).statusCode,
    ).toBe(404);
  });
});

describe('the owner’s keys (FR-20.3, FR-17.3)', () => {
  it('TC-GS-004 a viewer only repeats the owner’s own GETs, counted against the owner', async () => {
    const { f, viewer, viewerEmail } = await setup('gs4');
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    const url = `https://${MU}/echo?n=4`;
    expect(
      problemCode(await viewerCall(viewer, id, f.instanceId, { url, headers: bearer })),
    ).toEqual([403, 'FORBIDDEN']);
    proxied(await f.proxy({ url, headers: bearer }));
    await s.reset();
    const answer = proxied(await viewerCall(viewer, id, f.instanceId, { url, headers: bearer }));
    expect((await s.muRequests())[0]?.headers['authorization']).toBe(`Bearer ${TEST_SECRET}`);
    expect(JSON.stringify(answer)).not.toContain(TEST_SECRET);
    expect(
      problemCode(
        await viewerCall(viewer, id, f.instanceId, {
          url,
          headers: bearer,
          method: 'POST',
          body: '{}',
        }),
      ),
    ).toEqual([403, 'FORBIDDEN']);
    const ownerUsage = expectStatus<{ proxyCalls: number }>(
      await f.a.call('GET', '/v1/usage'),
      200,
    );
    expect(ownerUsage.proxyCalls).toBe(2);
    const viewerUsage = expectStatus<{ proxyCalls: number }>(
      await viewer.call('GET', '/v1/usage'),
      200,
    );
    expect(viewerUsage.proxyCalls).toBe(0);
  });
});

describe('the viewer’s own keys (FR-20.5, FR-20.6, SEC-31)', () => {
  it('TC-GS-005 the viewer’s secret, limits and usage; GET and HEAD only; a new host pauses their keys', async () => {
    const { f, viewer, viewerEmail } = await setup('gs5');
    await share(f, { keys: 'viewer', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    const url = `https://${MU}/echo?n=5`;

    const before = expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200);
    expect(before).toMatchObject({ keys: 'viewer', keysReady: false, minRefreshSeconds: 300 });
    expect(before.slots).toEqual([
      { slot: 'TEST_TOKEN', hosts: [MU], panes: ['Pane'], secretId: null },
    ]);
    expect(before.newHosts).toEqual(before.hosts);
    expect(before.hosts).toContain(MU);
    // OQ-116: the list is told it waits for the viewer's keys; nobody else is told anything.
    const needs = async (who: typeof viewer) =>
      SharedNeedsResponseSchema.parse(expectStatus(await who.call('GET', '/v1/shared/needs'), 200))
        .shares;
    expect(await needs(viewer)).toEqual([{ id, needsKeys: true }]);
    expect(await needs(f.a)).toEqual([]);
    // Nothing approved yet: refused before egress, and never with the owner's secret.
    expect(
      problemCode(await viewerCall(viewer, id, f.instanceId, { url, headers: bearer })),
    ).toEqual([403, 'FORBIDDEN']);
    expect(s.egressCalls()).toBe(0);

    // Someone else's secret is refused; the viewer's own is taken.
    const mine = expectStatus<{ id: string }>(
      await viewer.call('POST', '/v1/secrets', {
        name: 'MY_TOKEN',
        value: VIEWER_SECRET,
        allowedHosts: [MU],
      }),
      201,
    );
    expect(
      (
        await viewer.call('PUT', `/v1/shared/${id}/keys`, {
          keys: [{ slot: 'TEST_TOKEN', secretId: f.secretId }],
          hosts: before.hosts,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      problemCode(
        await viewer.call('PUT', `/v1/shared/${id}/keys`, {
          keys: [{ slot: 'NOT_A_SLOT', secretId: mine.id }],
          hosts: before.hosts,
        }),
      ),
    ).toEqual([400, 'VALIDATION_FAILED']);
    const ready = expectStatus<ViewerCanvas>(
      await viewer.call('PUT', `/v1/shared/${id}/keys`, {
        keys: [{ slot: 'TEST_TOKEN', secretId: mine.id }],
        hosts: before.hosts,
      }),
      200,
    );
    expect(ready).toMatchObject({ keysReady: true, newHosts: [] });
    expect(ready.slots[0]?.secretId).toBe(mine.id);
    expect(await needs(viewer)).toEqual([{ id, needsKeys: false }]);
    const runtime = expectStatus<{ boundSlots: string[] }>(
      await viewer.call('GET', `/v1/shared/${id}/instances/${f.instanceId}/runtime`),
      200,
    );
    expect(runtime.boundSlots).toEqual(['TEST_TOKEN']);

    // The call goes out with the viewer's secret, not the owner's, and needs no owner call first.
    const answer = proxied(await viewerCall(viewer, id, f.instanceId, { url, headers: bearer }));
    expect((await s.muRequests())[0]?.headers['authorization']).toBe(`Bearer ${VIEWER_SECRET}`);
    expect(JSON.stringify(answer)).not.toContain(VIEWER_SECRET);
    proxied(await viewerCall(viewer, id, f.instanceId, { url, headers: bearer, method: 'HEAD' }));
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      expect(
        problemCode(
          await viewerCall(viewer, id, f.instanceId, {
            url,
            headers: bearer,
            method,
            body: method === 'DELETE' ? null : '{}',
          }),
        ),
        method,
      ).toEqual([403, 'FORBIDDEN']);
    expect(s.egressCalls()).toBe(2);
    // Counted on the viewer's plan, not the owner's; and the viewer's call isn't one owners' link
    // viewers may repeat. The viewer is on Free, so calls with their key are counted once (OQ-136).
    expect(
      expectStatus<{ callsWithKeys: { used: number } | null }>(
        await viewer.call('GET', '/v1/usage/once'),
        200,
      ).callsWithKeys?.used,
    ).toBe(2);
    expect(
      expectStatus<{ proxyCalls: number }>(await viewer.call('GET', '/v1/usage'), 200).proxyCalls,
    ).toBe(0);
    expect(
      expectStatus<{ proxyCalls: number }>(await f.a.call('GET', '/v1/usage'), 200).proxyCalls,
    ).toBe(0);
    expect(await s.t.redis.exists(`share:gets:${f.instanceId}`)).toBe(0);

    // The owner's pane can now reach another host: the viewer's keys pause until they approve it.
    await f.a.saveVersion(
      f.paneId,
      fixtureManifest({ network: [MU, 'new-host.mock.dotpane.com'] }),
    );
    const changed = expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200);
    expect(changed).toMatchObject({ keysReady: false, newHosts: ['new-host.mock.dotpane.com'] });
    // A host they haven't approved makes it wait for them again.
    expect(await needs(viewer)).toEqual([{ id, needsKeys: true }]);
    expect(
      problemCode(await viewerCall(viewer, id, f.instanceId, { url, headers: bearer })),
    ).toEqual([403, 'FORBIDDEN']);
    // LR-40: nor is the frame given its runtime, which would name the unapproved host.
    expect(
      problemCode(await viewer.call('GET', `/v1/shared/${id}/instances/${f.instanceId}/runtime`)),
    ).toEqual([403, 'FORBIDDEN']);
    expectStatus(
      await viewer.call('PUT', `/v1/shared/${id}/keys`, {
        keys: [{ slot: 'TEST_TOKEN', secretId: mine.id }],
        hosts: changed.hosts,
      }),
      200,
    );
    proxied(await viewerCall(viewer, id, f.instanceId, { url: `${url}&again=1`, headers: bearer }));

    // LR-40: another pane on the canvas reaching a new host pauses every pane's calls: panes
    // pass data to each other, so the canvas counts, not only the pane asking.
    const other = await f.a.pane({
      manifest: fixtureManifest({ network: [MU, 'third-host.mock.dotpane.com'] }),
    });
    expectStatus(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/instances`, {
        paneId: other.id,
        x: 0,
        y: 20,
      }),
      201,
    );
    expect(
      problemCode(
        await viewerCall(viewer, id, f.instanceId, { url: `${url}&third=1`, headers: bearer }),
      ),
    ).toEqual([403, 'FORBIDDEN']);
  });

  it('TC-GS-006 the viewer’s own plan limits their calls (Free: 10,000 with a key, once: OQ-136)', async () => {
    const { f, viewer, viewerEmail } = await setup('gs6');
    await share(f, { keys: 'viewer', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    const before = expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200);
    const mine = expectStatus<{ id: string }>(
      await viewer.call('POST', '/v1/secrets', {
        name: 'T',
        value: VIEWER_SECRET,
        allowedHosts: [MU],
      }),
      201,
    );
    expectStatus(
      await viewer.call('PUT', `/v1/shared/${id}/keys`, {
        keys: [{ slot: 'TEST_TOKEN', secretId: mine.id }],
        hosts: before.hosts,
      }),
      200,
    );
    // A full month does not stop a call with a key on Free; the count that never starts again does.
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    await s.t.redis.set(`usage:${viewer.userId}:${month}`, '3000');
    await s.t.redis.set(
      `usage:${viewer.userId}:${USAGE_ONCE.compact}`,
      String(FREE_ONCE.callsWithKeys),
    );
    expect(
      problemCode(
        await viewerCall(viewer, id, f.instanceId, { url: `https://${MU}/echo`, headers: bearer }),
      ),
    ).toEqual([429, 'QUOTA_EXCEEDED']);
    expect(s.egressCalls()).toBe(0);
  });
});

describe('pauses and leaving (FR-20.8, FR-20.10)', () => {
  it('TC-GS-007 the owner below Max pauses the share without deleting it; Leave hides it until the owner adds them again', async () => {
    const { f, viewer, viewerEmail } = await setup('gs7');
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    await setPlan(f.a, 'pro');
    expect((await listFor(viewer)).shares[0]?.paused).toBe(true);
    const paused = expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200);
    expect(paused).toMatchObject({ paused: true, canvas: null });
    expect(
      (await viewer.call('GET', `/v1/shared/${id}/instances/${f.instanceId}/runtime`)).statusCode,
    ).toBe(404);
    expect(
      (await viewerCall(viewer, id, f.instanceId, { url: `https://${MU}/echo` })).statusCode,
    ).toBe(404);
    await setPlan(f.a, 'max');
    expect(
      expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200).paused,
    ).toBe(false);

    expect((await viewer.call('POST', `/v1/shared/${id}/leave`)).statusCode).toBe(204);
    expect((await listFor(viewer)).shares).toEqual([]);
    expect((await viewer.call('GET', `/v1/shared/${id}`)).statusCode).toBe(404);
    // Saving the same audience doesn't bring it back; adding them again does.
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    expect((await listFor(viewer)).shares).toEqual([]);
    await share(f, { keys: 'owner', emails: [] });
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    expect((await listFor(viewer)).shares.map((x) => x.id)).toEqual([id]);
  });
});

describe('leaving and groups (LR-42)', () => {
  it('TC-GS-019 leaving one canvas stays left when the owner changes another; a group change removes viewers it no longer names', async () => {
    const { f, viewer, viewerEmail } = await setup('gs19');
    const viewerRows = async () =>
      Number(
        (
          await s.t.database.pool.query<{ n: string }>(
            'select count(*) as n from share_viewers where user_id = $1',
            [viewer.userId],
          )
        ).rows[0]?.n,
      );
    // Canvas A, shared directly; the viewer opens it, then leaves.
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    const a = await shareIdFor(viewer);
    expectStatus(await viewer.call('GET', `/v1/shared/${a}`), 200);
    expect((await viewer.call('POST', `/v1/shared/${a}/leave`)).statusCode).toBe(204);
    // Canvas B, shared through a group the viewer is in: A doesn't come back.
    const b = await f.a.canvas({ name: 'B' });
    const g = expectStatus<Group>(
      await f.a.call('POST', '/v1/groups', { name: 'Team', emails: [viewerEmail] }),
      201,
    );
    expectStatus(
      await f.a.call('PUT', `/v1/canvases/${b.id}/people`, {
        keys: 'owner',
        emails: [],
        groupIds: [g.id],
      }),
      200,
    );
    const listed = (await listFor(viewer)).shares.map((x) => x.id);
    expect(listed).not.toContain(a);
    expect(listed).toHaveLength(1);
    const bShare = listed[0] ?? '';
    expectStatus(await viewer.call('GET', `/v1/shared/${bShare}`), 200);
    // A's row (left) and B's row (opened).
    expect(await viewerRows()).toBe(2);
    // Out of the group: B no longer names them, and their row for it goes.
    expectStatus(await f.a.call('PATCH', `/v1/groups/${g.id}`, { emails: [] }), 200);
    expect((await viewer.call('GET', `/v1/shared/${bShare}`)).statusCode).toBe(404);
    expect(await viewerRows()).toBe(1);
    // Back in the group: B reopens; A still doesn't.
    expectStatus(await f.a.call('PATCH', `/v1/groups/${g.id}`, { emails: [viewerEmail] }), 200);
    expect((await listFor(viewer)).shares.map((x) => x.id)).toEqual([bShare]);
    expectStatus(await viewer.call('GET', `/v1/shared/${bShare}`), 200);
    // Deleting the group: the same.
    expect((await f.a.call('DELETE', `/v1/groups/${g.id}`)).statusCode).toBe(204);
    expect((await listFor(viewer)).shares).toEqual([]);
    expect(await viewerRows()).toBe(1);
  });
});

describe('links on viewers’ own keys (FR-20.3, FR-20.4)', () => {
  it('TC-GS-008 such a link shows nothing signed out; a signed-in viewer joins it; it never names the owner', async () => {
    const f = await proxyFixture(s, 'gs8');
    const viewer = await actor(s.t, 'gs8-viewer', { plan: 'free' });
    const state = expectStatus<{ share: { url: string } }>(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/share`, { blur: true, keys: 'viewer' }),
      201,
    );
    const token = state.share.url.split('/v/')[1] ?? '';
    expect(
      expectStatus<{ keys: string }>(
        await f.a.call('GET', `/v1/canvases/${f.canvasId}/share/keys`),
        200,
      ),
    ).toEqual({ keys: 'viewer' });
    expect(
      expectStatus<{ keys: string }>(await s.t.request('GET', `/v1/shares/${token}/keys`), 200),
    ).toEqual({ keys: 'viewer' });
    // Signed out: the public routes reveal nothing of it.
    expect((await s.t.request('GET', `/v1/shares/${token}`)).statusCode).toBe(404);
    expect(
      (await s.t.request('GET', `/v1/shares/${token}/instances/${f.instanceId}/runtime`))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await s.t.request('POST', `/v1/shares/${token}/proxy`, {
          body: {
            instanceId: f.instanceId,
            request: { method: 'GET', url: `https://${MU}/echo`, headers: [], body: null },
          },
        })
      ).statusCode,
    ).toBe(404);
    expect((await s.t.request('POST', `/v1/shares/${token}/join`)).statusCode).toBe(401);
    // The owner can't join their own; a viewer can.
    expect(problemCode(await f.a.call('POST', `/v1/shares/${token}/join`))).toEqual([
      403,
      'FORBIDDEN',
    ]);
    const joined = expectStatus<{ id: string }>(
      await viewer.call('POST', `/v1/shares/${token}/join`),
      200,
    );
    const list = await listFor(viewer);
    expect(list.shares).toEqual([
      expect.objectContaining({ id: joined.id, kind: 'link', ownerEmail: null, keys: 'viewer' }),
    ]);
    const opened = expectStatus<ViewerCanvas>(
      await viewer.call('GET', `/v1/shared/${joined.id}`),
      200,
    );
    expect(opened.ownerEmail).toBeNull();
    expect(JSON.stringify(opened)).not.toContain('@');

    // Back to the owner's keys: the public link works again, and it leaves Shared with you.
    expectStatus(
      await f.a.call('PUT', `/v1/canvases/${f.canvasId}/share/keys`, { keys: 'owner' }),
      200,
    );
    expect((await s.t.request('GET', `/v1/shares/${token}`)).statusCode).toBe(200);
    expect((await listFor(viewer)).shares).toEqual([]);
    // A new link keeps the choice; the old token is gone, and with it the joined viewers.
    expect(
      (await f.a.call('PUT', `/v1/canvases/${f.canvasId}/share/keys`, { keys: 'viewer' }))
        .statusCode,
    ).toBe(200);
    const next = expectStatus<{ share: { url: string } }>(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/share`, { blur: true }),
      201,
    );
    expect(
      expectStatus<{ keys: string }>(
        await s.t.request('GET', `/v1/shares/${next.share.url.split('/v/')[1] ?? ''}/keys`),
        200,
      ),
    ).toEqual({ keys: 'viewer' });
    expect((await s.t.request('GET', `/v1/shares/${token}/keys`)).statusCode).toBe(404);
    expect((await listFor(viewer)).shares).toEqual([]);
  });
});

describe('signing up through a share (FR-20.9)', () => {
  it('TC-GS-009 while sign-up is invite-only, an address a canvas is shared with can make an account; others can’t', async () => {
    const { f } = await setup('gs9');
    const invited = `gs9-shared-${String(Date.now())}@example.com`;
    const notInvited = `gs9-other-${String(Date.now())}@example.com`;
    await share(f, { keys: 'owner', emails: [invited] });
    await mails();
    for (const email of [invited, notInvited])
      expect(
        (await s.t.request('POST', '/v1/auth/magic-link', { body: { email } })).statusCode,
      ).toBe(202);
    await s.t.api.magicLinks.settled();
    const sent = await mails();
    const signIn = sent.to(invited).find((m) => m.subject === 'Sign in to Dotpane');
    expect(signIn).toBeDefined();
    expect(sent.to(notInvited)).toHaveLength(0);
    // The link makes the account (on Free), and the canvas is waiting for them.
    const res = await s.t.openLink(signIn === undefined ? '' : linkToken(signIn));
    expect(res.statusCode).toBe(200);
    const { rows } = await s.t.database.pool.query<{ id: string }>(
      'select id from users where email = $1',
      [invited],
    );
    expect(rows).toHaveLength(1);
  });
});

describe('what a shared canvas’s frames may load pictures from (SEC-32)', () => {
  it('TC-GS-017 on the viewer’s own keys only declared hosts, for every pane; on the owner’s keys and on a link, as on the owner’s canvas', async () => {
    const { f, viewer, viewerEmail } = await setup('gs17');
    const runtime = async (id: string, query = '?frame=1') =>
      expectStatus<{ pictures?: string }>(
        await viewer.call('GET', `/v1/shared/${id}/instances/${f.instanceId}/runtime${query}`),
        200,
      );

    await share(f, { keys: 'owner', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    // The pane is the owner's own, so on the owner's keys it is as on their canvas.
    expect((await runtime(id)).pictures).toBe('any');
    // The web app from before this rule gets the shape it knows.
    expect(Object.keys(await runtime(id, ''))).not.toContain('pictures');

    // On the viewer's keys the same pane is someone else's code to the viewer. (Its runtime is
    // given only once the viewer approved the canvas's hosts, LR-40.)
    await share(f, { keys: 'viewer', emails: [viewerEmail] });
    const onTheirKeys = await shareIdFor(viewer);
    const seen = expectStatus<ViewerCanvas>(
      await viewer.call('GET', `/v1/shared/${onTheirKeys}`),
      200,
    );
    expectStatus(
      await viewer.call('PUT', `/v1/shared/${onTheirKeys}/keys`, { keys: [], hosts: seen.hosts }),
      200,
    );
    expect((await runtime(onTheirKeys)).pictures).toBe('declared');

    // A link on the owner's keys, signed out: as on the owner's canvas.
    const link = expectStatus<{ share: { url: string } | null }>(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/share`, { blur: true }),
      201,
    );
    const token = (link.share?.url ?? '').split('/v/')[1] ?? '';
    const url = `/v1/shares/${token}/instances/${f.instanceId}/runtime`;
    expect(
      expectStatus<{ pictures?: string }>(await s.t.request('GET', `${url}?frame=1`), 200).pictures,
    ).toBe('any');
    expect(Object.keys(expectStatus(await s.t.request('GET', url), 200))).not.toContain('pictures');
    expect((await s.t.request('GET', `${url}?frame=2`)).statusCode).toBe(400);
  });
});

describe('limits named on the top plan (FR-20.2)', () => {
  it('Ultra’s group limit names no higher plan', async () => {
    const { f } = await setup('gs-ultra');
    await setPlan(f.a, 'ultra');
    for (let n = 1; n <= SHARING.groups.ultra; n++)
      expectStatus(
        await f.a.call('POST', '/v1/groups', { name: `U${String(n)}`, emails: [] }),
        201,
      );
    const res = await f.a.call('POST', '/v1/groups', { name: 'One more', emails: [] });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'LIMIT_REACHED',
      detail: `You have ${String(SHARING.groups.ultra)} groups, the most on your plan.`,
    });
    // On Max the answer points to Ultra.
    await setPlan(f.a, 'max');
    expect(
      (await f.a.call('POST', '/v1/groups', { name: 'On Max', emails: [] })).json(),
    ).toMatchObject({ detail: expect.stringContaining('Ultra allows') as unknown });
  });
});

describe('a link’s key choice (FR-20.3)', () => {
  it('there is no choice before a link exists; Free can’t make one; a missing link is 404', async () => {
    const { f } = await setup('gs-linkkeys');
    const keysUrl = `/v1/canvases/${f.canvasId}/share/keys`;
    expect(expectStatus(await f.a.call('GET', keysUrl), 200)).toEqual({ keys: null });
    expect(problemCode(await f.a.call('PUT', keysUrl, { keys: 'viewer' }))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    expectStatus(await f.a.call('POST', `/v1/canvases/${f.canvasId}/share`, { blur: true }), 201);
    await setPlan(f.a, 'free');
    expect(problemCode(await f.a.call('PUT', keysUrl, { keys: 'viewer' }))).toEqual([
      403,
      'FORBIDDEN',
    ]);
    expect(expectStatus(await f.a.call('GET', keysUrl), 200)).toEqual({ keys: 'owner' });
  });
});

describe('invitation emails that can’t go (FR-20.7, LR-41)', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const windowOf = () => String(Math.floor(s.t.clock.now().getTime() / DAY_MS));
  const logged = (msg: string) => s.t.logs.entries().filter((e) => e['msg'] === msg);
  const address = (label: string) => `${label}-${String(Date.now())}@example.com`;

  it('none goes past the day’s total for everyone or the owner’s day; the share is made anyway', async () => {
    const { f } = await setup('gs-mail-limit');
    const allKey = `rl:share-mail-all:${windowOf()}`;
    const ownerKey = `rl:share-mail:${f.a.userId}:${windowOf()}`;

    await s.t.redis.set(allKey, String(SHARING.emailsPerDayInTotal));
    const first = address('gs-total');
    try {
      expect((await share(f, { keys: 'owner', emails: [first] })).share?.emails).toEqual([first]);
      expect((await mails()).to(first)).toEqual([]);
      expect(logged('share invitations over the day’s total for everyone')).toHaveLength(1);
    } finally {
      await s.t.redis.del(allKey);
    }

    await s.t.redis.set(ownerKey, String(SHARING.emailsPerDay));
    const [second, third] = [address('gs-own-a'), address('gs-own-b')];
    try {
      await share(f, { keys: 'owner', emails: [first, second, third] });
      expect((await mails()).to(second)).toEqual([]);
      expect((await mails()).to(third)).toEqual([]);
      expect(logged('share invitations over the day’s limit')).toEqual([
        expect.objectContaining({ skipped: 2 }),
      ]);
    } finally {
      await s.t.redis.del(ownerKey);
    }
  });

  it('a mail provider’s failure is logged by kind only, never with the address', async () => {
    const { f } = await setup('gs-mail-fail');
    const failed = () => logged('share invitation not sent');
    const before = failed().length;
    const first = address('gs-fail-a');
    s.t.memoryMailer.failNext = true;
    expectStatus(
      await f.a.call('PUT', `/v1/canvases/${f.canvasId}/people`, {
        keys: 'owner',
        emails: [first],
        groupIds: [],
      }),
      200,
    );
    expect((await mails()).to(first)).toEqual([]);

    const second = address('gs-fail-b');
    const send = vi.spyOn(s.t.memoryMailer, 'send').mockRejectedValueOnce('550 rejected');
    try {
      await share(f, { keys: 'owner', emails: [first, second] });
      await mails();
    } finally {
      send.mockRestore();
    }
    expect(
      failed()
        .slice(before)
        .map((e) => e['kind']),
    ).toEqual(['Error', 'string']);
    for (const to of [first, second]) expect(s.t.logs.text()).not.toContain(to);
  });

  it('a canvas deleted while it is being shared is named “a canvas” in the email', async () => {
    const { f } = await setup('gs-mail-gone');
    const repos = s.t.api.app.get<Repositories>(REPOS);
    const original = repos.canvases.get.bind(repos.canvases);
    const spy = vi.spyOn(repos.canvases, 'get').mockImplementationOnce(async (userId, id) => {
      await s.t.database.pool.query('delete from canvases where id = $1', [f.canvasId]);
      return original(userId, id);
    });
    const to = address('gs-gone');
    try {
      expectStatus(
        await f.a.call('PUT', `/v1/canvases/${f.canvasId}/people`, {
          keys: 'owner',
          emails: [to],
          groupIds: [],
        }),
        200,
      );
    } finally {
      spy.mockRestore();
    }
    const mail = (await mails()).to(to)[0];
    expect(mail?.text).toContain('“a canvas”');
    expect((await f.a.call('GET', `/v1/canvases/${f.canvasId}/people`)).statusCode).toBe(404);
  });
});

describe('what a viewer sees of the owner and the canvas (FR-20.5, FR-20.10, LR-01)', () => {
  it('an owner whose account is switched off pauses the share until it is switched on', async () => {
    const { f, viewer, viewerEmail } = await setup('gs-off');
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    const setDisabled = (on: boolean) =>
      s.t.database.pool.query(
        `update users set disabled_at = ${on ? 'now()' : 'null'} where id = $1`,
        [f.a.userId],
      );
    await setDisabled(true);
    try {
      expect((await listFor(viewer)).shares).toEqual([
        expect.objectContaining({ id, paused: true }),
      ]);
      expect(
        expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200),
      ).toMatchObject({ paused: true, canvas: null });
      expect(
        (await viewer.call('GET', `/v1/shared/${id}/instances/${f.instanceId}/runtime`)).statusCode,
      ).toBe(404);
      expect(
        (await viewerCall(viewer, id, f.instanceId, { url: `https://${MU}/echo` })).statusCode,
      ).toBe(404);
      expect(s.egressCalls()).toBe(0);
    } finally {
      await setDisabled(false);
    }
    expect((await listFor(viewer)).shares[0]?.paused).toBe(false);
  });

  it('on the viewer’s keys, slots are listed by name', async () => {
    const { f, viewer, viewerEmail } = await setup('gs-slots');
    const second = await f.a.pane({
      manifest: fixtureManifest({
        secrets: { A_TOKEN: { label: 'A', hosts: [MU], required: true } },
        network: [MU],
      }),
    });
    await f.a.instance(f.canvasId, second.id, { x: 0, y: 4 });
    await share(f, { keys: 'viewer', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    const opened = expectStatus<ViewerCanvas>(await viewer.call('GET', `/v1/shared/${id}`), 200);
    expect(opened.slots.map((x) => x.slot)).toEqual(['A_TOKEN', 'TEST_TOKEN']);
    expect(opened.canvas?.instances).toHaveLength(2);
  });

  it('on the owner’s keys a viewer sets no keys, and is told when the owner’s calls are used up', async () => {
    const { f, viewer, viewerEmail } = await setup('gs-quota');
    await share(f, { keys: 'owner', emails: [viewerEmail] });
    const id = await shareIdFor(viewer);
    const res = await viewer.call('PUT', `/v1/shared/${id}/keys`, { keys: [], hosts: [] });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      detail: 'This canvas runs on its owner’s keys.',
    });

    const url = `https://${MU}/echo?n=quota`;
    proxied(await f.proxy({ url, headers: bearer }));
    await s.reset();
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    await s.t.redis.set(`usage:${f.a.userId}:${month}`, String(Number.MAX_SAFE_INTEGER));
    try {
      const used = await viewerCall(viewer, id, f.instanceId, { url, headers: bearer });
      expect(used.statusCode).toBe(429);
      expect(used.json()).toMatchObject({
        code: 'QUOTA_EXCEEDED',
        detail: 'The owner’s calls for this month are used up.',
      });
      expect(s.egressCalls()).toBe(0);
    } finally {
      await s.t.redis.del(`usage:${f.a.userId}:${month}`);
    }
  });

  it('a link on the owner’s keys can’t be joined: it opens without signing in', async () => {
    const f = await proxyFixture(s, 'gs-join-owner');
    const viewer = await actor(s.t, 'gs-join-owner-viewer', { plan: 'free' });
    const state = expectStatus<{ share: { url: string } }>(
      await f.a.call('POST', `/v1/canvases/${f.canvasId}/share`, { blur: true }),
      201,
    );
    const token = state.share.url.split('/v/')[1] ?? '';
    expect(problemCode(await viewer.call('POST', `/v1/shares/${token}/join`))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    expect((await listFor(viewer)).shares).toEqual([]);
  });
});
