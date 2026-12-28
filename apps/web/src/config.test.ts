// web environment (TDD §14): validated at start; problems name the variable, never its value.
import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from './config.ts';

const ENV = {
  NODE_ENV: 'production',
  APP_ORIGIN: 'https://app.dotpane.com',
  USERCONTENT_ORIGIN: 'https://dotpane-usercontent.com',
  API_INTERNAL_URL: 'http://api.railway.internal:4000',
};

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function problems(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe('loadConfig', () => {
  it('accepts a complete environment', () => {
    expect(loadConfig(ENV)).toEqual({
      nodeEnv: 'production',
      appOrigin: 'https://app.dotpane.com',
      usercontentOrigin: 'https://dotpane-usercontent.com',
      apiInternalUrl: 'http://api.railway.internal:4000',
      wallWindowMinPanes: 20,
    });
  });

  it('the public site and the wall window’s threshold are optional (OQ-147)', () => {
    expect(loadConfig(ENV).siteOrigin).toBeUndefined();
    expect(loadConfig({ ...ENV, SITE_ORIGIN: '', WALL_WINDOW_MIN_PANES: '' })).toMatchObject({
      wallWindowMinPanes: 20,
    });
    expect(
      loadConfig({ ...ENV, SITE_ORIGIN: 'https://dotpane.com', WALL_WINDOW_MIN_PANES: '12' }),
    ).toMatchObject({ siteOrigin: 'https://dotpane.com', wallWindowMinPanes: 12 });
    // An origin and nothing else; https in production; never the app or the pane runtime.
    expect(problems({ ...ENV, SITE_ORIGIN: 'https://dotpane.com/' })).toEqual([
      'SITE_ORIGIN is invalid',
    ]);
    for (const site of [
      'http://dotpane.com',
      'https://app.dotpane.com',
      'https://dotpane-usercontent.com',
    ])
      expect(problems({ ...ENV, SITE_ORIGIN: site }), site).toEqual([
        'SITE_ORIGIN must be https in production and differ from APP_ORIGIN and USERCONTENT_ORIGIN',
      ]);
    expect(
      loadConfig({
        ...ENV,
        NODE_ENV: 'development',
        APP_ORIGIN: 'http://localhost:3000',
        USERCONTENT_ORIGIN: 'http://localhost:4100',
        SITE_ORIGIN: 'http://localhost:4330',
      }).siteOrigin,
    ).toBe('http://localhost:4330');
    for (const bad of ['0', '-1', '1.5', 'many', '10001'])
      expect(problems({ ...ENV, WALL_WINDOW_MIN_PANES: bad }), bad).toEqual([
        'WALL_WINDOW_MIN_PANES is invalid',
      ]);
  });

  it('names each missing variable', () => {
    expect(problems({})).toEqual([
      'API_INTERNAL_URL is required',
      'APP_ORIGIN is required',
      'NODE_ENV is required',
      'USERCONTENT_ORIGIN is required',
    ]);
  });

  it('origins must be bare origins; values never appear in the message', () => {
    const secretish = 'https://user:hunter2@app.dotpane.com/path';
    const env = { ...ENV, APP_ORIGIN: secretish, API_INTERNAL_URL: 'ftp://x', NODE_ENV: 'prod' };
    expect(problems(env)).toEqual([
      'API_INTERNAL_URL is invalid',
      'APP_ORIGIN is invalid',
      'NODE_ENV is invalid',
    ]);
    const error = thrown(() => loadConfig(env));
    expect(error).toBeInstanceOf(ConfigError);
    expect(String(error)).not.toContain('hunter2');
    expect(problems({ ...ENV, USERCONTENT_ORIGIN: 'not a url' })).toEqual([
      'USERCONTENT_ORIGIN is invalid',
    ]);
  });

  it('the pane runtime must not share the app origin', () => {
    expect(problems({ ...ENV, USERCONTENT_ORIGIN: ENV.APP_ORIGIN })).toEqual([
      'USERCONTENT_ORIGIN must differ from APP_ORIGIN',
    ]);
  });
});
