import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig, parseTestUpstreams } from './config.ts';

const KEY = 'ab'.repeat(32);
const base = { NODE_ENV: 'test', EGRESS_SHARED_SECRET: KEY };

function problems(env: Record<string, string | undefined>, read?: (p: string) => string) {
  try {
    loadConfig(env, read);
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  return [];
}

describe('egress configuration', () => {
  it('applies defaults and orders the current secret first', () => {
    const cfg = loadConfig({ ...base, EGRESS_SHARED_SECRET_PREVIOUS: 'cd'.repeat(32) });
    expect(cfg.port).toBe(4200);
    expect(cfg.logLevel).toBe('info');
    expect(cfg.secrets.map((s) => s.toString('hex'))).toEqual([KEY, 'cd'.repeat(32)]);
    expect(cfg.testUpstreams.size).toBe(0);
    expect(cfg.testCaPem).toBeUndefined();
    expect(loadConfig({ ...base, EGRESS_SHARED_SECRET_PREVIOUS: '' }).secrets).toHaveLength(1);
  });

  it('reads the test switches in NODE_ENV=test', () => {
    const cfg = loadConfig(
      {
        ...base,
        PORT: '8080',
        EGRESS_TEST_ALLOW_HOSTS:
          'upstream.mock.dotpane.com=172.20.0.5:8443,v6.mock.dotpane.com=[::1]:443',
        EGRESS_TEST_CA_FILE: '/ca.pem',
      },
      (p) => `pem from ${p}`,
    );
    expect(cfg.port).toBe(8080);
    expect([...cfg.testUpstreams]).toEqual([
      ['upstream.mock.dotpane.com', { address: '172.20.0.5', port: 8443 }],
      ['v6.mock.dotpane.com', { address: '::1', port: 443 }],
    ]);
    expect(cfg.testCaPem).toBe('pem from /ca.pem');
  });

  it('SEC-10: test switches outside NODE_ENV=test are named, never echoed', () => {
    for (const NODE_ENV of ['production', 'development']) {
      const p = problems({
        ...base,
        NODE_ENV,
        EGRESS_TEST_ALLOW_HOSTS: 'upstream.mock.dotpane.com=10.9.8.7:1',
        EGRESS_TEST_CA_FILE: '/secret/path.pem',
      });
      expect(p).toEqual([
        'EGRESS_TEST_ALLOW_HOSTS is only allowed when NODE_ENV=test (SEC-10)',
        'EGRESS_TEST_CA_FILE is only allowed when NODE_ENV=test (SEC-10)',
      ]);
      expect(p.join()).not.toContain('10.9.8.7');
    }
  });

  it('reports malformed values by name', () => {
    expect(problems({ NODE_ENV: 'test' })).toEqual(['EGRESS_SHARED_SECRET is required']);
    expect(problems({ ...base, EGRESS_SHARED_SECRET: 'ab'.repeat(31) })).toEqual([
      'EGRESS_SHARED_SECRET is invalid',
    ]);
    expect(problems({ ...base, EGRESS_TEST_ALLOW_HOSTS: 'nope' })).toEqual([
      'EGRESS_TEST_ALLOW_HOSTS is invalid',
    ]);
    expect(
      problems({ ...base, EGRESS_TEST_CA_FILE: '/missing' }, () => {
        throw new Error('ENOENT');
      }),
    ).toEqual(['EGRESS_TEST_CA_FILE cannot be read']);
  });

  it('parses host=address:port lists strictly', () => {
    expect(parseTestUpstreams('a.b=1.2.3.4:1')?.get('a.b')).toEqual({
      address: '1.2.3.4',
      port: 1,
    });
    for (const bad of [
      'a.b=1.2.3.4',
      'a.b=1.2.3.4:0',
      'a.b=1.2.3.4:65536',
      'A.B=1.2.3.4:1',
      'a.b=::1:443',
      '',
    ])
      expect(parseTestUpstreams(bad), bad).toBeUndefined();
  });
});
