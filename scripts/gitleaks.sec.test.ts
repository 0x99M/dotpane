import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { OTHER_SECRET, TEST_SECRET } from '../tooling/vitest/constants.ts';

const config = readFileSync(new URL('../.gitleaks.toml', import.meta.url), 'utf8');
const ignore = readFileSync(new URL('../.gitleaksignore', import.meta.url), 'utf8');

/**
 * The only findings ignored by fingerprint: checked non-secrets in commits that can't change
 * (main is never force-pushed). Adding one needs its reason in .gitleaksignore and here.
 */
const IGNORED = [
  // MARKET.keyAlphabet, the key alphabet (FR-15.5), not a secret; renamed since.
  '69baa25d8b91be74fd52a7a7e433b0765e9c331b:packages/shared/src/market.ts:generic-api-key:23',
  // 02e9155: the Honeycomb SLO panes' two hosts, read as a key after "api"; order swapped since (OQ-99).
  '02e9155eeb54de10ce6ce4a3cfce29ce09d4efd1:packages/gallery/panes/honeycomb-slos-max/manifest.json:generic-api-key:27',
  '02e9155eeb54de10ce6ce4a3cfce29ce09d4efd1:packages/gallery/panes/honeycomb-slos-max/manifest.json:generic-api-key:31',
  '02e9155eeb54de10ce6ce4a3cfce29ce09d4efd1:packages/gallery/panes/honeycomb-slos/manifest.json:generic-api-key:21',
  '02e9155eeb54de10ce6ce4a3cfce29ce09d4efd1:packages/gallery/panes/honeycomb-slos/manifest.json:generic-api-key:25',
  // 648ff24: the Rijksmuseum fixture's search cursor, base64 of a public URL; shortened since (OQ-99).
  '648ff24e7eccd2a323ee7adfa67cba52e949029e:packages/gallery/fixtures/rijksmuseum-art.json:generic-api-key:18',
  '648ff24e7eccd2a323ee7adfa67cba52e949029e:packages/gallery/fixtures/rijksmuseum-art.json:generic-api-key:23',
  // c6f595a: the Gallery design boards' "key" need before a picture's file name; renamed since (OQ-99).
  'c6f595a5816ec7e7a2be94c21f33281a9eb14c4c:docs/design/site/LandingGallery.dc.html:generic-api-key:148',
  'c6f595a5816ec7e7a2be94c21f33281a9eb14c4c:docs/design/site/SiteGalleryIndex.dc.html:generic-api-key:167',
  // da7283e: the Crossref fixture's citation ids (BFnature12373_CR1…); shortened since (OQ-99).
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:127',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:133',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:144',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:155',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:166',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:177',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:188',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:199',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:210',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:221',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:232',
  'da7283e989855cde3fc228ce872dd7b9a33d18eb:packages/gallery/fixtures/crossref-doi-max.json:generic-api-key:243',
  // dd5ff76: Typeform response tokens and Square version tokens in fixtures, sample ids; renamed since (OQ-99).
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/square-sales.json:generic-api-key:32',
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/square-sales.json:generic-api-key:52',
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/square-sales.json:generic-api-key:64',
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/typeform-responses-max.json:generic-api-key:105',
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/typeform-responses-max.json:generic-api-key:46',
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/typeform-responses-max.json:generic-api-key:78',
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/typeform-responses.json:generic-api-key:33',
  'dd5ff76f8520dc0278032d81d6b42694376df3e9:packages/gallery/fixtures/typeform-responses.json:generic-api-key:78',
  // fc2359d: the sign-in link page test's made-up token (LR-74), not a secret; made low-entropy since.
  'fc2359dc35a21f0245333895ddfac3513b150210:apps/web/src/features/auth/link-confirm.test.tsx:generic-api-key:12',
];

/** All '''…''' literals inside a `regexes = [...]` block. */
function allowlistedRegexes(toml: string): string[] {
  return [...toml.matchAll(/regexes\s*=\s*\[([\s\S]*?)\]/g)].flatMap((m) =>
    [...(m[1] ?? '').matchAll(/'''(.*?)'''/g)].map((x) => x[1] ?? ''),
  );
}

describe('gitleaks allowlist stays narrow (SEC-20, TC-STA-002)', () => {
  it('TC-STA-002 extends the default rule set', () => {
    expect(config).toMatch(/\[extend\][\s\S]*useDefault\s*=\s*true/);
  });

  it('TC-STA-002 allowlists only the exact fake test constants', () => {
    expect(allowlistedRegexes(config).sort()).toEqual([OTHER_SECRET, TEST_SECRET].sort());
  });

  it('TC-STA-002 has no stopwords, commit or rule-level allowlists', () => {
    expect(config).not.toMatch(/stopwords|commits\s*=|\[rules\.allowlist|\[\[rules\]\]/);
  });

  it('TC-STA-002 ignores only the listed past findings, each pinned to its commit', () => {
    const entries = ignore
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#'));
    expect(entries).toEqual(IGNORED);
    for (const e of entries) expect(e).toMatch(/^[0-9a-f]{40}:[^:]+:[a-z0-9-]+:\d+$/);
  });
});
