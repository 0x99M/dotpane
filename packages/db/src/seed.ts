// Seed data (TESTING §4.10, TEST-PLAN §6.3). Idempotent: a second run changes nothing (TC-DB-005).
import { type KeyProvider, encryptSecret, generateDataKey, sha256Hex } from '@dotpane/crypto';
import { canonicalJson, firstFreeSpot, secretHint } from '@dotpane/shared';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { Db } from './client.ts';
import {
  canvases,
  instanceSecretBindings,
  instances,
  invites,
  paneVersions,
  panes,
  secrets,
  users,
} from './schema.ts';

export const DEMO_EMAIL = 'demo@e2e.dotpane.test';
export const E2E_WORKER_INVITES = [1, 2, 3, 4, 5].map((n) => `e2e-worker-${n}@e2e.dotpane.test`);
export const MOCK_HOST = 'upstream.mock.dotpane.com';

export interface SeedOptions {
  profile: 'e2e';
  keyProvider: KeyProvider;
  /** Values for the TEST_TOKEN and OTHER_TOKEN secrets (TEST-PLAN §6.5). */
  secretValues: { TEST_TOKEN: string; OTHER_TOKEN: string };
}

export interface SeedResult {
  created: boolean;
  userId: string;
}

function paneCode(n: number, withSecret: boolean) {
  const manifest = {
    name: `Demo pane ${n}`,
    size: { default: [4, 3], min: [2, 2], max: [12, 12] },
    props: { label: { type: 'string', label: 'Label', default: `Pane ${n}` } },
    secrets: withSecret
      ? { TEST_TOKEN: { label: 'Test token', hosts: [MOCK_HOST], required: true } }
      : {},
    network: [MOCK_HOST],
  };
  const html = `<div id="out">Pane ${n}</div>`;
  const css = '#out { color: var(--dash-text); font: 14px var(--dash-font); }';
  const js = withSecret
    ? `dash.refresh(60, async () => { const r = await dash.fetch('https://${MOCK_HOST}/echo', { headers: { authorization: 'Bearer {{secrets.TEST_TOKEN}}' } }); document.getElementById('out').textContent = String(r.status); });`
    : `dash.log('ready ${n}');`;
  return { html, css, js, manifest };
}

export async function seed(db: Db, options: SeedOptions): Promise<SeedResult> {
  await db
    .insert(invites)
    .values([DEMO_EMAIL, ...E2E_WORKER_INVITES].map((email) => ({ email, invitedBy: 'seed' })))
    .onConflictDoNothing();

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, DEMO_EMAIL));
  if (existing !== undefined) return { created: false, userId: existing.id };

  const dek = generateDataKey();
  const wrappedDek = await options.keyProvider.wrap(dek);

  const userId = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email: DEMO_EMAIL, name: 'Demo', wrappedDek, kmsKeyId: options.keyProvider.keyId })
      .returning({ id: users.id });
    if (user === undefined) throw new Error('seed: user insert failed');
    const uid = user.id;

    const secretIds: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.secretValues)) {
      const id = uuidv7();
      secretIds[name] = id;
      await tx.insert(secrets).values({
        id,
        userId: uid,
        name,
        ...encryptSecret({ dek, plaintext: value, userId: uid, secretId: id }),
        hint: secretHint(value),
        allowedHosts: [MOCK_HOST],
      });
    }

    const paneIds: string[] = [];
    for (let n = 1; n <= 10; n += 1) {
      const code = paneCode(n, n <= 4);
      const [pane] = await tx
        .insert(panes)
        .values({
          userId: uid,
          name: code.manifest.name,
          draftHtml: code.html,
          draftCss: code.css,
          draftJs: code.js,
          draftManifest: { raw: JSON.stringify(code.manifest, null, 2) },
          latestVersionNumber: 1,
        })
        .returning({ id: panes.id });
      if (pane === undefined) throw new Error('seed: pane insert failed');
      paneIds.push(pane.id);
      const body = { html: code.html, css: code.css, js: code.js, manifest: code.manifest };
      await tx.insert(paneVersions).values({
        paneId: pane.id,
        number: 1,
        ...body,
        contentHash: sha256Hex(canonicalJson(body)),
        sizeBytes: Buffer.byteLength(code.html + code.css + code.js),
      });
    }

    const layout: [string, number[]][] = [
      ['Home', [0, 1, 2, 4, 5]],
      ['Ops', [3, 6, 7]],
      ['Empty', []],
    ];
    for (const [position, [name, paneIdx]] of layout.entries()) {
      const [canvas] = await tx
        .insert(canvases)
        .values({ userId: uid, name, position, layoutVersion: paneIdx.length })
        .returning({ id: canvases.id });
      if (canvas === undefined) throw new Error('seed: canvas insert failed');
      const placed: { x: number; y: number; w: number; h: number }[] = [];
      for (const i of paneIdx) {
        const spot = firstFreeSpot(placed, { w: 4, h: 3 }, 12) ?? { x: 0, y: 0 };
        placed.push({ ...spot, w: 4, h: 3 });
        const paneId = paneIds[i] ?? '';
        const [inst] = await tx
          .insert(instances)
          .values({ canvasId: canvas.id, paneId, ...spot, w: 4, h: 3 })
          .returning({ id: instances.id });
        if (inst !== undefined && i <= 3)
          await tx.insert(instanceSecretBindings).values({
            instanceId: inst.id,
            slot: 'TEST_TOKEN',
            secretId: secretIds['TEST_TOKEN'] ?? '',
          });
      }
      if (position === 0)
        await tx.update(users).set({ lastCanvasId: canvas.id }).where(eq(users.id, uid));
    }
    return uid;
  });
  dek.fill(0);
  return { created: true, userId };
}
