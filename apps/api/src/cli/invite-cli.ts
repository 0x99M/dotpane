// `pnpm --filter api invite add <email> | remove <email> | list` (FR-01.6, TDD §12, TC-AU-028).
// Invites only gate account creation; removing one leaves an existing account alone (OQ-33).
import { authRepository, type Db } from '@dotpane/db';
import * as z from 'zod';

const USAGE = 'usage: invite add <email> | invite remove <email> | invite list';

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

function email(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const value = raw.trim().toLowerCase();
  return z.email().max(254).safeParse(value).success ? value : undefined;
}

/** Returns the process exit code. */
export async function runInviteCli(argv: readonly string[], db: Db, io: CliIo): Promise<number> {
  const [command, arg, ...rest] = argv;
  const repo = authRepository(db);
  if (command === 'list' && arg === undefined) {
    const invites = await repo.invites.list();
    for (const i of invites)
      io.out(`${i.email}\t${i.usedAt === null ? 'unused' : `used ${i.usedAt.toISOString()}`}`);
    io.out(`${String(invites.length)} invite(s)`);
    return 0;
  }
  if ((command === 'add' || command === 'remove') && rest.length === 0) {
    const address = email(arg);
    if (address === undefined) {
      io.err('invite: not a valid email address');
      return 2;
    }
    const changed =
      command === 'add'
        ? await repo.invites.add(address, 'cli')
        : await repo.invites.remove(address);
    if (changed)
      await repo.audit.record({
        userId: null,
        action: command === 'add' ? 'invite.add' : 'invite.remove',
        targetType: 'invite',
        targetId: address,
      });
    io.out(
      command === 'add'
        ? changed
          ? `invited ${address}`
          : `${address} was already invited`
        : changed
          ? `removed invite for ${address}`
          : `${address} had no invite`,
    );
    return 0;
  }
  io.err(USAGE);
  return 2;
}
