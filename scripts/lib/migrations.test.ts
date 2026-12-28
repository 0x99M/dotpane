import { describe, expect, it } from 'vitest';

import { changedReleasedMigrations } from './migrations.ts';

describe('released migrations are immutable (TC-DB-006)', () => {
  const released = new Map([
    ['0000_init.sql', 'create table a();'],
    ['meta/_journal.json', '{"entries":[0]}'],
  ]);

  it('TC-DB-006 allows new migrations', () => {
    const current = new Map([...released, ['0001_next.sql', 'alter table a add b int;']]);
    expect(changedReleasedMigrations(released, current)).toEqual([]);
  });

  it('TC-DB-006 flags edited or deleted released migrations', () => {
    const current = new Map([['0000_init.sql', 'create table a(x int);']]);
    expect(changedReleasedMigrations(released, current)).toEqual([
      '0000_init.sql',
      'meta/_journal.json',
    ]);
  });
});
