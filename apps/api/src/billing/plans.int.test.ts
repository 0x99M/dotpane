// TEST-PLAN §3 (PL): the plans and their limits (FR-12.7) against real Postgres and Redis. A new
// account is on Free: one canvas and six panes, the Gallery's or its own (OQ-136). A grant (the
// plan CLI) or a subscription lifts it to Pro or Max, whose limits are larger.
import { authRepository } from '@dotpane/db';
import { AUTH, FREE_LIMITS, MeResponseSchema } from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SessionService } from '../auth/session/session.service.ts';
import { runPlanCli } from '../cli/plan-cli.ts';
import { createTestApi, email, type TestApi } from '../testing/harness.ts';
import { actor, expectStatus } from '../testing/resources.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

const code = (res: { json: () => unknown }) => (res.json() as { code: string }).code;
const me = async (cookie: string) =>
  MeResponseSchema.parse(expectStatus(await t.request('GET', '/v1/me', { cookie }), 200));

async function cli(...argv: string[]) {
  return cliAt(new Date(), ...argv);
}

async function cliAt(now: Date, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const status = await runPlanCli(
    argv,
    t.database.db,
    { out: (l) => out.push(l), err: (l) => err.push(l) },
    now,
  );
  return { status, out: out.join('\n'), err: err.join('\n') };
}

