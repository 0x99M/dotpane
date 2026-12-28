// TC-RT-026: DashResponse over text and base64 bodies.
import { describe, expect, it } from 'vitest';

import { bytesToBase64 } from './bytes.ts';
import { createResponse } from './response.ts';

const base = {
  status: 200,
  statusText: 'OK',
  headers: [] as [string, string][],
  bodyEncoding: 'text' as const,
  fromCache: false,
};

describe('DashResponse', () => {
  it('TC-RT-026 text body: text, json, arrayBuffer, headers and fromCache', async () => {
    const res = createResponse({
      ...base,
      headers: [
        ['Content-Type', 'application/json'],
        ['Set-Thing', 'a'],
        ['set-thing', 'b'],
      ],
      body: '{"n":1,"s":"é"}',
      fromCache: true,
    });
    expect(res.ok).toBe(true);
    expect(res.fromCache).toBe(true);
    expect(res.headers).toEqual({ 'content-type': 'application/json', 'set-thing': 'a, b' });
    expect(Object.isFrozen(res.headers)).toBe(true);
    await expect(res.text()).resolves.toBe('{"n":1,"s":"é"}');
    await expect(res.json()).resolves.toEqual({ n: 1, s: 'é' });
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes)).toBe('{"n":1,"s":"é"}');
  });

  it('TC-RT-026 base64 body: binary bytes are exact; text decodes UTF-8', async () => {
    const raw = new Uint8Array([0, 1, 2, 250, 255, 0x68, 0x69]);
    const res = createResponse({ ...base, body: bytesToBase64(raw), bodyEncoding: 'base64' });
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...raw]);
    const textual = createResponse({
      ...base,
      body: bytesToBase64(new TextEncoder().encode('héllo')),
      bodyEncoding: 'base64',
    });
    await expect(textual.text()).resolves.toBe('héllo');
  });

  it('TC-RT-026 json() on invalid JSON rejects with a SyntaxError', async () => {
    const res = createResponse({ ...base, body: 'not json' });
    await expect(res.json()).rejects.toBeInstanceOf(SyntaxError);
  });

  it('ok follows the status; a __proto__ header name stays an ordinary key', () => {
    expect(createResponse({ ...base, status: 299, body: '' }).ok).toBe(true);
    expect(createResponse({ ...base, status: 300, body: '' }).ok).toBe(false);
    const res = createResponse({ ...base, status: 500, body: '', headers: [['__proto__', 'x']] });
    expect(res.ok).toBe(false);
    expect(Object.getPrototypeOf(res.headers)).toBeNull();
    expect(res.headers['__proto__']).toBe('x');
  });
});
