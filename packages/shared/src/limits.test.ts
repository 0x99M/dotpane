import { describe, expect, it } from 'vitest';

import {
  betterPlan,
  DEFAULT_LIMITS,
  LIMIT_DEFINITIONS,
  LimitConfigError,
  FREE_LIMITS,
  hasMaxFeatures,
  limitsForPlan,
  loadLimits,
  MAX_FACTORS,
} from './limits.ts';

describe('limits (PRD §5, TDD §14)', () => {
  it('defaults match PRD §5', () => {
    expect(DEFAULT_LIMITS).toMatchObject({
      canvasesPerUser: 20,
      instancesPerCanvas: 40,
      panesPerUser: 100,
      codeBytesPerVersion: 262_144,
      manifestBytes: 16_384,
      secretsPerUser: 50,
      secretValueBytes: 8192,
      hostsPerSecret: 10,
      storageBytesPerInstance: 262_144,
      storageValueBytes: 65_536,
      storageKeysPerInstance: 100,
      proxyPerMinute: 60,
      proxyInflight: 10,
      proxyMonthly: 100_000,
      proxyTimeoutMs: 10_000,
      proxyMaxResponseBytes: 2_097_152,
      proxyMaxRequestBytes: 262_144,
      minRefreshSeconds: 15,
      magicLinksPerHour: 5,
      signUpEmailsPerDay: 500,
      versionsPerHour: 60,
      mcpTokensPerUser: 10,
      mcpCallsPerMinute: 60,
      mcpCallsPerDay: 2000,
    });
  });

  it('every limit has a distinct env variable', () => {
    const envs = Object.values(LIMIT_DEFINITIONS).map((d) => d.env);
    expect(new Set(envs).size).toBe(envs.length);
  });

  it('reads overrides and ignores unset or empty variables', () => {
    const limits = loadLimits({
      LIMIT_PROXY_PER_MINUTE: '5',
      MIN_REFRESH_SECONDS: ' 1 ',
      LIMIT_CANVASES: '',
    });
    expect(limits.proxyPerMinute).toBe(5);
    expect(limits.minRefreshSeconds).toBe(1);
    expect(limits.canvasesPerUser).toBe(20);
  });

  it.each(['abc', '0', '-1', '1.5', '1e3', '99999999999999999999'])(
    'rejects %j without echoing the value',
    (value) => {
      let error: unknown;
      try {
        loadLimits({ LIMIT_PROXY_INFLIGHT: value });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(LimitConfigError);
      expect((error as LimitConfigError).variable).toBe('LIMIT_PROXY_INFLIGHT');
      expect((error as Error).message).not.toContain(value);
    },
  );
});

describe('TC-PL-009 plan limits (FR-12.7)', () => {
  it('Pro is the configured limits; Free is smaller and Max larger', () => {
    expect(limitsForPlan('pro', DEFAULT_LIMITS)).toBe(DEFAULT_LIMITS);
    expect(limitsForPlan('free', DEFAULT_LIMITS)).toMatchObject({
      canvasesPerUser: 1,
      instancesPerCanvas: 6,
      panesPerUser: 6,
      secretsPerUser: 2,
      proxyPerMinute: 10,
      proxyInflight: 3,
      proxyMonthly: 3000,
      minRefreshSeconds: 300,
      // Limits that aren't the plan's stay as configured.
      codeBytesPerVersion: DEFAULT_LIMITS.codeBytesPerVersion,
      mcpCallsPerDay: DEFAULT_LIMITS.mcpCallsPerDay,
    });
    expect(limitsForPlan('max', DEFAULT_LIMITS)).toMatchObject({
      canvasesPerUser: 50,
      instancesPerCanvas: 40,
      panesPerUser: 300,
      secretsPerUser: 100,
      proxyPerMinute: 120,
      proxyInflight: 20,
      proxyMonthly: 300_000,
      minRefreshSeconds: 15,
    });
  });

  it('a smaller configured limit bounds Free; Max follows the configured limits', () => {
    const tight = loadLimits({ LIMIT_PROXY_MONTHLY: '1000', MIN_REFRESH_SECONDS: '600' });
    expect(limitsForPlan('free', tight).proxyMonthly).toBe(1000);
    expect(limitsForPlan('free', tight).minRefreshSeconds).toBe(600);
    const custom = loadLimits({ LIMIT_PANES: '2', LIMIT_CANVASES: '1', LIMIT_PROXY_MONTHLY: '10' });
    expect(limitsForPlan('max', custom)).toMatchObject({
      panesPerUser: 6,
      canvasesPerUser: 2,
      proxyMonthly: 30,
    });
  });

  it('Free is never above Pro and Max never below it', () => {
    for (const name of Object.keys(FREE_LIMITS) as (keyof typeof FREE_LIMITS)[]) {
      const free = limitsForPlan('free', DEFAULT_LIMITS)[name];
      const pro = limitsForPlan('pro', DEFAULT_LIMITS)[name];
      const max = limitsForPlan('max', DEFAULT_LIMITS)[name];
      const ultra = limitsForPlan('ultra', DEFAULT_LIMITS)[name];
      // A larger minimum refresh is the smaller allowance.
      const ordered =
        name === 'minRefreshSeconds'
          ? [free >= pro, pro >= max, max >= ultra]
          : [free <= pro, pro <= max, max <= ultra];
      expect(ordered, name).toEqual([true, true, true]);
      expect(MAX_FACTORS[name]).toBeGreaterThanOrEqual(1);
    }
  });

  it('Ultra is about twice Max, and its refresh is the shortest (FR-12.8)', () => {
    expect(limitsForPlan('ultra', DEFAULT_LIMITS)).toMatchObject({
      canvasesPerUser: 100,
      instancesPerCanvas: 40,
      panesPerUser: 600,
      secretsPerUser: 200,
      proxyPerMinute: 240,
      proxyInflight: 40,
      proxyMonthly: 600_000,
      minRefreshSeconds: 5,
    });
    expect(limitsForPlan('ultra', loadLimits({ MIN_REFRESH_SECONDS: '1' })).minRefreshSeconds).toBe(
      1,
    );
    expect(['free', 'pro', 'max', 'ultra'].map((p) => hasMaxFeatures(p as never))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  it('the better of two plans', () => {
    expect(betterPlan('free', 'pro')).toBe('pro');
    expect(betterPlan('max', 'pro')).toBe('max');
    expect(betterPlan('max', 'ultra')).toBe('ultra');
    expect(betterPlan('free', 'free')).toBe('free');
  });
});
