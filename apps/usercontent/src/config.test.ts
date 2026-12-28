import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig, registrableDomain } from './config.ts';

const base = {
  NODE_ENV: 'development',
  APP_ORIGIN: 'http://localhost:3000',
  USERCONTENT_ORIGIN: 'http://localhost:4100',
};

function problems(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadConfig(env);
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  return [];
}

describe('usercontent config', () => {
  it('defaults the port and log level', () => {
    expect(loadConfig(base)).toEqual({
      nodeEnv: 'development',
      port: 4100,
      logLevel: 'info',
      appOrigin: 'http://localhost:3000',
      usercontentOrigin: 'http://localhost:4100',
    });
    expect(loadConfig({ ...base, NODE_ENV: 'test', PORT: '0' })).toMatchObject({
      port: 0,
      logLevel: 'silent',
    });
    expect(loadConfig({ ...base, LOG_LEVEL: 'debug', PORT: '' })).toMatchObject({
      port: 4100,
      logLevel: 'debug',
    });
  });

  it('the public site is optional, an origin, and never the usercontent origin (OQ-147)', () => {
    expect(loadConfig(base).siteOrigin).toBeUndefined();
    expect(loadConfig({ ...base, SITE_ORIGIN: '' }).siteOrigin).toBeUndefined();
    expect(loadConfig({ ...base, SITE_ORIGIN: 'http://localhost:4330' }).siteOrigin).toBe(
      'http://localhost:4330',
    );
    expect(problems({ ...base, SITE_ORIGIN: 'https://dotpane.com/wall' })).toEqual([
      'SITE_ORIGIN is invalid',
    ]);
    expect(problems({ ...base, SITE_ORIGIN: 'http://localhost:4100' })).toEqual([
      'SITE_ORIGIN must differ from USERCONTENT_ORIGIN',
    ]);
    const production = {
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.dotpane.com',
      USERCONTENT_ORIGIN: 'https://dotpane-usercontent.com',
    };
    expect(loadConfig({ ...production, SITE_ORIGIN: 'https://dotpane.com' }).siteOrigin).toBe(
      'https://dotpane.com',
    );
    for (const site of ['http://dotpane.com', 'https://x.dotpane-usercontent.com'])
      expect(problems({ ...production, SITE_ORIGIN: site }), site).toEqual([
        'SITE_ORIGIN must be https and a different registrable domain from USERCONTENT_ORIGIN (SEC-08)',
      ]);
  });

  it('names missing and invalid variables without their values', () => {
    expect(problems({ NODE_ENV: 'development' })).toEqual([
      'APP_ORIGIN is required',
      'USERCONTENT_ORIGIN is required',
    ]);
    const bad = problems({
      ...base,
      APP_ORIGIN: 'https://app.dotpane.com/path',
      USERCONTENT_ORIGIN: 'ftp://x.example.org',
      PORT: '70000',
    });
    expect([...bad].sort()).toEqual([
      'APP_ORIGIN is invalid',
      'PORT is invalid',
      'USERCONTENT_ORIGIN is invalid',
    ]);
    expect(bad.join()).not.toContain('dotpane.com');
    for (const origin of [
      'not a url',
      'https://u:p@x.example.org',
      'https://x.example.org/',
      'https://x.example.org?q',
    ])
      expect(problems({ ...base, APP_ORIGIN: origin })).toEqual(['APP_ORIGIN is invalid']);
  });

  it('registrableDomain is the eTLD+1, and undefined for IPs and localhost', () => {
    expect(registrableDomain('https://app.dotpane.com')).toBe('dotpane.com');
    expect(registrableDomain('https://x.y.dotpane-usercontent.com')).toBe(
      'dotpane-usercontent.com',
    );
    expect(registrableDomain('https://a.github.io')).toBe('a.github.io'); // private suffix
    expect(registrableDomain('http://localhost:3000')).toBeUndefined();
    expect(registrableDomain('http://127.0.0.1:3000')).toBeUndefined();
  });
});
