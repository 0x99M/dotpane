// Invite friends, the parts without a database (FR-16.7, FR-16.8): moving a Paddle payment, the
// job's configuration, reading the invite cookie, and masking addresses.
import type { Db } from '@dotpane/db';
import { describe, expect, it } from 'vitest';

import { recordInvite, referralCode } from '../auth/sign-in.ts';
import { addCalendarMonth, PaddleClient, PaddleError } from '../billing/paddle-client.ts';
import { ConfigError, JOB_MAX_TIMEOUT_MS, loadReferralsConfig } from '../config/env.ts';
import { createLogger } from '../logging/logger.ts';
import { paddleTestEnv } from '../testing/fake-paddle.ts';
import { LogCapture } from '../testing/log-capture.ts';
import { maskEmail, newReferralCode } from './invites.service.ts';

const BILLING = loadReferralsConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://x@localhost/db',
  ...paddleTestEnv(),
}).billing;

function fakeFetch(answers: [number, unknown][]) {
  const seen: { method: string; url: string; body: unknown }[] = [];
  const impl = (input: string | URL | Request, init?: RequestInit) => {
    seen.push({
      method: init?.method ?? 'GET',
      url: input as string,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const next = answers.shift();
    if (next === undefined) return Promise.reject(new TypeError('fetch failed'));
    return Promise.resolve(new Response(JSON.stringify(next[1]), { status: next[0] }));
  };
  const fetchImpl: typeof fetch = impl;
  return { seen, fetch: fetchImpl };
}

describe('a free month at Paddle (FR-16.8)', () => {
  it('TC-RF-013 nextBill reads the next payment and its period; moveNextBill moves it, unbilled', async () => {
    if (BILLING === undefined) throw new Error('no billing');
    const f = fakeFetch([
      [
        200,
        {
          data: {
            id: 'sub_01x',
            status: 'active',
            next_billed_at: '2027-01-31T10:00:00.52Z',
            current_billing_period: {
              starts_at: '2026-12-31T10:00:00Z',
              ends_at: '2027-01-31T10:00:00Z',
            },
          },
        },
      ],
      [200, { data: { id: 'sub_01x' } }],
    ]);
    const client = new PaddleClient(BILLING, { fetch: f.fetch });
    const next = await client.nextBill('sub_01x');
    expect(next).toEqual({
      at: new Date('2027-01-31T10:00:00.520Z'),
      periodStartsAt: new Date('2026-12-31T10:00:00.000Z'),
    });
    await client.moveNextBill('sub_01x', addCalendarMonth(next.at));
    expect(f.seen).toEqual([
      {
        method: 'GET',
        url: 'https://sandbox-api.paddle.com/subscriptions/sub_01x',
        body: undefined,
      },
      {
        method: 'PATCH',
        url: 'https://sandbox-api.paddle.com/subscriptions/sub_01x',
        body: { next_billed_at: '2027-02-28T10:00:00.520Z', proration_billing_mode: 'do_not_bill' },
      },
    ]);
    // No period in the answer: the period start is unknown, not an error.
    const noPeriod = new PaddleClient(BILLING, {
      fetch: fakeFetch([
        [200, { data: { status: 'trialing', next_billed_at: '2027-01-01T00:00:00Z' } }],
      ]).fetch,
    });
    expect(await noPeriod.nextBill('sub_01x')).toEqual({
      at: new Date('2027-01-01T00:00:00Z'),
      periodStartsAt: null,
    });

    // Not billable: past due, paused, set to end (no next payment); an odd date; an odd answer.
    for (const data of [
      { id: 'sub_01x', status: 'past_due', next_billed_at: '2027-01-01T00:00:00Z' },
      { id: 'sub_01x', status: 'paused', next_billed_at: null },
      { id: 'sub_01x', status: 'active', next_billed_at: null },
    ]) {
      const refused = await new PaddleClient(BILLING, { fetch: fakeFetch([[200, { data }]]).fetch })
        .nextBill('sub_01x')
        .catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(PaddleError);
      expect((refused as PaddleError).code).toBe('not_billable');
    }
    for (const data of [
      { status: 'trialing', next_billed_at: 'soon' },
      {
        status: 'active',
        next_billed_at: '2027-01-01T00:00:00Z',
        current_billing_period: { starts_at: 'last month' },
      },
    ]) {
      const odd = new PaddleClient(BILLING, { fetch: fakeFetch([[200, { data }]]).fetch });
      await expect(odd.nextBill('sub_01x')).rejects.toMatchObject({
        code: 'unexpected_response',
      });
    }
    const noId = new PaddleClient(BILLING, { fetch: fakeFetch([[200, { data: {} }]]).fetch });
    await expect(
      noId.moveNextBill('sub_01x', new Date('2027-02-01T00:00:00Z')),
    ).rejects.toMatchObject({ code: 'unexpected_response' });
    // Paddle's own refusal comes through with its code, and never the key.
    const declined = new PaddleClient(BILLING, {
      fetch: fakeFetch([[400, { error: { code: 'subscription_locked_pending_changes' } }]]).fetch,
    });
    const error = await declined
      .moveNextBill('sub_01x', new Date('2027-02-01T00:00:00Z'))
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'subscription_locked_pending_changes' });
    expect(String(error)).not.toContain(BILLING.apiKey);
  });

  it('a calendar month later keeps the day, or the month’s last day', () => {
    const iso = (s: string) => addCalendarMonth(new Date(s)).toISOString();
    expect(iso('2026-11-18T04:30:00.000Z')).toBe('2026-12-18T04:30:00.000Z');
    expect(iso('2026-12-31T00:00:00.000Z')).toBe('2027-01-31T00:00:00.000Z');
    expect(iso('2027-01-31T00:00:00.000Z')).toBe('2027-02-28T00:00:00.000Z');
    expect(iso('2028-01-30T00:00:00.000Z')).toBe('2028-02-29T00:00:00.000Z');
    expect(iso('2027-03-31T23:59:59.000Z')).toBe('2027-04-30T23:59:59.000Z');
  });
});

