// `pnpm --filter api plan grant <email> pro|max|ultra [--days N | --until YYYY-MM-DD] | revoke <email>
// | list` (FR-12.7). A grant gives an address a plan without a subscription, before or after it has
// an account; a subscription's plan, when better, still wins. Revoking returns the address to its
// subscription's plan or Free. A grant without an end is permanent, and makes a grant that would
// end by itself (FR-16.8) permanent too. With `--days` or `--until` it ends by itself (OQ-163):
// after that the address is on its subscription's plan or Free again, as after a revoke. One with
// an end never replaces a permanent grant, which the address would then lose.
import { authRepository, type Db } from '@dotpane/db';
import * as z from 'zod';

import type { CliIo } from './invite-cli.ts';

const USAGE =
  'usage: plan grant <email> pro|max|ultra [--days N | --until YYYY-MM-DD] | plan revoke <email> | plan list';

const DAY_MS = 86_400_000;
const MAX_DAYS = 3650;

/**
 * OQ-163: when a grant ends. `--days N` ends N × 24 hours from now; `--until 2027-01-08` runs
 * through that day and ends at 00:00 UTC the day after. Null: no end. Undefined: not valid, or
 * not in the future.
 */
export function grantEnd(options: readonly string[], now: Date): Date | null | undefined {
  if (options.length === 0) return null;
  const [flag, value, ...more] = options;
  if (value === undefined || more.length > 0) return undefined;
  let end: Date;
  if (flag === '--days') {
    if (!/^[1-9][0-9]{0,3}$/.test(value) || Number(value) > MAX_DAYS) return undefined;
    end = new Date(now.getTime() + Number(value) * DAY_MS);
  } else if (flag === '--until') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (m === null) return undefined;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const day = new Date(Date.UTC(y, mo - 1, d));
    if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d)
      return undefined;
    end = new Date(day.getTime() + DAY_MS);
  } else return undefined;
  if (end <= now || end.getTime() > now.getTime() + (MAX_DAYS + 1) * DAY_MS) return undefined;
  return end;
}

function email(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const value = raw.trim().toLowerCase();
  return z.email().max(254).safeParse(value).success ? value : undefined;
}

/** Returns the process exit code. */
export async function runPlanCli(
  argv: readonly string[],
  db: Db,
  io: CliIo,
  now: Date = new Date(),
): Promise<number> {
  const [command, arg, plan, ...rest] = argv;
  const repo = authRepository(db);
  if (command === 'list' && arg === undefined) {
    const grants = await repo.planGrants.list();
    for (const g of grants) {
      // A free month from inviting friends (FR-16.8) and a CLI grant with an end (OQ-163) end
      // by themselves; the end is shown, and one already past says so.
      const ended = g.expiresAt !== null && g.expiresAt <= now ? ', ended' : '';
      const until = g.expiresAt === null ? '' : `\tuntil ${g.expiresAt.toISOString()}${ended}`;
      io.out(`${g.email}\t${g.plan}\t${g.grantedBy ?? ''}${until}`);
    }
    io.out(`${String(grants.length)} grant(s)`);
    return 0;
  }
  const end = command === 'grant' ? grantEnd(rest, now) : undefined;
  if (command === 'grant' && end === undefined) {
    io.err('plan: --days takes 1 to 3650; --until takes a date (YYYY-MM-DD) in the future');
    io.err(USAGE);
    return 2;
  }
  const grant =
    command === 'grant' &&
    (plan === 'pro' || plan === 'max' || plan === 'ultra') &&
    end !== undefined;
  const revoke = command === 'revoke' && plan === undefined;
  if (grant || revoke) {
    const address = email(arg);
    if (address === undefined) {
      io.err('plan: not a valid email address');
      return 2;
    }
    if (grant) {
      const changed = await repo.planGrants.set(address, plan, 'cli', end);
      if (changed === 'permanent') {
        io.err(
          `plan: ${address} has a plan for good; a grant with an end would take it away when it ` +
            'ends. Revoke it first, or grant without --days or --until',
        );
        return 1;
      }
      if (changed !== 'same')
        await repo.audit.record({
          userId: null,
          action: 'plan.grant',
          targetType: 'plan',
          targetId: address,
          meta: end === null ? { plan } : { plan, until: end.toISOString() },
        });
      const what = end === null ? plan : `${plan} until ${end.toISOString()}`;
      io.out(changed === 'same' ? `${address} already has ${what}` : `${address} now has ${what}`);
      return 0;
    }
    const removed = await repo.planGrants.remove(address);
    if (removed)
      await repo.audit.record({
        userId: null,
        action: 'plan.revoke',
        targetType: 'plan',
        targetId: address,
      });
    io.out(removed ? `removed the plan given to ${address}` : `${address} had no plan given`);
    return 0;
  }
  io.err(USAGE);
  return 2;
}
