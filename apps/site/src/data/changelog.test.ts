// /changelog publishes real releases only (SITE-13), newest first.
import { describe, expect, it } from 'vitest';

import { checkReleases, RELEASES, type Release } from './changelog.ts';

const release = (version: string, date: string, over: Partial<Release> = {}): Release => ({
  version,
  date,
  title: 'T',
  text: 'Text.',
  items: [{ kind: 'Added', text: 'A thing.' }],
  ...over,
});

describe('changelog', () => {
  it('the published list is well formed', () => {
    expect(checkReleases(RELEASES, '9999-12-31')).toEqual([]);
  });

  it('refuses future dates, wrong order, duplicates and empty entries', () => {
    expect(
      checkReleases(
        [
          release('0.2', '2026-11-01'),
          release('0.3', '2026-11-05'),
          release('0.2', '2026-10-01', { items: [] }),
          release('0.4', '2027-01-01', { title: ' ' }),
          release('0.5', '11 Nov 2026'),
        ],
        '2026-11-12',
      ),
    ).toEqual([
      '0.3: not newest first',
      '0.2: duplicate version',
      '0.2: no items',
      '0.4: dated in the future',
      '0.4: not newest first',
      '0.4: empty text',
      '0.5: date must be YYYY-MM-DD',
    ]);
  });
});
