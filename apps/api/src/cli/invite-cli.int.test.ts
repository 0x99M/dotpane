// TEST-PLAN §3.5 TC-AU-028: the invite CLI (FR-01.6, OQ-33).
import { authRepository } from '@dotpane/db';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, email, linkToken, type TestApi } from '../testing/harness.ts';
import { runInviteCli } from './invite-cli.ts';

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
  const code = await runInviteCli(argv, t.database.db, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function auditFor(address: string) {
  const r = await t.database.pool.query<{ action: string }>(
    "select action from audit_log where target_type = 'invite' and target_id = $1 order by id",
    [address],
  );
  return r.rows.map((row) => row.action);
}

describe('invite CLI', () => {
  it('TC-AU-028 add is idempotent, list shows it, remove works, bad input exits non-zero', async () => {
    const bob = email('bob');
    expect(await cli('add', bob.toUpperCase())).toEqual({
      code: 0,
      out: `invited ${bob}`,
      err: '',
    });
    expect(await cli('add', bob)).toEqual({ code: 0, out: `${bob} was already invited`, err: '' });
    const listed = await cli('list');
    expect(listed.code).toBe(0);
    expect(listed.out).toContain(`${bob}\tunused`);
    expect(await cli('remove', bob)).toEqual({
      code: 0,
      out: `removed invite for ${bob}`,
      err: '',
    });
    expect(await cli('remove', bob)).toEqual({ code: 0, out: `${bob} had no invite`, err: '' });
    expect(await auditFor(bob)).toEqual(['invite.add', 'invite.remove']);

    for (const argv of [
      ['add', 'not-an-email'],
      ['add'],
      ['remove', ''],
      ['add', bob, 'extra'],
      ['frobnicate'],
      [],
      ['list', 'x'],
    ]) {
      const r = await cli(...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.err).not.toBe('');
    }
  });

  it("removing an invite after the account exists doesn't lock the user out (OQ-33)", async () => {
    const alice = email('alice');
    await cli('add', alice);
    await t.signIn(alice);
    await cli('remove', alice);
    await t.request('POST', '/v1/auth/magic-link', { body: { email: alice } });
    await t.api.magicLinks.settled();
    const sent = t.memoryMailer.to(alice)[0];
    expect(sent).toBeDefined();
    const res = await t.openLink(sent === undefined ? '' : linkToken(sent));
    expect(res.statusCode).toBe(200);
    expect((await authRepository(t.database.db).invites.list()).map((i) => i.email)).not.toContain(
      alice,
    );
  });

  it('the bin runs on plain Node against DATABASE_URL', () => {
    const bin = fileURLToPath(new URL('./invite.ts', import.meta.url));
    const run = (env: Record<string, string>, ...args: string[]) =>
      spawnSync(process.execPath, ['--conditions=@dotpane/source', bin, ...args], {
        env: { PATH: process.env['PATH'] ?? '', ...env },
        encoding: 'utf8',
        timeout: 60_000,
      });
    const listed = run({ DATABASE_URL: t.database.url }, 'list');
    expect(listed.status).toBe(0);
    expect(listed.stdout).toMatch(/invite\(s\)/);
    const missing = run({}, 'list');
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('DATABASE_URL is required');
  });
});
