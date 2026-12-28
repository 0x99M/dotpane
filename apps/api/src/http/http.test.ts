import {
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { KmsUnavailableError } from '@dotpane/crypto';
import { RepositoryConflict } from '@dotpane/db';
import { ProblemSchema } from '@dotpane/shared';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import { clientIp } from './client-ip.ts';
import { parseCookies, serializeCookie } from './cookies.ts';
import { csrfAllowed } from './csrf.ts';
import { IdPipe, StorageKeyPipe, VersionNumberPipe, currentUser } from './params.ts';
import { AppError, toProblem } from './problem.ts';
import { requestId } from './request-id.ts';
import { MAX_JSON_DEPTH, ZodPipe, jsonInputProblem } from './zod-pipe.ts';

describe('cookies', () => {
  it('parses the first value of each name', () => {
    const c = parseCookies('a=1; __Host-dp_session=abc; a=2;=x; junk; b= 3 ');
    expect(c.get('a')).toBe('1');
    expect(c.get('__Host-dp_session')).toBe('abc');
    expect(c.get('b')).toBe('3');
    expect(c.has('junk')).toBe(false);
    expect(parseCookies(undefined).size).toBe(0);
  });

  it('serializes with the exact SEC-12 attributes', () => {
    expect(serializeCookie('__Host-dp_session', 'tok', { maxAgeSeconds: 2592000 })).toBe(
      '__Host-dp_session=tok; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax',
    );
    expect(serializeCookie('x', '', { maxAgeSeconds: 0, domain: 'dotpane.com' })).toBe(
      'x=; Path=/; Max-Age=0; Domain=dotpane.com; HttpOnly; Secure; SameSite=Lax',
    );
  });
});

describe('clientIp (OQ-08)', () => {
  it('uses the direct peer when no hops are trusted or the peer is public', () => {
    expect(clientIp('10.1.2.3', '1.1.1.1', 0)).toBe('10.1.2.3');
    expect(clientIp('8.8.8.8', '1.1.1.1', 1)).toBe('8.8.8.8');
    expect(clientIp(undefined, '1.1.1.1', 1)).toBeNull();
    expect(clientIp('not-an-ip', '1.1.1.1', 1)).toBeNull();
  });

  it('takes the entry our trusted proxies appended, ignoring client-supplied ones', () => {
    expect(clientIp('10.0.0.5', '6.6.6.6, 203.0.113.9', 1)).toBe('203.0.113.9');
    expect(clientIp('127.0.0.1', ['6.6.6.6', '203.0.113.9, 10.0.0.2'], 2)).toBe('203.0.113.9');
    expect(clientIp('::1', '2001:db8::1', 1)).toBe('2001:db8::1');
    expect(clientIp('fd12::1', '2001:db8::1', 1)).toBe('2001:db8::1');
  });

  it('falls back to the peer when the header is missing, short or malformed', () => {
    expect(clientIp('10.0.0.5', undefined, 1)).toBe('10.0.0.5');
    expect(clientIp('10.0.0.5', '203.0.113.9', 2)).toBe('10.0.0.5');
    expect(clientIp('10.0.0.5', 'garbage', 1)).toBe('10.0.0.5');
    expect(clientIp('10.0.0.5', ' , ', 1)).toBe('10.0.0.5');
  });
});

describe('csrfAllowed (SEC-13)', () => {
  const origin = 'https://app.dotpane.com';
  const ok = {
    'content-type': 'application/json; charset=utf-8',
    'x-dotpane-client': 'web',
    origin,
  };
  it('lets safe methods through and requires all three conditions otherwise', () => {
    expect(csrfAllowed('GET', {}, origin)).toBe(true);
    expect(csrfAllowed('head', {}, origin)).toBe(true);
    expect(csrfAllowed('POST', ok, origin)).toBe(true);
    expect(csrfAllowed('DELETE', { ...ok, 'content-type': 'Application/JSON' }, origin)).toBe(true);
    expect(csrfAllowed('OPTIONS', {}, origin)).toBe(false);
    expect(csrfAllowed('POST', { ...ok, 'x-dotpane-client': undefined }, origin)).toBe(false);
    expect(csrfAllowed('POST', { ...ok, 'x-dotpane-client': 'pane' }, origin)).toBe(false);
    expect(csrfAllowed('POST', { ...ok, origin: 'https://evil.example' }, origin)).toBe(false);
    expect(csrfAllowed('POST', { ...ok, origin: undefined }, origin)).toBe(false);
    expect(csrfAllowed('POST', { ...ok, 'content-type': 'text/plain' }, origin)).toBe(false);
    expect(csrfAllowed('POST', { ...ok, 'content-type': undefined }, origin)).toBe(false);
    expect(csrfAllowed('POST', { ...ok, 'content-type': 'application/jsonp' }, origin)).toBe(false);
    expect(csrfAllowed('PUT', { ...ok, origin: ['a', 'b'] }, origin)).toBe(false);
  });
});

describe('requestId', () => {
  it('accepts safe ids and replaces anything else', () => {
    expect(requestId('abc-123_x.y:z')).toBe('abc-123_x.y:z');
    for (const bad of [undefined, '', 'a b', 'x'.repeat(129), '<script>', ['a']]) {
      const id = requestId(bad);
      expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    }
  });
});

describe('toProblem (RFC 9457)', () => {
  it('renders AppError with detail, errors and headers', () => {
    const p = toProblem(
      new AppError(429, 'RATE_LIMITED', 'slow down', {
        headers: { 'retry-after': '5' },
        errors: [{ path: 'a', message: 'b' }],
      }),
      'req1',
    );
    expect(p).toEqual({
      status: 429,
      headers: { 'retry-after': '5' },
      unexpected: false,
      body: {
        type: 'https://dotpane.com/problems/rate-limited',
        title: 'Too many requests',
        status: 429,
        code: 'RATE_LIMITED',
        detail: 'slow down',
        requestId: 'req1',
        errors: [{ path: 'a', message: 'b' }],
      },
    });
    // A code without a title falls back to the code itself.
    expect(toProblem(new AppError(504, 'PROXY_TIMEOUT'), 'r').body.title).toBe('PROXY_TIMEOUT');
  });

  it('maps framework errors without echoing their messages', () => {
    expect(toProblem(new NotFoundException('Cannot GET /secret?x=1'), 'r').body).toEqual({
      type: 'https://dotpane.com/problems/not-found',
      title: 'Not found',
      status: 404,
      code: 'NOT_FOUND',
      requestId: 'r',
    });
    expect(toProblem(new BadRequestException('dp_test'), 'r').body.code).toBe('VALIDATION_FAILED');
    const fst = Object.assign(new Error('Body is not valid JSON but content-type is set to json'), {
      statusCode: 400,
      code: 'FST_ERR_CTP_INVALID_JSON_BODY',
    });
    expect(toProblem(fst, 'r').body).not.toHaveProperty('detail');
    expect(toProblem(fst, 'r').status).toBe(400);
    const route404 = Object.assign(new Error('x'), { statusCode: 404, code: 'FST_ERR_NOT_FOUND' });
    expect(toProblem(route404, 'r').body.code).toBe('NOT_FOUND');
  });

  it('turns anything unexpected into a bare 500', () => {
    for (const e of [
      new Error('connection to 10.0.0.1 failed: dp_test_secret_value_7f3a9c2e'),
      new InternalServerErrorException('boom'),
      Object.assign(new Error('x'), { statusCode: 400, code: 'ECONNRESET' }),
      Object.assign(new Error('x'), { statusCode: 503, code: 'FST_ERR_X' }),
      'string',
      null,
    ]) {
      const p = toProblem(e, 'r');
      expect(p.status).toBe(500);
      expect(p.unexpected).toBe(true);
      expect(p.body).toEqual({
        type: 'https://dotpane.com/problems/internal',
        title: 'Internal error',
        status: 500,
        code: 'INTERNAL',
        requestId: 'r',
      });
    }
  });
});

describe('JSON input guard (every ZodPipe body)', () => {
  it('refuses NUL characters in values and keys, and nesting deeper than 64', () => {
    expect(jsonInputProblem({ a: ['ok', { b: 1 }], c: null })).toBeNull();
    expect(jsonInputProblem({ a: ['x\u0000'] })).toMatch(/NUL/);
    expect(jsonInputProblem({ ['k\u0000']: 1 })).toMatch(/NUL/);
    let deep: unknown = 1;
    for (let i = 0; i < MAX_JSON_DEPTH; i += 1) deep = [deep];
    expect(jsonInputProblem(deep)).toBeNull();
    expect(jsonInputProblem([deep])).toMatch(/nested deeper than 64/);
    // Far deeper than any recursive parser could survive: still answered, iteratively.
    let huge: unknown = 1;
    for (let i = 0; i < 200_000; i += 1) huge = [huge];
    expect(jsonInputProblem(huge)).toMatch(/nested/);
  });

  it('ZodPipe reports the guard before the schema', () => {
    const pipe = new ZodPipe(z.strictObject({ name: z.string() }));
    expect(pipe.transform({ name: 'a' })).toEqual({ name: 'a' });
    expect(() => pipe.transform({ name: 'a\u0000' })).toThrow(
      expect.objectContaining({ status: 400, code: 'VALIDATION_FAILED' }) as Error,
    );
    expect(() => pipe.transform({ name: 1 })).toThrow(
      expect.objectContaining({ errors: [expect.objectContaining({ path: 'name' })] }) as Error,
    );
  });
});

describe('path parameters (SEC-11: malformed is "not found")', () => {
  it('IdPipe accepts UUIDs (lowercased) and turns anything else into 404', () => {
    const pipe = new IdPipe();
    expect(pipe.transform('0190A3C4-5B6D-7E8F-9A0B-1C2D3E4F5A6B')).toBe(
      '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b',
    );
    for (const bad of ['', 'abc', ':id', '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6', undefined])
      expect(() => pipe.transform(bad)).toThrow(
        expect.objectContaining({ status: 404, code: 'NOT_FOUND' }) as Error,
      );
  });

  it('VersionNumberPipe accepts positive integers only', () => {
    const pipe = new VersionNumberPipe();
    expect(pipe.transform('12')).toBe(12);
    for (const bad of ['0', '01', '-1', '1.5', '1e3', '9999999999', undefined])
      expect(() => pipe.transform(bad)).toThrow(expect.objectContaining({ status: 404 }) as Error);
  });

  it('StorageKeyPipe allows 1–128 characters without NUL', () => {
    const pipe = new StorageKeyPipe();
    expect(pipe.transform('k'.repeat(128))).toBe('k'.repeat(128));
    expect(pipe.transform('a b/ü')).toBe('a b/ü');
    for (const bad of ['', 'k'.repeat(129), 'a\u0000', undefined])
      expect(() => pipe.transform(bad)).toThrow(expect.objectContaining({ status: 400 }) as Error);
  });

  it('currentUser requires the guard to have authenticated the request', () => {
    expect(() => currentUser({} as never)).toThrow(
      expect.objectContaining({ status: 401 }) as Error,
    );
  });
});

describe('repository conflicts and problem extensions', () => {
  it('maps each RepositoryConflict to its 409 code', () => {
    expect(toProblem(new RepositoryConflict('limit_reached'), 'r').body).toMatchObject({
      status: 409,
      code: 'LIMIT_REACHED',
    });
    expect(toProblem(new RepositoryConflict('layout_conflict'), 'r').body.code).toBe(
      'LAYOUT_CONFLICT',
    );
    expect(toProblem(new RepositoryConflict('layout_invalid'), 'r').body.code).toBe(
      'LAYOUT_INVALID',
    );
  });

  it('carries the PANE_IN_USE canvas list', () => {
    const canvases = [{ id: '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b', name: 'Home' }];
    const p = toProblem(new AppError(409, 'PANE_IN_USE', 'in use', { canvases }), 'r');
    expect(ProblemSchema.parse(p.body)).toMatchObject({ code: 'PANE_IN_USE', canvases });
  });
});

describe('vault problems', () => {
  it('KMS_UNAVAILABLE is a logged 503 that names nothing about the key service', () => {
    const p = toProblem(new KmsUnavailableError('connect ECONNREFUSED infisical:8080'), 'r');
    expect(p).toMatchObject({ status: 503, unexpected: true, body: { code: 'KMS_UNAVAILABLE' } });
    expect(JSON.stringify(p.body)).not.toContain('infisical');
  });

  it('carries the SECRET_IN_USE usages', () => {
    const usages = [
      { paneName: 'Zen', canvasId: '0190a3c4-5b6d-7e8f-9a0b-1c2d3e4f5a6b', canvasName: 'Home' },
    ];
    const p = toProblem(new AppError(409, 'SECRET_IN_USE', 'in use', { usages }), 'r');
    expect(ProblemSchema.parse(p.body)).toMatchObject({ code: 'SECRET_IN_USE', usages });
  });
});
