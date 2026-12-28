// `pnpm db:migrate` / Railway pre-deploy (TDD §16.2). Forward-only.
import { createDb, migrateDb } from '../client.ts';

const url = process.env['DATABASE_URL'];
if (url === undefined || url === '') {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
// LR-67: a migration that would wait behind a long transaction gives up instead of queueing
// every query behind its own lock.
const handle = createDb(url, { max: 1, lockTimeoutMs: 10_000 });
try {
  await migrateDb(handle.db);
  console.log('migrations applied');
} finally {
  await handle.close();
}
