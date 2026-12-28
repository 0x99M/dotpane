// TEST-PLAN §3.31 (DK), SEC-36: the operator desk against real Postgres and Redis. Who gets in
// (the list, the session, a one-time code), what everyone else is told (nothing), and that a
// decision made at the desk is the command's decision, written to the log with who made it.
import { base32Decode, totpCode, totpStep } from '@dotpane/crypto';
import {
  DeskDecisionSchema,
  DeskLogSchema,
  DeskStateSchema,
  DeskWallPaneSchema,
  DeskWallQueueSchema,
} from '@dotpane/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, email, type TestApi } from '../testing/harness.ts';
import { actor, expectStatus, manifestText } from '../testing/resources.ts';

const OPERATOR = email('desk-operator');
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const key = base32Decode(SECRET) ?? Buffer.alloc(0);

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi({ env: { OPERATORS: `${OPERATOR}:${SECRET}` } });
});
afterAll(async () => {
  await t.close();
});

/** The code the operator's authenticator shows now, or `steps` 30-second steps from now. */
const codeNow = (steps = 0) => totpCode(key, totpStep(t.clock.now().getTime()) + steps);
const call = (cookie: string, method: string, path: string, body?: unknown) =>
  t.request(method, `/v1/desk${path}`, { cookie, ...(body === undefined ? {} : { body }) });
const READS = ['/wall', '/market', '/reports', '/log'];
const RANDOM = '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b';
/** What a route that isn't there says: its status and its code, and nothing about the desk. */
const missing = (res: { statusCode: number; json: () => unknown }) => ({
  status: res.statusCode,
  code: (res.json() as { code?: unknown }).code,
});

