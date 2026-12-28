// `pnpm --filter api billing sync <email>` (LR-36): repairs a plan after a lost Paddle
// notification. Reads the customer's subscriptions from Paddle as they are now and stores each
// Dotpane one with the webhook's own rules (older states never win, a second live subscription
// never replaces the first, LR-18), so a missed cancellation or payment is caught up. Prints
// subscription ids, statuses and outcomes; never the key.
import { applySubscriptionUpdate, authRepository, type Db, getBilling } from '@dotpane/db';
import * as z from 'zod';

import { type PaddleApi, PaddleError } from '../billing/paddle-client.ts';
import {
  planOfPrice,
  type Subscription,
  SubscriptionSchema,
  subscriptionUpdate,
  Timestamp,
} from '../billing/subscription.ts';
import type { BillingConfig } from '../config/env.ts';
import type { CliIo } from './invite-cli.ts';

const USAGE = 'usage: billing sync <email>';

const Current = SubscriptionSchema.extend({ updated_at: Timestamp });
type Current = Subscription & { updated_at: string };

export interface BillingCliDeps {
  db: Db;
  paddle: Pick<PaddleApi, 'customerSubscriptions'> | undefined;
  billing: BillingConfig | undefined;
}

/** Returns the process exit code. */
export async function runBillingCli(
  argv: readonly string[],
  deps: BillingCliDeps,
  io: CliIo,
): Promise<number> {
  const [command, arg, ...rest] = argv;
  if (command !== 'sync' || arg === undefined || rest.length > 0) {
    io.err(USAGE);
    return 2;
  }
  const email = z.email().max(254).safeParse(arg.trim().toLowerCase());
  if (!email.success) {
    io.err('billing: not an email address');
    return 2;
  }
  const { db, paddle, billing } = deps;
  if (paddle === undefined || billing === undefined) {
    io.err('billing: the PADDLE_* settings are required');
    return 2;
  }
  const repo = authRepository(db);
  const user = await repo.users.byEmail(email.data);
  if (user === undefined) {
    io.out(`${email.data} has no account`);
    return 1;
  }
  const stored = await getBilling(db, user.id);
  if (stored === undefined) {
    io.out(`${email.data} has no Paddle customer: nothing to sync`);
    return 1;
  }

  let raw: unknown[];
  try {
    raw = await paddle.customerSubscriptions(stored.paddleCustomerId);
  } catch (e) {
    io.err(`billing: Paddle call failed (${e instanceof PaddleError ? e.code : 'error'})`);
    return 1;
  }
  const subs: Current[] = [];
  let unreadable = 0;
  for (const entity of raw) {
    const parsed = Current.safeParse(entity);
    if (!parsed.success) unreadable += 1;
    // Another product's subscription on the same Paddle customer is never Dotpane's plan.
    else if (
      parsed.data.customer_id === stored.paddleCustomerId &&
      (parsed.data.id === stored.subscriptionId ||
        planOfPrice(parsed.data.items[0]?.price?.id ?? null, billing) !== null)
    )
      subs.push(parsed.data);
  }
  // The stored subscription first, so its cancellation lands before a newer one can replace it;
  // then the others, oldest change first.
  subs.sort((a, b) =>
    a.id === stored.subscriptionId
      ? -1
      : b.id === stored.subscriptionId
        ? 1
        : Date.parse(a.updated_at) - Date.parse(b.updated_at),
  );

  let applied = 0;
  for (const s of subs) {
    const outcome = await applySubscriptionUpdate(
      db,
      subscriptionUpdate(s, new Date(s.updated_at), billing),
    );
    if (outcome === 'applied') applied += 1;
    const plan = planOfPrice(s.items[0]?.price?.id ?? null, billing) ?? 'unknown price';
    io.out(
      `${s.id}\t${s.status}\t${plan}\t${outcome}${
        outcome === 'second_subscription' ? ' (a second live subscription: refund it by hand)' : ''
      }`,
    );
  }
  if (subs.length === 0) io.out('Paddle has no Dotpane subscription for this customer');
  if (unreadable > 0)
    io.err(`billing: ${String(unreadable)} subscription(s) Paddle sent were unreadable`);
  const after = await getBilling(db, user.id);
  io.out(`stored: ${after?.subscriptionId ?? 'no subscription'} ${after?.status ?? ''}`.trimEnd());
  await repo.audit.record({
    userId: user.id,
    action: 'billing.sync',
    meta: { by: 'cli', subscriptions: subs.length, applied },
  });
  return 0;
}
