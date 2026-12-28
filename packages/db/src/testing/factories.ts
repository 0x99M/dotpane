// Test data builders shared by the db tests (and later by api integration tests).
import { encryptSecret, generateDataKey } from '@dotpane/crypto';
import { uuidv7 } from 'uuidv7';

import type { Db } from '../client.ts';
import { createRepositories } from '../repositories/index.ts';
import { users } from '../schema.ts';

export const VALID_MANIFEST = {
  name: 'P',
  size: { default: [4, 3], min: [2, 2], max: [8, 8] },
  props: {},
  secrets: { TOKEN: { label: 'T', hosts: ['upstream.mock.dotpane.com'], required: true } },
  network: ['upstream.mock.dotpane.com'],
};

export async function createUser(
  db: Db,
  email = `u-${uuidv7()}@e2e.dotpane.test`,
): Promise<string> {
  const [row] = await db.insert(users).values({ email }).returning({ id: users.id });
  if (row === undefined) throw new Error('user insert failed');
  return row.id;
}

/** One of every user-owned resource, for isolation and cascade tests. */
export async function createWorld(db: Db, userId: string) {
  const repos = createRepositories(db);
  const canvas = await repos.canvases.create(userId, { name: 'Home' });
  const pane = await repos.panes.create(userId, {
    name: 'Pane',
    html: '<p>',
    css: '',
    js: '',
    manifestText: '{}',
  });
  const version = await repos.versions.create(userId, pane.id, {
    html: '<p>',
    css: '',
    js: '',
    manifest: VALID_MANIFEST,
    contentHash: 'h1',
    sizeBytes: 3,
  });
  const instance = await repos.instances.create(userId, canvas.id, {
    paneId: pane.id,
    x: 0,
    y: 0,
    w: 4,
    h: 3,
  });
  if (version === undefined || instance === undefined) throw new Error('world setup failed');
  const secretId = uuidv7();
  const sealed = encryptSecret({
    dek: generateDataKey(),
    plaintext: 'dp_test_secret_value_7f3a9c2e',
    userId,
    secretId,
  });
  const secret = await repos.secrets.create(userId, {
    id: secretId,
    name: 'TOKEN',
    ...sealed,
    hint: 'dp_t…9c2e',
    allowedHosts: ['upstream.mock.dotpane.com'],
  });
  await repos.bindings.setForInstance(userId, instance.id, { TOKEN: secret.id });
  await repos.bindings.setForPreview(userId, pane.id, { TOKEN: secret.id });
  await repos.storage.set(userId, instance.id, 'counter', { n: 1 }, 7);
  return { canvas, pane, version, instance, secret };
}

/** Postgres SQLSTATE of an error, looking through Drizzle's wrapping. */
export function pgCode(e: unknown): string | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' ? code : pgCode((e as { cause?: unknown }).cause);
}