describe('the operator desk (SEC-36)', () => {
  it('TC-DK-004 for anyone who is not an operator the desk is not there: every route answers as a route that does not exist', async () => {
    const user = await t.signIn(email('desk-user'));
    const nothing = missing(await t.request('GET', '/v1/no-such-route', { cookie: user.cookie }));
    expect(nothing).toEqual({ status: 404, code: 'NOT_FOUND' });
    for (const path of ['', ...READS, `/wall/${RANDOM}`, `/market/${RANDOM}/versions/1`])
      expect(missing(await call(user.cookie, 'GET', path)), path).toEqual(nothing);
    for (const [path, body] of [
      ['/unlock', { code: codeNow() }],
      ['/lock', undefined],
      ['/wall/redraw', undefined],
      [`/wall/${RANDOM}/approve`, undefined],
      [`/wall/${RANDOM}/reject`, { note: 'x' }],
      [`/wall/${RANDOM}/remove`, { note: 'x' }],
      [`/market/${RANDOM}/approve`, { version: 1 }],
      [`/market/${RANDOM}/remove`, undefined],
      [`/market/${RANDOM}/block`, undefined],
    ] as const)
      expect(missing(await call(user.cookie, 'POST', path, body)), path).toEqual(nothing);
    // A right code from someone who is not on the list opened nothing, and nothing was logged.
    const { rows } = await t.database.pool.query(
      "select 1 from audit_log where action like 'desk.%' and user_id = $1",
      [user.userId],
    );
    expect(rows).toEqual([]);
    // Without a session it is refused like every route that needs one.
    expect((await t.request('GET', '/v1/desk')).statusCode).toBe(401);
  });

  it('TC-DK-005 an operator’s desk is shut until a code from their authenticator; a code works once, for that session only, and only five may be tried', async () => {
    const first = await t.signIn(OPERATOR);
    const state = async (cookie: string) =>
      DeskStateSchema.parse(expectStatus(await call(cookie, 'GET', ''), 200));
    expect(await state(first.cookie)).toEqual({ unlocked: false, until: null });
    // Shut: the operator is told so, and reads nothing.
    for (const path of READS) expect((await call(first.cookie, 'GET', path)).statusCode).toBe(404);

    // A wrong code (twice), and one that is two steps old: refused, and written down.
    const wrong = codeNow() === '000000' ? '000001' : '000000';
    for (const code of [wrong, codeNow(-2), wrong])
      expect((await call(first.cookie, 'POST', '/unlock', { code })).statusCode).toBe(403);
    expect((await call(first.cookie, 'POST', '/unlock', { code: '12345' })).statusCode).toBe(400);
    expect((await state(first.cookie)).unlocked).toBe(false);

    const code = codeNow();
    const opened = DeskStateSchema.parse(
      expectStatus(await call(first.cookie, 'POST', '/unlock', { code }), 200),
    );
    expect(opened.unlocked).toBe(true);
    expect(new Date(opened.until ?? 0).getTime() - t.clock.now().getTime()).toBe(30 * 60_000);
    for (const path of READS) expectStatus(await call(first.cookie, 'GET', path), 200);
    // The operator was told by email, with no code and no secret in it.
    const mail = t.memoryMailer.to(OPERATOR).at(-1);
    expect(mail?.subject).toBe('The operator desk was opened');
    expect(`${mail?.text ?? ''}${mail?.html ?? ''}`).not.toContain(code);
    expect(`${mail?.text ?? ''}${mail?.html ?? ''}`).not.toContain(SECRET);

    // Another session of the same operator is still shut, and the code that was used opens nothing.
    const second = await t.signIn(OPERATOR);
    expect((await state(second.cookie)).unlocked).toBe(false);
    expect((await call(second.cookie, 'POST', '/unlock', { code })).statusCode).toBe(403);
    // That was the fifth try in the quarter hour (a malformed code is no try): the next is
    // refused whatever the code.
    const locked = await call(second.cookie, 'POST', '/unlock', { code: codeNow(1) });
    expect(locked.statusCode).toBe(429);
    expect((await state(second.cookie)).unlocked).toBe(false);

    // Lock now: shut again, for that session.
    expect(
      DeskStateSchema.parse(expectStatus(await call(first.cookie, 'POST', '/lock'), 200)),
    ).toEqual({ unlocked: false, until: null });
    expect((await call(first.cookie, 'GET', '/wall')).statusCode).toBe(404);

    const { rows } = await t.database.pool.query<{ action: string; n: string }>(
      "select action, count(*)::text as n from audit_log where action like 'desk.%' and user_id = $1 group by action order by action",
      [first.userId],
    );
    expect(rows).toEqual([
      { action: 'desk.refused', n: '4' },
      { action: 'desk.unlock', n: '1' },
    ]);
  });

  it('TC-DK-006 a decision at the desk is the command’s decision: the pane, its owner’s email, and a line in the log that says who', async () => {
    const owner = await actor(t, 'desk-owner');
    const pane = await owner.pane({ manifest: manifestText({ secrets: {}, network: [] }) });
    const about = {
      paneId: pane.id,
      name: 'Pipekin',
      by: 'Pipekin',
      tagline: '',
      link: 'https://pipekin.example',
      categories: ['saas'],
    };
    expectStatus(await owner.call('PUT', '/v1/wall/mine', about), 200);
    const sent = expectStatus<{ entry: { id: string } }>(
      await owner.call('POST', '/v1/wall/mine/send'),
      200,
    );
    const id = sent.entry.id;

    // A later quarter hour than TC-DK-005's tries, and so a later code.
    t.clock.advance(20 * 60_000);
    const operator = await t.signIn(OPERATOR);
    expectStatus(await call(operator.cookie, 'POST', '/unlock', { code: codeNow() }), 200);

    const queue = DeskWallQueueSchema.parse(
      expectStatus(await call(operator.cookie, 'GET', '/wall'), 200),
    );
    expect(queue.panes.map((p) => [p.id, p.name, p.publicNow])).toContainEqual([
      id,
      'Pipekin',
      'no',
    ]);
    const read = DeskWallPaneSchema.parse(
      expectStatus(await call(operator.cookie, 'GET', `/wall/${id}`), 200),
    );
    expect(read.pending?.link).toBe('https://pipekin.example');
    // The owner's address is never shown whole.
    expect(read.account).toMatch(/^.•••@e2e\.dotpane\.test$/);

    const decide = async (path: string, body?: unknown) =>
      DeskDecisionSchema.parse(
        expectStatus(await call(operator.cookie, 'POST', `/wall/${id}/${path}`, body), 200),
      );
    // A note is needed to send it back.
    expect((await call(operator.cookie, 'POST', `/wall/${id}/reject`, {})).statusCode).toBe(400);
    expect(await decide('reject', { note: 'The link is dead.' })).toEqual({
      done: true,
      emailed: true,
    });
    // Nothing waits now: the same decision again does nothing, and says so.
    expect(await decide('approve')).toEqual({ done: false, emailed: false });
    expectStatus(await owner.call('POST', '/v1/wall/mine/send'), 200);
    expect(await decide('approve')).toEqual({ done: true, emailed: true });
    expect(await decide('remove', { note: 'Reported, and it was so.' })).toEqual({
      done: true,
      emailed: true,
    });

    const log = DeskLogSchema.parse(expectStatus(await call(operator.cookie, 'GET', '/log'), 200));
    expect(log.entries.filter((e) => e.target === id).map((e) => [e.action, e.by, e.note])).toEqual(
      [
        ['wall.remove', 'desk', 'Reported, and it was so.'],
        ['wall.approve', 'desk', null],
        ['wall.reject', 'desk', 'The link is dead.'],
      ],
    );
    const { rows } = await t.database.pool.query<{ user_id: string }>(
      "select distinct user_id from audit_log where target_id = $1 and action like 'wall.%'",
      [id],
    );
    expect(rows).toEqual([{ user_id: operator.userId }]);
  });
});

describe('with no operator list (SEC-36)', () => {
  it('TC-DK-009 there is no desk at all, also for the address that would be its operator', async () => {
    const bare = await createTestApi();
    try {
      const session = await bare.signIn(OPERATOR);
      for (const path of ['', '/wall', '/log'])
        expect(
          (await bare.request('GET', `/v1/desk${path}`, { cookie: session.cookie })).statusCode,
        ).toBe(404);
      expect(
        (
          await bare.request('POST', '/v1/desk/unlock', {
            cookie: session.cookie,
            body: { code: '000000' },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await bare.close();
    }
  });
});