describe('the referrals job’s configuration', () => {
  it('TC-RF-014 needs the database; PADDLE_* all or none; never echoes a value', () => {
    const base = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:pw@db.internal/dotpane' };
    expect(loadReferralsConfig(base)).toEqual({
      databaseUrl: base.DATABASE_URL,
      logLevel: 'info',
      timeoutMs: JOB_MAX_TIMEOUT_MS,
      billing: undefined,
    });
    expect(
      loadReferralsConfig({
        ...base,
        ...paddleTestEnv(),
        JOB_TIMEOUT_MS: '5000',
        LOG_LEVEL: 'warn',
      }),
    ).toMatchObject({ timeoutMs: 5000, logLevel: 'warn', billing: { environment: 'sandbox' } });
    const messages: string[] = [];
    const problems = (env: Record<string, string | undefined>) => {
      try {
        loadReferralsConfig(env);
        return [];
      } catch (e) {
        if (!(e instanceof ConfigError)) throw e;
        messages.push(e.message);
        return e.problems;
      }
    };
    expect(problems({ NODE_ENV: 'production' })).toEqual(['DATABASE_URL is required']);
    expect(problems({ ...base, DATABASE_URL: 'mysql://u:pw@x/db' })).toEqual([
      'DATABASE_URL is invalid',
    ]);
    expect(problems({ ...base, JOB_TIMEOUT_MS: String(JOB_MAX_TIMEOUT_MS + 1) })).toEqual([
      'JOB_TIMEOUT_MS is invalid',
    ]);
    expect(problems({ ...base, ...paddleTestEnv(), PADDLE_PRICE_YEARLY: undefined })).toEqual([
      'PADDLE_* variables must be set together; missing: PADDLE_PRICE_YEARLY',
    ]);
    expect(messages).toHaveLength(4);
    for (const m of messages) {
      expect(m).not.toContain('pw');
      expect(m).not.toContain('apikey');
    }
  });
});

describe('the invite cookie and the Invite page’s addresses', () => {
  it('reads only a well-formed code, and a failure to record never reaches the sign-in', async () => {
    expect(referralCode(new Map([['dp_ref', 'abcd1234']]))).toBe('abcd1234');
    for (const bad of ['ABCD1234', 'abcd123', 'abcd12345', 'abcd-234', ''])
      expect(referralCode(new Map([['dp_ref', bad]])), bad).toBeUndefined();
    expect(referralCode(new Map())).toBeUndefined();

    const logs = new LogCapture();
    const failing = {
      select: () => {
        throw new Error('database said: secret-ish detail');
      },
    } as unknown as Db;
    await expect(
      recordInvite(failing, createLogger('info', logs), 'u', 'abcd1234'),
    ).resolves.toBeUndefined();
    expect(logs.text()).toContain('referral not recorded');
    expect(logs.text()).not.toContain('secret-ish');
    await expect(
      recordInvite(failing, createLogger('info', logs), 'u', undefined),
    ).resolves.toBeUndefined();
  });

  it('masks addresses to their first letter and domain; codes are 8 of [a-z0-9]', () => {
    expect(maskEmail('ada@example.com')).toBe('a•••@example.com');
    expect(maskEmail('é@exämple.de')).toBe('é•••@exämple.de');
    expect(maskEmail('nobody')).toBe('n•••@');
    const codes = new Set(Array.from({ length: 200 }, newReferralCode));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[a-z0-9]{8}$/);
  });
});
