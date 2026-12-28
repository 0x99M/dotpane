import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import { describe, expect, it } from 'vitest';

import { LogCapture } from '../testing/log-capture.ts';
import { createLogger, REDACT_PATHS } from './logger.ts';

describe('log redaction (TDD §17, SEC-03)', () => {
  it('TC-OBS-001 every TDD §17 path is redacted', () => {
    const capture = new LogCapture();
    const logger = createLogger('info', capture);
    logger.info(
      {
        req: {
          headers: {
            authorization: `Bearer ${TEST_SECRET}`,
            cookie: `__Host-dp_session=${TEST_SECRET}`,
          },
        },
        body: {
          value: TEST_SECRET,
          secret: TEST_SECRET,
          password: TEST_SECRET,
          token: TEST_SECRET,
        },
        request: { headers: { 'x-api-key': TEST_SECRET }, body: TEST_SECRET },
        res: { headers: { 'set-cookie': `__Host-dp_session=${TEST_SECRET}` } },
        value: TEST_SECRET,
        secret: TEST_SECRET,
        password: TEST_SECRET,
        token: TEST_SECRET,
      },
      'capture',
    );
    expect(capture.text()).not.toContain(TEST_SECRET);
    const [entry] = capture.entries();
    expect(entry).toMatchObject({
      body: {
        value: '[Redacted]',
        secret: '[Redacted]',
        password: '[Redacted]',
        token: '[Redacted]',
      },
      request: { headers: '[Redacted]', body: '[Redacted]' },
      value: '[Redacted]',
    });
    expect(REDACT_PATHS).toEqual(
      expect.arrayContaining([
        'req.headers.authorization',
        'req.headers.cookie',
        '*.value',
        '*.secret',
        '*.password',
        '*.token',
        'request.headers',
        'request.body',
        'res.headers["set-cookie"]',
      ]),
    );
  });

  it('request logs carry the path without the query string', () => {
    const capture = new LogCapture();
    const logger = createLogger('info', capture);
    logger.info({
      req: {
        id: 'r1',
        method: 'GET',
        url: `/v1/auth/magic-link/verify?token=${TEST_SECRET}`,
        headers: { cookie: 'x' },
      },
      res: { statusCode: 302, headers: { 'set-cookie': 'y' } },
    });
    const [entry] = capture.entries();
    expect(entry).toMatchObject({
      req: { id: 'r1', method: 'GET', path: '/v1/auth/magic-link/verify' },
      res: { statusCode: 302 },
    });
    expect(capture.text()).not.toContain(TEST_SECRET);
    expect(entry?.['req']).not.toHaveProperty('headers');
  });

  it('TC-OBS-006 a link’s token never reaches a request log (LR-28)', () => {
    const capture = new LogCapture();
    createLogger('info', capture).info({
      req: { id: 'r1', method: 'POST', url: `/v1/shares/${TEST_SECRET}/proxy?x=1` },
    });
    expect(capture.entries()[0]).toMatchObject({ req: { path: '/v1/shares/:token/proxy' } });
    expect(capture.text()).not.toContain(TEST_SECRET);
  });

  it('TC-OBS-007 a database error is logged by type and code, without the query or its values (LR-65)', () => {
    const capture = new LogCapture();
    const pgError = Object.assign(new Error(`duplicate key value (email)=(${TEST_SECRET})`), {
      name: 'DatabaseError',
      code: '23505',
      severity: 'ERROR',
      routine: '_bt_check_unique',
      detail: `Key (email)=(${TEST_SECRET}) already exists.`,
    });
    const wrapped = Object.assign(
      new Error(`Failed query: insert into users values ($1)\nparams: ${TEST_SECRET}`, {
        cause: pgError,
      }),
      { name: 'DrizzleQueryError', query: 'insert into users values ($1)', params: [TEST_SECRET] },
    );
    createLogger('info', capture).error({ err: wrapped }, 'request failed');
    expect(capture.entries()[0]?.['err']).toEqual({
      type: 'DrizzleQueryError',
      cause: { type: 'DatabaseError', code: '23505' },
    });
    expect(capture.text()).not.toContain(TEST_SECRET);
    // Other errors keep their message, for debugging.
    createLogger('info', capture).error({ err: new Error('egress refused') }, 'x');
    expect(capture.text()).toContain('egress refused');
  });
});
