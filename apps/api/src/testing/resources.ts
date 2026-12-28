// Builders for the resource tests (T-08): they create canvases, panes and instances through the
// HTTP api itself, and secrets directly in the database (the secrets api arrives in T-09).
import { encryptSecret, generateDataKey } from '@dotpane/crypto';
import { approveListing, createRepositories, type Db } from '@dotpane/db';
import type { Plan } from '@dotpane/shared';
import type { LightMyRequestResponse } from 'fastify';
import { uuidv7 } from 'uuidv7';
import { expect } from 'vitest';

import { TEST_SECRET } from '../../../../tooling/vitest/constants.ts';
import type { TestApi } from './harness.ts';

export const MOCK_HOST = 'upstream.mock.dotpane.com';

/** A manifest with a TOKEN slot (required) and a `title` prop; override any part. */
export function manifestText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    name: 'Fixture',
    size: { default: [2, 2], min: [1, 1], max: [12, 12] },
    props: { title: { type: 'string', label: 'Title', default: 'Hello' } },
    secrets: { TOKEN: { label: 'Token', hosts: [MOCK_HOST], required: true } },
    network: [MOCK_HOST],
    ...overrides,
  });
}

/** Asserts the status (showing the body on failure) and returns the parsed JSON body. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the body type, as res.json<T>() does
export function expectStatus<T = Record<string, unknown>>(
  res: LightMyRequestResponse,
  status: number,
): T {
  expect(res.statusCode, `${String(res.statusCode)} ${res.body.slice(0, 500)}`).toBe(status);
  return (res.body === '' ? undefined : res.json()) as T;
}

export interface Actor {
  userId: string;
  cookie: string;
  call(method: string, url: string, body?: unknown): Promise<LightMyRequestResponse>;
  canvas(body?: Record<string, unknown>): Promise<{ id: string; layoutVersion: number }>;
  /** A pane whose draft is saved as a version (unless `version: false`). */
  pane(options?: {
    manifest?: string;
    html?: string;
    css?: string;
    js?: string;
    version?: boolean;
  }): Promise<{ id: string }>;
  saveVersion(paneId: string, manifest: string, code?: { html?: string }): Promise<number>;
  instance(
    canvasId: string,
    paneId: string,
    at?: { x?: number; y?: number; w?: number; h?: number },
  ): Promise<{ id: string; x: number; y: number; w: number; h: number }>;
  /** A vault secret holding TEST_SECRET, inserted directly (T-09 adds the api). */
  secret(name?: string): Promise<string>;
}

/** A signed-in user with helpers; on Pro unless `plan` says otherwise (FR-12.7). */
export async function actor(
  t: TestApi,
  label: string,
  options: { plan?: Plan } = {},
): Promise<Actor> {
  const session = await t.signIn(`${label}-${uuidv7()}@e2e.dotpane.test`, options);
  const repos = createRepositories(t.database.db);
  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { cookie: session.cookie, body });
  const self: Actor = {
    userId: session.userId,
    cookie: session.cookie,
    call,
    async canvas(body = {}) {
      return expectStatus(await call('POST', '/v1/canvases', { name: 'Canvas', ...body }), 201);
    },
    async saveVersion(paneId, manifest, code = {}) {
      expectStatus(
        await call('PUT', `/v1/panes/${paneId}/draft`, {
          html: code.html ?? '<p>fixture</p>',
          css: '',
          js: "dash.log('ok')",
          manifest,
        }),
        200,
      );
      const res = await call('POST', `/v1/panes/${paneId}/versions`);
      expect([200, 201], res.body).toContain(res.statusCode);
      return res.json<{ number: number }>().number;
    },
    async pane(options = {}) {
      const pane = expectStatus<{ id: string }>(
        await call('POST', '/v1/panes', { name: 'Pane', template: 'blank' }),
        201,
      );
      const manifest = options.manifest ?? manifestText();
      if (options.version === false) {
        expectStatus(
          await call('PUT', `/v1/panes/${pane.id}/draft`, {
            html: options.html ?? '',
            css: options.css ?? '',
            js: options.js ?? '',
            manifest,
          }),
          200,
        );
      } else {
        await self.saveVersion(pane.id, manifest, options);
      }
      return pane;
    },
    async instance(canvasId, paneId, at = {}) {
      return expectStatus(
        await call('POST', `/v1/canvases/${canvasId}/instances`, { paneId, ...at }),
        201,
      );
    },
    async secret(name = 'TOKEN') {
      const id = uuidv7();
      const sealed = encryptSecret({
        dek: generateDataKey(),
        plaintext: TEST_SECRET,
        userId: session.userId,
        secretId: id,
      });
      await repos.secrets.create(session.userId, {
        id,
        name,
        ...sealed,
        hint: 'dp_t…9c2e',
        allowedHosts: [MOCK_HOST],
      });
      return id;
    },
  };
  return self;
}

/** Row counts of a table matching a SQL condition, for cascade checks. */
export async function countRows(
  t: TestApi,
  table: string,
  where: string,
  params: unknown[],
): Promise<number> {
  const res = await t.database.pool.query<{ n: number }>(
    `select count(*)::int as n from ${table} where ${where}`,
    params,
  );
  return res.rows[0]?.n ?? 0;
}

/**
 * LR-51 (OQ-114): a published listing version waits for the operator. This is what the owner's
 * `market approve` does, for tests that need the listing on the Marketplace: it checks the
 * publish answer (201) and approves the version it names.
 */
export async function approved(
  db: Db,
  res: LightMyRequestResponse,
): Promise<{ listing: { id: string }; version: number }> {
  const body = expectStatus<{ listing: { id: string }; version: number }>(res, 201);
  expect(await approveListing(db, body.listing.id, body.version)).toBe(true);
  return body;
}
