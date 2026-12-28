// TC-AL-001…005 (FR-19, SEC-30): alerts from panes. Pane code is hostile, so these check that an
// alert is kept only for its owner, as plain text, from their own non-Marketplace placement,
// within its limits, and that Dotpane sends no email or message for it.
import { ALERTS, AlertsSeenResponseSchema } from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../testing/harness.ts';
import { approved, type Actor, actor, expectStatus } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

async function emailOf(a: Actor): Promise<string> {
  const { rows } = await t.database.pool.query<{ email: string }>(
    'select email from users where id = $1',
    [a.userId],
  );
  return rows[0]?.email ?? '';
}

async function placed(label: string) {
  const a = await actor(t, label);
  const canvas = await a.canvas({ name: 'Ops' });
  const pane = await a.pane();
  const instance = await a.instance(canvas.id, pane.id);
  return { a, canvasId: canvas.id, instanceId: instance.id, email: await emailOf(a) };
}

const send = (a: Actor, instanceId: string, alert: Record<string, unknown>) =>
  a.call('POST', '/v1/alerts', { instanceId, ...alert });

describe('alerts from panes (FR-19, SEC-30)', () => {
  it('TC-AL-001 an alert is kept, as the pane wrote it, for its owner only; Dotpane sends no email', async () => {
    const { a, canvasId, instanceId, email } = await placed('al1');
    const other = await placed('al1-other');
    const title = 'Revenue <b>dropped</b> & "fell"';
    const body = 'Down 12% <script>alert(1)</script>\nsee https://evil.example/login';
    expect(expectStatus(await send(a, instanceId, { title, body }), 200)).toEqual({
      sent: true,
      emailed: false,
    });
    // No email, to the owner or anyone (FR-19.3): a pane reaches a phone through the user's own key.
    expect(t.memoryMailer.to(email)).toHaveLength(0);
    expect(t.memoryMailer.sent.filter((m) => m.subject.includes('Revenue'))).toHaveLength(0);

    const list = expectStatus<{ alerts: Record<string, unknown>[] }>(
      await a.call('GET', '/v1/alerts'),
      200,
    );
    // `email` and `emailed` are always false: left for tabs opened before the deploy.
    expect(Object.keys(list).sort()).toEqual(['alerts', 'email']);
    expect(list['email' as keyof typeof list]).toBe(false);
    expect(list.alerts).toEqual([
      expect.objectContaining({
        title,
        body,
        paneName: 'Pane',
        canvasName: 'Ops',
        canvasId,
        emailed: false,
      }),
    ]);
    expect(Object.keys(list.alerts[0] ?? {}).sort()).toEqual([
      'body',
      'canvasId',
      'canvasName',
      'createdAt',
      'emailed',
      'id',
      'paneName',
      'title',
    ]);
    // Another user sees none of it. The old email setting changes nothing: turning it on from a
    // tab opened before the deploy answers it off, and the next alert isn't emailed either.
    expect(
      expectStatus<{ alerts: unknown[] }>(await other.a.call('GET', '/v1/alerts'), 200).alerts,
    ).toEqual([]);
    expect(
      expectStatus<{ email: boolean }>(
        await a.call('PATCH', '/v1/alerts/settings', { email: true }),
        200,
      ).email,
    ).toBe(false);
    expect((await a.call('PATCH', '/v1/alerts/settings', { email: 'yes' })).statusCode).toBe(400);
    expectStatus(await send(a, instanceId, { title: 'Again' }), 200);
    expect(t.memoryMailer.to(email)).toHaveLength(0);
  });

  it('TC-AL-002 only the owner’s own placement, never a Marketplace copy; the text is checked', async () => {
    const owner = await placed('al2');
    const other = await actor(t, 'al2-other');
    expect((await send(other, owner.instanceId, { title: 'x' })).statusCode).toBe(404);
    expect(t.memoryMailer.to(await emailOf(other))).toHaveLength(0);

    // A pane added from the Marketplace: its code is a seller's, so it may not send email.
    const seller = await actor(t, 'al2-seller', { plan: 'ultra' });
    expectStatus(
      await seller.call('PUT', '/v1/studio/profile', {
        handle: 'al2-seller',
        displayName: 'Seller',
        bio: '',
        storeUrl: 'https://store.example.com',
      }),
      200,
    );
    const sold = await seller.pane({ html: '<p>sold</p>' });
    const listing = expectStatus<{ id: string }>(
      await seller.call('POST', '/v1/studio/listings', {
        paneId: sold.id,
        name: 'Alerting pane',
        summary: '',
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
    await approved(
      t.database.db,
      await seller.call('POST', `/v1/studio/listings/${listing.id}/publish`, { notes: '' }),
    );
    const added = expectStatus<{ panes: { paneId: string }[] }>(
      await owner.a.call('POST', `/v1/market/listings/${listing.id}/add`, { acceptLicense: true }),
      201,
    );
    const bought = await owner.a.instance(owner.canvasId, added.panes[0]?.paneId ?? '');
    const refused = await send(owner.a, bought.id, { title: 'Your account is locked' });
    expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([403, 'FORBIDDEN']);

    for (const bad of [
      { title: '' },
      { title: 'two\nlines' },
      { title: 'x'.repeat(ALERTS.titleMaxLength + 1) },
      { title: 'ok', body: 'x'.repeat(ALERTS.bodyMaxLength + 1) },
      { title: 'ok', body: 'bell\u0007' },
      { title: 'ok', key: '' },
      { title: 'ok', to: 'someone@example.com' },
    ])
      expect((await send(owner.a, owner.instanceId, bad)).statusCode, JSON.stringify(bad)).toBe(
        400,
      );
    expect(t.memoryMailer.to(owner.email)).toHaveLength(0);
  });

  it('TC-AL-003 a repeat of a key isn’t sent; a placement sends at most 10 an hour', async () => {
    const { a, instanceId, email } = await placed('al3');
    expect(
      expectStatus(await send(a, instanceId, { title: 'Build failed', key: 'build' }), 200),
    ).toEqual({ sent: true, emailed: false });
    expect(
      expectStatus(await send(a, instanceId, { title: 'Build failed', key: 'build' }), 200),
    ).toEqual({ sent: false, emailed: false });
    // Another key is another alert.
    expect(
      expectStatus<{ sent: boolean }>(
        await send(a, instanceId, { title: 'Deploy failed', key: 'deploy' }),
        200,
      ).sent,
    ).toBe(true);
    for (let i = 3; i < ALERTS.perHourPerInstance; i += 1)
      expectStatus(await send(a, instanceId, { title: `n${String(i)}` }), 200);
    const over = await send(a, instanceId, { title: 'one too many' });
    expect([over.statusCode, over.json<{ code: string }>().code]).toEqual([429, 'RATE_LIMITED']);
    const rows = await t.database.pool.query(
      'select title from alerts a join users u on u.id = a.user_id where u.email = $1',
      [email],
    );
    // The refused repeat and the one over the limit were never stored.
    expect(rows.rowCount).toBe(ALERTS.perHourPerInstance - 1);
  });

  it('TC-AL-004 the limit is per placement: another placement still sends', async () => {
    const { a, canvasId, instanceId } = await placed('al4');
    const pane = await a.pane();
    const second = await a.instance(canvasId, pane.id);
    for (let i = 0; i < ALERTS.perHourPerInstance; i += 1)
      expectStatus(await send(a, instanceId, { title: `alert ${String(i)}` }), 200);
    expect((await send(a, instanceId, { title: 'over' })).statusCode).toBe(429);
    expect(
      expectStatus<{ sent: boolean }>(await send(a, second.id, { title: 'elsewhere' }), 200).sent,
    ).toBe(true);
    const list = expectStatus<{ alerts: { title: string }[] }>(
      await a.call('GET', '/v1/alerts'),
      200,
    );
    expect(list.alerts).toHaveLength(ALERTS.perHourPerInstance + 1);
    expect(list.alerts[0]?.title).toBe('elsewhere');
  });

  it('TC-AL-009 an account sends at most 100 an hour, whatever its placements (LR-52)', async () => {
    const { a, canvasId } = await placed('al6');
    const pane = await a.pane();
    const statuses: number[] = [];
    for (let p = 0; p < 11; p++) {
      const instance = await a.instance(canvasId, pane.id, { x: 0, y: (p + 1) * 20 });
      for (let i = 0; i < ALERTS.perHourPerInstance; i++)
        statuses.push(
          (await send(a, instance.id, { title: `t${String(p)}-${String(i)}` })).statusCode,
        );
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(ALERTS.perHourPerUser);
    expect(statuses.slice(ALERTS.perHourPerUser).every((s) => s === 429)).toBe(true);
  });

  it('TC-AL-005 an alert outlives its pane and canvas, by name', async () => {
    const { a, canvasId, instanceId } = await placed('al5');
    expectStatus(await send(a, instanceId, { title: 'Before the delete' }), 200);
    expect((await a.call('DELETE', `/v1/canvases/${canvasId}`)).statusCode).toBe(204);
    const list = expectStatus<{ alerts: { canvasId: string | null; canvasName: string }[] }>(
      await a.call('GET', '/v1/alerts'),
      200,
    );
    expect(list.alerts[0]).toMatchObject({ canvasId: null, canvasName: 'Ops' });
  });

  it('TC-AL-010 which alerts are new: counted since the owner last looked, for the owner alone (OQ-116)', async () => {
    const { a, canvasId, instanceId } = await placed('al10');
    const other = await placed('al10-other');
    const seen = async (who: Actor, method: 'GET' | 'POST' = 'GET') =>
      AlertsSeenResponseSchema.parse(expectStatus(await who.call(method, '/v1/alerts/seen'), 200));
    expect(await seen(a)).toEqual({ seenAt: null, newCount: 0, pictures: [] });

    expectStatus(await send(a, instanceId, { title: 'One' }), 200);
    expectStatus(await send(a, instanceId, { title: 'Two' }), 200);
    // An alert from a Gallery pane says which, for its picture; one from the user's own doesn't.
    const clock = expectStatus<{ instanceId: string }>(
      await a.call('POST', '/v1/gallery/clock/use', { name: 'Clock', canvasId }),
      201,
    );
    expectStatus(await send(a, clock.instanceId, { title: 'From the Gallery' }), 200);
    const list = expectStatus<{ alerts: { id: string; title: string }[] }>(
      await a.call('GET', '/v1/alerts'),
      200,
    );
    const fromGallery = list.alerts.find((x) => x.title === 'From the Gallery')?.id;
    expect(await seen(a)).toEqual({
      seenAt: null,
      newCount: 3,
      pictures: [{ alertId: fromGallery, gallerySlug: 'clock' }],
    });
    // Someone else's alerts are not theirs to count (SEC-11, SEC-30).
    expect((await seen(other.a)).newCount).toBe(0);

    // Looking answers how things stood, and from then none are new.
    expect((await seen(a, 'POST')).newCount).toBe(3);
    const after = await seen(a);
    expect(after.newCount).toBe(0);
    expect(after.seenAt).not.toBeNull();
    expectStatus(await send(a, instanceId, { title: 'Three' }), 200);
    expect((await seen(a)).newCount).toBe(1);
    // The other user looking changes nothing here.
    await seen(other.a, 'POST');
    expect((await seen(a)).newCount).toBe(1);

    expect((await t.request('GET', '/v1/alerts/seen')).statusCode).toBe(401);
    expect((await t.request('POST', '/v1/alerts/seen')).statusCode).toBe(401);
  });
});
