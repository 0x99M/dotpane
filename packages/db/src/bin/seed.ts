// `pnpm db:seed [--profile e2e]`: dev/test data only. Uses LocalDevKeyProvider, which refuses to
// run with NODE_ENV=production (SEC-10).
import { LocalDevKeyProvider } from '@dotpane/crypto';

import { createDb } from '../client.ts';
import { seed } from '../seed.ts';

/** TEST-PLAN §6.5 constants (exact values are allowlisted in .gitleaks.toml). */
export const SEED_SECRET_VALUES = {
  TEST_TOKEN: 'dp_test_secret_value_7f3a9c2e',
  OTHER_TOKEN: 'dp_test_other_value_4b1d8e60',
};

const url = process.env['DATABASE_URL'];
const kek = process.env['LOCAL_KEK'];
if (url === undefined || url === '' || kek === undefined || kek === '') {
  console.error('DATABASE_URL and LOCAL_KEK are required');
  process.exit(1);
}
const handle = createDb(url, { max: 2 });
try {
  const result = await seed(handle.db, {
    profile: 'e2e',
    keyProvider: new LocalDevKeyProvider({ kekHex: kek, nodeEnv: process.env['NODE_ENV'] }),
    secretValues: SEED_SECRET_VALUES,
  });
  console.log(
    result.created ? `seeded demo user ${result.userId}` : 'seed: already present, nothing changed',
  );
} finally {
  await handle.close();
}
