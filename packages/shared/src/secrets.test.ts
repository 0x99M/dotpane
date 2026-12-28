import { describe, expect, it } from 'vitest';

import { canonicalJson } from './canonical-json.ts';
import { isWeakSecret, looksLikeGoogleKeyFile, secretHint } from './secrets.ts';

describe('secret hints and weakness (FR-08.2, OQ-13)', () => {
  it.each([
    ['abc1234', '••••', true],
    ['a'.repeat(15), '••••', false],
    ['abcdefghijklmnop', 'abcd…mnop', false],
    ['dp_test_secret_value_7f3a9c2e', 'dp_t…9c2e', false],
    ['🔑🔑🔑🔑-middle-🗝🗝🗝🗝', '🔑🔑🔑🔑…🗝🗝🗝🗝', false],
  ])('%j → hint %j, weak=%s', (value, hint, weak) => {
    expect(secretHint(value)).toBe(hint);
    expect(isWeakSecret(value)).toBe(weak);
  });
});

describe('TC-PN-031 a Google key file among the keys (FR-07.10, SEC-34)', () => {
  const file = JSON.stringify(
    {
      type: 'service_account',
      project_id: 'example-project',
      private_key: '-----BEGIN PRIVATE KEY-----\nnot a real key\n-----END PRIVATE KEY-----\n',
      client_email: 'reader@example-project.iam.gserviceaccount.com',
    },
    null,
    2,
  );

  it('TC-PN-031 is told from other keys, whole, on one line or cut short', () => {
    for (const value of [file, file.replaceAll('\n', ''), file.slice(0, 120), ` ${file}`])
      expect(looksLikeGoogleKeyFile(value), value.slice(0, 30)).toBe(true);
    for (const value of [
      'dp_test_secret_value_7f3a9c2e',
      '{"type":"service_account"}',
      '{"private_key":"x"}',
      '{"type":"authorized_user","private_key":"x"}',
      '',
    ])
      expect(looksLikeGoogleKeyFile(value), value).toBe(false);
  });

  it('TC-PN-031 its hint says what it is and shows none of it', () => {
    expect(secretHint(file)).toBe('Google key file');
    expect(isWeakSecret(file)).toBe(false);
  });
});

describe('canonicalJson', () => {
  it('sorts keys recursively and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}',
    );
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });
});
