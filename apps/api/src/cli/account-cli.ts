// `pnpm --filter api account disable|enable <email> | stop-link <link id>` (LR-01, FR-01.7): the
// owner switches off an account that abuses Dotpane, without deleting it, or ends one link.
// A switched-off account can't sign in; its sessions end now, its tokens and OAuth grants at
// their next call; its links and shares aren't served and its listings leave the Marketplace.
// Its logs and audit rows are kept.
import { authRepository, type Db, setAccountDisabled, stopLink } from '@dotpane/db';
import * as z from 'zod';

import type { CliIo } from './invite-cli.ts';

const USAGE = 'usage: account disable <email> | account enable <email> | account stop-link <id>';

/** Returns the process exit code. */
export async function runAccountCli(argv: readonly string[], db: Db, io: CliIo): Promise<number> {
  const [command, arg, ...rest] = argv;
  if (rest.length > 0 || arg === undefined) {
    io.err(USAGE);
    return 2;
  }
  if (command === 'disable' || command === 'enable') {
    const email = z.email().safeParse(arg.trim().toLowerCase());
    if (!email.success) {
      io.err('account: not an email address');
      return 2;
    }
    const done = await setAccountDisabled(db, email.data, command === 'disable');
    if (done === undefined) {
      io.out(`${email.data} has no account`);
      return 1;
    }
    await authRepository(db).audit.record({
      userId: done.userId,
      action: command === 'disable' ? 'account.disable' : 'account.enable',
      meta: { by: 'cli' },
    });
    io.out(`${command === 'disable' ? 'switched off' : 'switched on'} ${email.data}`);
    return 0;
  }
  if (command === 'stop-link') {
    const id = z.uuid().safeParse(arg);
    if (!id.success) {
      io.err('account: not a link id');
      return 2;
    }
    const stopped = await stopLink(db, id.data);
    io.out(stopped ? `ended link ${id.data}` : `${id.data} isn't a link`);
    return stopped ? 0 : 1;
  }
  io.err(USAGE);
  return 2;
}