describe('plans (FR-12.7)', () => {
  it('TC-PL-001 a new account is on Free, with its limits', async () => {
    const a = await actor(t, 'pl1', { plan: 'free' });
    const m = await me(a.cookie);
    expect(m.plan).toBe('free');
    expect(m.limits).toEqual({
      minRefreshSeconds: FREE_LIMITS.minRefreshSeconds,
      proxyMonthly: FREE_LIMITS.proxyMonthly,
      proxyPerMinute: FREE_LIMITS.proxyPerMinute,
      canvasesPerUser: 1,
      panesPerUser: 6,
      secretsPerUser: 2,
    });
    const usage = expectStatus<{ limit: number }>(await a.call('GET', '/v1/usage'), 200);
    expect(usage.limit).toBe(3000);
    // OQ-136: calls with a key are counted once, not by the month.
    expect(expectStatus(await a.call('GET', '/v1/usage/once'), 200)).toEqual({
      callsWithKeys: { used: 0, limit: 10_000 },
    });
    // One canvas.
    await a.canvas();
    const second = await a.call('POST', '/v1/canvases', { name: 'Second' });
    expect([second.statusCode, code(second)]).toEqual([409, 'LIMIT_REACHED']);
    // Two secrets.
    for (const name of ['ONE', 'TWO'])
      expectStatus(
        await a.call('POST', '/v1/secrets', {
          name,
          value: 'a-long-enough-value-0123456789',
          allowedHosts: ['api.github.com'],
        }),
        201,
      );
    const third = await a.call('POST', '/v1/secrets', {
      name: 'THREE',
      value: 'a-long-enough-value-0123456789',
      allowedHosts: ['api.github.com'],
    });
    expect([third.statusCode, code(third)]).toEqual([409, 'LIMIT_REACHED']);
  });

  it('TC-PL-002 Free writes its own panes and adds Gallery panes, whose code stays closed (OQ-136)', async () => {
    const a = await actor(t, 'pl2', { plan: 'free' });
    const canvas = await a.canvas();
    // Its own pane: made, open, and saved.
    const made = expectStatus<{ id: string; locked: boolean }>(
      await a.call('POST', '/v1/panes', { name: 'Mine', template: 'blank' }),
      201,
    );
    expect(made.locked).toBe(false);
    expectStatus(
      await a.call('PUT', `/v1/panes/${made.id}/draft`, {
        html: '<p>mine</p>',
        css: '',
        js: '',
        manifest: '{}',
      }),
      200,
    );
    // A Gallery pane goes on the canvas; a Max one doesn't.
    const used = expectStatus<{ paneId: string; instanceId: string }>(
      await a.call('POST', '/v1/gallery/clock/use', { name: 'Clock', canvasId: canvas.id }),
      201,
    );
    expect(
      code(await a.call('POST', '/v1/gallery/clock-max/use', { name: 'X', canvasId: null })),
    ).toBe('FORBIDDEN');
    // The copy is locked: no draft, no versions' code, no saving.
    const detail = expectStatus<{ locked: boolean; draft: unknown }>(
      await a.call('GET', `/v1/panes/${used.paneId}`),
      200,
    );
    expect(detail).toMatchObject({ locked: true, draft: null });
    const draft = await a.call('PUT', `/v1/panes/${used.paneId}/draft`, {
      html: '<p>x</p>',
      css: '',
      js: '',
      manifest: '{}',
    });
    expect([draft.statusCode, code(draft)]).toEqual([403, 'FORBIDDEN']);
    const list = expectStatus<{ id: string; locked: boolean }[]>(
      await a.call('GET', '/v1/panes'),
      200,
    );
    expect(Object.fromEntries(list.map((p) => [p.id, p.locked]))).toEqual({
      [made.id]: false,
      [used.paneId]: true,
    });
    // Six panes in all, written or added.
    for (const name of ['Three', 'Four', 'Five', 'Six'])
      expectStatus(await a.call('POST', '/v1/panes', { name, template: 'blank' }), 201);
    const seventh = await a.call('POST', '/v1/panes', { name: 'Seven', template: 'blank' });
    expect([seventh.statusCode, code(seventh)]).toEqual([409, 'LIMIT_REACHED']);
    // It can still be renamed.
    expectStatus(await a.call('PATCH', `/v1/panes/${used.paneId}`, { name: 'Wall clock' }), 200);
  });

  it('TC-PL-003 a pane made on Pro is still its owner’s to change on Free (OQ-136)', async () => {
    const address = email('pl3');
    const pro = await t.signIn(address, { plan: 'pro' });
    const made = expectStatus<{ id: string }>(
      await t.request('POST', '/v1/panes', {
        cookie: pro.cookie,
        body: { name: 'Mine', template: 'blank' },
      }),
      201,
    );
    const free = await t.signIn(address, { plan: 'free' });
    const detail = expectStatus<{ locked: boolean }>(
      await t.request('GET', `/v1/panes/${made.id}`, { cookie: free.cookie }),
      200,
    );
    expect(detail.locked).toBe(false);
    expectStatus(
      await t.request('PUT', `/v1/panes/${made.id}/draft`, {
        cookie: free.cookie,
        body: { html: '<p>still mine</p>', css: '', js: '', manifest: '{}' },
      }),
      200,
    );
    // Deleting stays possible on every plan.
    expectStatus(await t.request('DELETE', `/v1/panes/${made.id}`, { cookie: free.cookie }), 204);
  });

  it('TC-PL-004 Pro has the configured limits and Max larger ones', async () => {
    const pro = await actor(t, 'pl4p');
    const proMe = await me(pro.cookie);
    expect(proMe.plan).toBe('pro');
    // Nothing is counted once on a paid plan (OQ-136).
    expect(expectStatus(await pro.call('GET', '/v1/usage/once'), 200)).toEqual({
      callsWithKeys: null,
    });
    expect(proMe.limits).toMatchObject({
      canvasesPerUser: t.config.limits.canvasesPerUser,
      panesPerUser: t.config.limits.panesPerUser,
      proxyMonthly: t.config.limits.proxyMonthly,
    });
    const max = await actor(t, 'pl4m', { plan: 'max' });
    const maxMe = await me(max.cookie);
    expect(maxMe.plan).toBe('max');
    expect(maxMe.limits).toEqual({
      minRefreshSeconds: 15,
      proxyMonthly: 300_000,
      proxyPerMinute: 120,
      canvasesPerUser: 50,
      panesPerUser: 300,
      secretsPerUser: 100,
    });
    expect(expectStatus<{ limit: number }>(await max.call('GET', '/v1/usage'), 200).limit).toBe(
      300_000,
    );
    // Max opens Gallery code too (FR-13.5).
    const used = expectStatus<{ paneId: string }>(
      await max.call('POST', '/v1/gallery/clock/use', { name: 'Clock', canvasId: null }),
      201,
    );
    const detail = expectStatus<{ locked: boolean }>(
      await max.call('GET', `/v1/panes/${used.paneId}`),
      200,
    );
    expect(detail.locked).toBe(false);
  });

  it('TC-PL-010 Ultra: about twice Max, with every Max feature (FR-12.8)', async () => {
    const u = await actor(t, 'pl10', { plan: 'ultra' });
    const m = await me(u.cookie);
    expect(m.plan).toBe('ultra');
    expect(m.limits).toEqual({
      minRefreshSeconds: 5,
      proxyMonthly: 600_000,
      proxyPerMinute: 240,
      canvasesPerUser: 100,
      panesPerUser: 600,
      secretsPerUser: 200,
    });
    // Gallery code and Max panes, like Max.
    const used = expectStatus<{ paneId: string }>(
      await u.call('POST', '/v1/gallery/clock-max/use', { name: 'Clock', canvasId: null }),
      201,
    );
    expect(
      expectStatus<{ locked: boolean }>(await u.call('GET', `/v1/panes/${used.paneId}`), 200)
        .locked,
    ).toBe(false);
    expect((await cli('grant', email('pl10-cli'), 'ultra')).status).toBe(0);
  });

  it('TC-PL-005 the plan CLI grants by address, before or after the account, and audits it', async () => {
    const address = email('pl5');
    expect(await cli('grant', address.toUpperCase(), 'max')).toEqual({
      status: 0,
      out: `${address} now has max`,
      err: '',
    });
    expect((await cli('grant', address, 'max')).out).toBe(`${address} already has max`);
    // The grant came first; the account made after it is on Max.
    const user = await authRepository(t.database.db).users.create({ email: address });
    const token = await t.api.app
      .get(SessionService)
      .issue(t.database.db, user.id, { ip: '127.0.0.1', userAgent: 'vitest' }, undefined);
    const cookie = `${AUTH.sessionCookie}=${token}`;
    expect((await me(cookie)).plan).toBe('max');
    expect((await cli('list')).out).toContain(`${address}\tmax\tcli`);
    expect((await cli('grant', address, 'pro')).out).toBe(`${address} now has pro`);
    expect((await me(cookie)).plan).toBe('pro');
    expect(await cli('revoke', address)).toEqual({
      status: 0,
      out: `removed the plan given to ${address}`,
      err: '',
    });
    expect((await me(cookie)).plan).toBe('free');
    expect((await cli('revoke', address)).out).toBe(`${address} had no plan given`);
    const audit = await t.database.pool.query<{ action: string }>(
      "select action from audit_log where target_type = 'plan' and target_id = $1 order by id",
      [address],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['plan.grant', 'plan.grant', 'plan.revoke']);
    // Bad input exits non-zero and changes nothing.
    for (const argv of [
      ['grant', address, 'gold'],
      ['grant', 'not-an-address', 'pro'],
      ['grant', address],
      ['revoke'],
      ['nothing'],
    ])
      expect((await cli(...argv)).status, argv.join(' ')).toBe(2);
  });

  it('TC-PL-014 a grant with an end: listed with it, and the account is back on its own plan after (OQ-163)', async () => {
    const start = t.clock.now();
    const day = 86_400_000;
    try {
      const address = email('pl14');
      const s = await t.signIn(address, { plan: 'free' });
      expect((await me(s.cookie)).plan).toBe('free');
      const end = new Date(start.getTime() + 2 * day);
      expect(await cliAt(start, 'grant', address, 'ultra', '--days', '2')).toEqual({
        status: 0,
        out: `${address} now has ultra until ${end.toISOString()}`,
        err: '',
      });
      expect((await me(s.cookie)).plan).toBe('ultra');
      expect((await cliAt(start, 'list')).out).toContain(
        `${address}\tultra\tcli\tuntil ${end.toISOString()}\n`,
      );
      expect((await cliAt(start, 'grant', address, 'ultra', '--days', '2')).out).toBe(
        `${address} already has ultra until ${end.toISOString()}`,
      );
      const audit = await t.database.pool.query<{ meta: unknown }>(
        "select meta from audit_log where target_type = 'plan' and target_id = $1 order by id",
        [address],
      );
      expect(audit.rows.map((r) => r.meta)).toEqual([{ plan: 'ultra', until: end.toISOString() }]);

      // On a subscription, a better plan until a date, then the subscription's plan again.
      const sub = await actor(t, 'pl14-sub', { plan: 'free' });
      await t.database.pool.query(
        "insert into billing (user_id, paddle_customer_id, subscription_id, status) values ($1, 'ctm_pl14', 'sub_pl14', 'active')",
        [sub.userId],
      );
      const subAddress = (await me(sub.cookie)).user.email;
      expect((await me(sub.cookie)).plan).toBe('pro');
      const until = new Date(start.getTime() + day).toISOString().slice(0, 10);
      const untilEnd = new Date(Date.parse(`${until}T00:00:00Z`) + day);
      expect((await cliAt(start, 'grant', subAddress, 'max', '--until', until)).out).toBe(
        `${subAddress} now has max until ${untilEnd.toISOString()}`,
      );
      expect((await me(sub.cookie)).plan).toBe('max');

      // The ends pass: each account is on its own plan again, and the list says the grant ended.
      t.clock.set(new Date(Math.max(end.getTime(), untilEnd.getTime()) + 1));
      expect((await me(s.cookie)).plan).toBe('free');
      expect((await me(sub.cookie)).plan).toBe('pro');
      expect((await cliAt(t.clock.now(), 'list')).out).toContain(
        `${address}\tultra\tcli\tuntil ${end.toISOString()}, ended`,
      );
      t.clock.set(start);

      // Never over a grant for good, which the address would lose when the end came.
      const keeper = email('pl14-keep');
      await cli('grant', keeper, 'pro');
      const refused = await cliAt(start, 'grant', keeper, 'ultra', '--days', '30');
      expect(refused.status).toBe(1);
      expect(refused.err).toContain('has a plan for good');
      expect((await cli('list')).out).toContain(`${keeper}\tpro\tcli\n`);
      // A grant for good replaces one with an end.
      expect((await cli('grant', address, 'pro')).out).toBe(`${address} now has pro`);
      expect((await me(s.cookie)).plan).toBe('pro');

      for (const argv of [
        ['grant', address, 'max', '--days'],
        ['grant', address, 'max', '--days', '0'],
        ['grant', address, 'max', '--days', '3651'],
        ['grant', address, 'max', '--days', '1.5'],
        ['grant', address, 'max', '--until', '2020-01-01'],
        ['grant', address, 'max', '--until', '2099-02-30'],
        ['grant', address, 'max', '--until', '1 Jan 2099'],
        ['grant', address, 'max', '--weeks', '2'],
        ['grant', address, 'max', '--days', '3', '--until', '2099-01-01'],
        ['grant', address, 'max', '--days', '3', '4'],
      ])
        expect((await cliAt(start, ...argv)).status, argv.join(' ')).toBe(2);
      expect((await me(s.cookie)).plan).toBe('pro');
    } finally {
      t.clock.set(start);
    }
  });

  it('TC-PL-006 deleting an account removes its grant and the grant audit rows', async () => {
    const address = email('pl6');
    await cli('grant', address, 'pro');
    const s = await t.signIn(address, { plan: 'pro' });
    expectStatus(
      await t.request('DELETE', '/v1/me', { cookie: s.cookie, body: { confirm: address } }),
      204,
    );
    expect((await cli('list')).out).not.toContain(address);
    const audit = await t.database.pool.query<{ n: number }>(
      "select count(*)::int as n from audit_log where target_type = 'plan' and target_id = $1",
      [address],
    );
    expect(audit.rows[0]?.n).toBe(0);
  });
});
