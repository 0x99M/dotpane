import { describe, expect, it } from 'vitest';

import {
  BASIC_PLACEHOLDER_RE,
  PLACEHOLDER_RE,
  findBasicPlaceholders,
  findGooglePlaceholders,
  findPlaceholders,
  GOOGLE_PLACEHOLDER_RE,
  GOOGLE_SCOPES,
  googleScopeUrl,
  hasBasicCandidate,
  hasGoogleCandidate,
  hasMalformedGooglePlaceholder,
  isGoogleApiHost,
  isGoogleScope,
  hasMalformedBasicPlaceholder,
  hasMalformedPlaceholder,
  placeholderNames,
} from './placeholders.ts';

const name64 = `A${'B'.repeat(63)}`;
const name65 = `A${'B'.repeat(64)}`;

describe('TC-PN-011 PLACEHOLDER_RE (TDD §8.2 step 6)', () => {
  it('TC-PN-011 is exactly the specified pattern', () => {
    expect(PLACEHOLDER_RE.source).toBe(String.raw`\{\{\s*secrets\.([A-Z][A-Z0-9_]{0,63})\s*\}\}`);
    expect(PLACEHOLDER_RE.flags).toBe('g');
  });

  it.each([
    ['{{secrets.TOKEN}}', ['TOKEN']],
    ['{{ secrets.TOKEN }}', ['TOKEN']],
    ['{{\tsecrets.TOKEN\n}}', ['TOKEN']],
    ['Bearer {{secrets.A_1}}', ['A_1']],
    [`{{secrets.${name64}}}`, [name64]],
    ['{{secrets.A}}{{secrets.B}}', ['A', 'B']],
    ['{{{secrets.A}}}', ['A']],
    ['{{secrets.A}} and {{secrets.A}}', ['A', 'A']],
  ])('TC-PN-011 matches %j', (text, names) => {
    expect(findPlaceholders(text).map((p) => p.name)).toEqual(names);
    expect(hasMalformedPlaceholder(text)).toBe(false);
  });

  it.each([
    '{{secrets.token}}',
    '{{secrets.Token}}',
    '{{ secrets.1ABC }}',
    '{{secrets.}}',
    '{{secrets.A-B}}',
    '{{secrets.TOKEN}',
    '{{secrets.TOKEN',
    `{{secrets.${name65}}}`,
    'ok {{secrets.A}} bad {{secrets.b}}',
  ])('TC-PN-011 treats %j as malformed (OQ-10)', (text) => {
    expect(hasMalformedPlaceholder(text)).toBe(true);
  });

  it.each(['', 'no placeholders', '{secrets.A}', '{{ env.A }}', '{{SECRETS.A}}', 'secrets.A'])(
    'TC-PN-011 ignores %j',
    (text) => {
      expect(findPlaceholders(text)).toEqual([]);
      expect(hasMalformedPlaceholder(text)).toBe(false);
    },
  );

  it('TC-PN-011 reports exact positions and is safe to call repeatedly (no shared lastIndex)', () => {
    const text = 'x{{ secrets.AB }}y';
    expect(findPlaceholders(text)).toEqual([{ name: 'AB', start: 1, end: 17 }]);
    expect(findPlaceholders(text)).toEqual([{ name: 'AB', start: 1, end: 17 }]);
    expect(placeholderNames('{{secrets.A}}{{secrets.A}}{{secrets.B}}')).toEqual(['A', 'B']);
  });
});

describe('TC-PN-015 BASIC_PLACEHOLDER_RE (FR-07.9)', () => {
  it('TC-PN-015 is exactly the specified pattern', () => {
    expect(BASIC_PLACEHOLDER_RE.source).toBe(
      String.raw`\{\{\s*basic:([A-Z][A-Z0-9_]{0,63}):([A-Z][A-Z0-9_]{0,63})\s*\}\}`,
    );
    expect(BASIC_PLACEHOLDER_RE.flags).toBe('g');
  });

  it.each([
    ['Basic {{basic:EMAIL:TOKEN}}', [['EMAIL', 'TOKEN']]],
    ['{{ basic:A_1:B2 }}', [['A_1', 'B2']]],
    [`{{basic:${name64}:A}}`, [[name64, 'A']]],
    [
      '{{basic:A:B}}{{basic:C:D}}',
      [
        ['A', 'B'],
        ['C', 'D'],
      ],
    ],
  ])('TC-PN-015 matches %j', (text, pairs) => {
    expect(findBasicPlaceholders(text).map((p) => [p.user, p.password])).toEqual(pairs);
    expect(hasMalformedBasicPlaceholder(text)).toBe(false);
    expect(hasBasicCandidate(text)).toBe(true);
  });

  it.each([
    '{{basic:email:TOKEN}}',
    '{{basic:A}}',
    '{{basic:A:}}',
    '{{basic:A:B:C}}',
    `{{basic:${name65}:A}}`,
    '{{basic:A:B}',
    '{{ basic: A:B }}',
  ])('TC-PN-015 flags %j as malformed', (text) => {
    expect(findBasicPlaceholders(text)).toEqual([]);
    expect(hasMalformedBasicPlaceholder(text)).toBe(true);
  });

  it('TC-PN-015 text with no Basic placeholder', () => {
    for (const text of ['Bearer {{secrets.A}}', 'basic:A:B', '{basic:A:B}'])
      expect([hasBasicCandidate(text), hasMalformedBasicPlaceholder(text)], text).toEqual([
        false,
        false,
      ]);
  });
});

