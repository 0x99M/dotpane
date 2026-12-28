// LR-01 (FR-01.7): the operator switches an account off and on again, and ends one link.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, email, linkToken, type TestApi } from '../testing/harness.ts';
import { actor, expectStatus } from '../testing/resources.ts';
import { runAccountCli } from './account-cli.ts';

let t: TestApi;
beforeAll(async () => {
  t = await createTestApi();
});
afterAll(async () => {
  await t.close();
});

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runAccountCli(argv, t.database.db, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('switching an account off (LR-01)', () => {
  it('TC-AU-042 off: no sign-in, sessions end, links stop; on again: it all works; one link ends alone', async () => {
    const a = await actor(t, 'ac-off');
    const { rows } = await t.database.pool.query<{ email: string }>(
      'select email from users where id = $1',
      [a.userId],
    );
    const address = rows[0]?.email ?? '';
    const canvas = await a.canvas();
    const link = expectStatus<{ share: { url: string } }>(
      await a.call('POST', `/v1/canvases/${canvas.id}/share`, { blur: true }),
      201,
    );
    const token = link.share.url.split('/v/')[1] ?? '';
    expect((await t.request('GET', `/v1/shares/${token}`)).statusCode).toBe(200);

    expect((await cli('disable', address)).code).toBe(0);
    // The session ends, a link names no canvas, and no sign-in email goes out.
    expect((await a.call('GET', '/v1/me')).statusCode).toBe(401);
    expect((await t.request('GET', `/v1/shares/${token}`)).statusCode).toBe(404);
    const before = t.memoryMailer.to(address).length;
    expect(
      (await t.request('POST', '/v1/auth/magic-link', { body: { email: address } })).statusCode,
    ).toBe(202);
    await t.api.magicLinks.settled();
    expect(t.memoryMailer.to(address)).toHaveLength(before);
    const { rows: audit } = await t.database.pool.query<{ action: string }>(
      "select action from audit_log where user_id = $1 and action like 'account.%'",
      [a.userId],
    );
    expect(audit.map((r) => r.action)).toEqual(['account.disable']);

    // On again: a link email, a session, the link.
    expect((await cli('enable', address)).code).toBe(0);
    await t.request('POST', '/v1/auth/magic-link', { body: { email: address } });
    await t.api.magicLinks.settled();
    const sent = t.memoryMailer.to(address).at(-1);
    expect((await t.openLink(sent === undefined ? '' : linkToken(sent))).statusCode).toBe(200);
    expect((await t.request('GET', `/v1/shares/${token}`)).statusCode).toBe(200);

    // One link ended by its id; the account is untouched.
    const { rows: shares } = await t.database.pool.query<{ id: string }>(
      'select id from canvas_shares where canvas_id = $1',
      [canvas.id],
    );
    expect((await cli('stop-link', shares[0]?.id ?? '')).code).toBe(0);
    expect((await t.request('GET', `/v1/shares/${token}`)).statusCode).toBe(404);
    expect((await a.call('GET', '/v1/me')).statusCode).toBe(401); // its session ended earlier

    // Bad input.
    expect((await cli('disable', 'not-an-email')).code).toBe(2);
    expect((await cli('disable', email('nobody'))).code).toBe(1);
    expect((await cli('stop-link', 'x')).code).toBe(2);
    expect((await cli('wat', 'x')).code).toBe(2);
  });

  it('TC-AU-042 an account switched off underneath a live session and an unused link: neither works', async () => {
    // The CLI ends both itself; this is the check behind it, for a row changed any other way.
    const address = email('ac-under');
    await t.invite(address);
    await t.request('POST', '/v1/auth/magic-link', { body: { email: address } });
    await t.api.magicLinks.settled();
    const sent = t.memoryMailer.to(address).at(-1);
    if (sent === undefined) throw new Error('no link');
    const { cookie } = await t.signIn(address);
    expect((await t.request('GET', '/v1/me', { cookie })).statusCode).toBe(200);

    await t.database.pool.query('update users set disabled_at = now() where email = $1', [address]);
    expect((await t.request('GET', '/v1/me', { cookie })).statusCode).toBe(401);
    const res = await t.openLink(linkToken(sent));
    expect(expectStatus<{ code: string }>(res, 400).code).toBe('MAGIC_LINK_INVALID');
  });
});
