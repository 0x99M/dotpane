import { describe, expect, it } from 'vitest';

import { paddleSignature } from '../testing/fake-paddle.ts';
import { verifyPaddleSignature } from './signature.ts';

const SECRET = 'pdl_ntfset_01test-secret-for-unit-tests';
const BODY = '{"event_id":"evt_1","event_type":"subscription.updated"}';
const NOW = new Date('2026-11-14T12:00:00Z');

const verify = (header: string | undefined, body = BODY, now = NOW) =>
  verifyPaddleSignature(header, Buffer.from(body), SECRET, now, 300);

describe('Paddle webhook signature (SEC-13 exception, OQ-83)', () => {
  it('TC-BIL-001 accepts Paddle’s signature and rejects every alteration', () => {
    const good = paddleSignature(BODY, SECRET, NOW);
    expect(verify(good)).toBe(true);
    // Paddle's documented example shape, with spaces and upper-case hex tolerated.
    expect(
      verify(good.replace(';', '; ').toUpperCase().replace('TS=', 'ts=').replace('H1=', 'h1=')),
    ).toBe(true);

    expect(verify(undefined)).toBe(false);
    expect(verify('')).toBe(false);
    expect(verify(paddleSignature(BODY, `${SECRET}x`, NOW))).toBe(false);
    expect(verify(good, `${BODY} `)).toBe(false);
    expect(verify(good.replace(/h1=.*/, 'h1=00'))).toBe(false);
    expect(verify(good.replace(/;h1=.*/, ''))).toBe(false);
    expect(verify(good.replace(/^ts=\d+;/, ''))).toBe(false);
    expect(verify(`${good};ts=1`)).toBe(false);
    expect(verify(`ts=abc;${good.split(';')[1] ?? ''}`)).toBe(false);
    expect(verify('x'.repeat(2000))).toBe(false);
  });

  it('TC-BIL-001 timestamps outside five minutes either way are rejected', () => {
    const at = (offsetS: number) =>
      paddleSignature(BODY, SECRET, new Date(NOW.getTime() + offsetS * 1000));
    expect(verify(at(-299))).toBe(true);
    expect(verify(at(299))).toBe(true);
    expect(verify(at(-301))).toBe(false);
    expect(verify(at(301))).toBe(false);
  });

  it('TC-BIL-001 during a secret rotation any listed h1 may match', () => {
    const good = paddleSignature(BODY, SECRET, NOW);
    const [ts, h1] = good.split(';');
    expect(verify(`${ts ?? ''};h1=${'0'.repeat(64)};${h1 ?? ''}`)).toBe(true);
    expect(verify(`${ts ?? ''};h1=${'0'.repeat(64)};h1=${'1'.repeat(64)}`)).toBe(false);
  });

  it('TC-BIL-001 fields other than ts and h1 are ignored', () => {
    const good = paddleSignature(BODY, SECRET, NOW);
    const [ts, h1] = good.split(';');
    expect(verify(`${ts ?? ''};v2=${'0'.repeat(64)};${h1 ?? ''}`)).toBe(true);
    expect(verify(`${ts ?? ''};v2=${h1?.slice(3) ?? ''}`)).toBe(false);
  });
});