describe('TC-PN-030 GOOGLE_PLACEHOLDER_RE (FR-07.10)', () => {
  it('TC-PN-030 is exactly the specified pattern, and the scopes only read', () => {
    expect(GOOGLE_PLACEHOLDER_RE.source).toBe(
      String.raw`\{\{\s*google:([A-Z][A-Z0-9_]{0,63}):([a-z][a-z0-9._-]{0,63})\s*\}\}`,
    );
    expect(GOOGLE_PLACEHOLDER_RE.flags).toBe('g');
    expect(GOOGLE_SCOPES).toEqual([
      'webmasters.readonly',
      'playdeveloperreporting',
      'devstorage.read_only',
      'analytics.readonly',
      'spreadsheets.readonly',
      'documents.readonly',
      'drive.readonly',
      'calendar.readonly',
      'forms.responses.readonly',
      'bigquery.readonly',
      'monitoring.read',
      'logging.read',
      'compute.readonly',
    ]);
    // Every one of them only reads: none of Google's names for a scope that can change things.
    for (const scope of GOOGLE_SCOPES)
      expect(scope, scope).toMatch(/(?:\.readonly|\.read_only|\.read|^playdeveloperreporting)$/u);
    expect(new Set(GOOGLE_SCOPES).size).toBe(GOOGLE_SCOPES.length);
    expect(googleScopeUrl('webmasters.readonly')).toBe(
      'https://www.googleapis.com/auth/webmasters.readonly',
    );
    expect(isGoogleScope('webmasters.readonly')).toBe(true);
    for (const scope of [
      'webmasters',
      'cloud-platform',
      'cloud-platform.read-only',
      'androidpublisher',
      'drive',
      'spreadsheets',
      'devstorage.read_write',
      'devstorage.full_control',
      'bigquery',
      'yt-analytics.readonly',
      '',
      'toString',
    ])
      expect(isGoogleScope(scope), scope).toBe(false);
  });

  it.each([
    ['Bearer {{google:GOOGLE_KEY:webmasters.readonly}}', [['GOOGLE_KEY', 'webmasters.readonly']]],
    ['{{ google:A_1:playdeveloperreporting }}', [['A_1', 'playdeveloperreporting']]],
    [`{{google:${name64}:a}}`, [[name64, 'a']]],
    [
      '{{google:A:b}}{{google:C:d.e_f-g}}',
      [
        ['A', 'b'],
        ['C', 'd.e_f-g'],
      ],
    ],
  ])('TC-PN-030 matches %j', (text, pairs) => {
    expect(findGooglePlaceholders(text).map((p) => [p.slot, p.scope])).toEqual(pairs);
    expect(hasMalformedGooglePlaceholder(text)).toBe(false);
    expect(hasGoogleCandidate(text)).toBe(true);
  });

  it.each([
    '{{google:key:webmasters.readonly}}',
    '{{google:A}}',
    '{{google:A:}}',
    '{{google:A:B}}',
    '{{google:A:b:c}}',
    '{{google:A:https://www.googleapis.com/auth/webmasters.readonly}}',
    `{{google:${name65}:a}}`,
    '{{google:A:b}',
    '{{ google: A:b }}',
  ])('TC-PN-030 flags %j as malformed', (text) => {
    expect(findGooglePlaceholders(text)).toEqual([]);
    expect(hasMalformedGooglePlaceholder(text)).toBe(true);
  });

  it('TC-PN-030 text with no Google placeholder', () => {
    for (const text of ['Bearer {{secrets.A}}', 'google:A:b', '{google:A:b}'])
      expect([hasGoogleCandidate(text), hasMalformedGooglePlaceholder(text)], text).toEqual([
        false,
        false,
      ]);
  });

  it.each([
    ['searchconsole.googleapis.com', true],
    ['WWW.googleapis.com', true],
    ['playdeveloperreporting.googleapis.com', true],
    ['googleapis.com', false],
    ['a.b.googleapis.com', false],
    ['googleapis.com.attacker.example', false],
    ['evilgoogleapis.com', false],
    ['x.googleapis.com.', false],
    ['storage.googleusercontent.com', false],
  ])('TC-PN-030 a Google token goes only to an API host of googleapis.com: %s', (host, ok) => {
    expect(isGoogleApiHost(host)).toBe(ok);
  });
});
