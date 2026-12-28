// The smoke account against a deployed api (through web's /api rewrite, like the browser).
import { readFileSync } from 'node:fs';

import type { APIRequestContext } from '@playwright/test';

import { MODE, SMOKE } from './env.ts';

const csrf = () => ({
  'content-type': 'application/json',
  'x-dotpane-client': 'web',
  origin: SMOKE.appUrl,
});

/** The smoke data: one canvas holding the zen pane, its SMOKE_TOKEN bound (TEST-PLAN §6.3). */
export const SMOKE_CANVAS = 'Smoke';
export const SMOKE_PANE = 'smoke-zen';
export const SMOKE_SECRET = 'SMOKE_TOKEN';

/** Staging: a fresh session by magic link, read from the staging Mailpit (OQ-48). */
export async function signInByEmail(request: APIRequestContext): Promise<string> {
  const after = Date.now() - 5000;
  const sent = await request.post('/api/v1/auth/magic-link', {
    headers: csrf(),
    data: { email: SMOKE.email },
  });
  if (sent.status() !== 202) throw new Error(`magic link: ${String(sent.status())}`);
  const auth = { authorization: SMOKE.mailpitAuth };
  let link: string | undefined;
  for (let attempt = 0; attempt < 60 && link === undefined; attempt++) {
    const search = await request.get(
      `${SMOKE.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${SMOKE.email}"`)}`,
      { headers: auth },
    );
    const { messages = [] } = (await search.json()) as {
      messages?: { ID: string; Created: string }[];
    };
    const newest = messages.find((m) => Date.parse(m.Created) >= after);
    if (newest !== undefined) {
      const message = await request.get(`${SMOKE.mailpitUrl}/api/v1/message/${newest.ID}`, {
        headers: auth,
      });
      const { Text } = (await message.json()) as { Text: string };
      // LR-74: the app's confirm page, with the token in the fragment.
      link = /https:\/\/\S+\/sign-in\/link#[A-Za-z0-9_-]{43}/.exec(Text)?.[0];
    }
    if (link === undefined) await new Promise((r) => setTimeout(r, 1000));
  }
  if (link === undefined) throw new Error('no magic link arrived in the staging inbox');
  // What the confirm page's button does.
  const verify = await request.post('/api/v1/auth/magic-link/verify', {
    headers: csrf(),
    data: { token: new URL(link).hash.slice(1) },
  });
  const cookie = verify
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => /^__Host-dp_session=([^;]+)/.exec(h.value)?.[1])
    .find((v) => v !== undefined && v !== '');
  if (cookie === undefined)
    throw new Error(`no session after the magic link (${String(verify.status())})`);
  return cookie;
}

/** The session for this run: magic link on staging, the sealed smoke session otherwise. */
export async function smokeSession(request: APIRequestContext): Promise<string> {
  return MODE === 'staging' ? signInByEmail(request) : SMOKE.session;
}

export class SmokeApi {
  readonly #request: APIRequestContext;
  readonly #cookie: string;
  constructor(request: APIRequestContext, cookie: string) {
    this.#request = request;
    this.#cookie = cookie;
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.#request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...(method === 'GET' ? {} : csrf()), cookie: `__Host-dp_session=${this.#cookie}` },
      ...(method === 'GET' ? {} : { data: body ?? {} }),
    });
    if (!res.ok()) throw new Error(`${method} ${path}: ${String(res.status())}`);
    return (res.status() === 204 ? undefined : await res.json()) as T;
  }

  /**
   * The smoke canvas id. With `create`, makes whatever is missing (idempotent, TEST-PLAN §6.6);
   * without it (the weekly read-only run), a missing piece fails the run.
   */
  async smokeCanvas(create: boolean): Promise<string> {
    const missing = (what: string) => new Error(`the smoke ${what} is missing (read-only run)`);
    const secrets = await this.call<{ id: string; name: string }[]>('GET', '/secrets');
    let secret = secrets.find((s) => s.name === SMOKE_SECRET);
    if (secret === undefined) {
      if (!create) throw missing('secret');
      secret = await this.call<{ id: string; name: string }>('POST', '/secrets', {
        name: SMOKE_SECRET,
        value: SMOKE.token,
        allowedHosts: ['api.github.com'],
      });
    }

    const panes = await this.call<
      { id: string; name: string; latestVersionNumber: number | null }[]
    >('GET', '/panes');
    const file = (name: string) =>
      readFileSync(new URL(`../../fixtures/panes/smoke-zen/${name}`, import.meta.url), 'utf8');
    const code = {
      html: file('index.html'),
      css: file('style.css'),
      js: file('component.js'),
      manifest: file('manifest.json'),
    };
    let pane = panes.find((p) => p.name === SMOKE_PANE && p.latestVersionNumber !== null);
    if (pane === undefined) {
      if (!create) throw missing('pane');
      pane = await this.call<{ id: string; name: string; latestVersionNumber: number | null }>(
        'POST',
        '/panes',
        { name: SMOKE_PANE, template: 'blank' },
      );
    }
    if (create) {
      // Keep the deployed smoke pane in step with the fixture: a changed fixture becomes a new
      // version, which the placed pane follows.
      const { draft, versions } = await this.call<{
        draft: typeof code;
        versions: unknown[];
      }>('GET', `/panes/${pane.id}`);
      const changed = (Object.keys(code) as (keyof typeof code)[]).some(
        (k) => draft[k] !== code[k],
      );
      if (changed || versions.length === 0) {
        await this.call('PUT', `/panes/${pane.id}/draft`, code);
        await this.call('POST', `/panes/${pane.id}/versions`);
      }
    }

    const canvases = await this.call<{ id: string; name: string }[]>('GET', '/canvases');
    let canvasId = canvases.find((c) => c.name === SMOKE_CANVAS)?.id;
    if (canvasId === undefined) {
      if (!create) throw missing('canvas');
      canvasId = (await this.call<{ id: string }>('POST', '/canvases', { name: SMOKE_CANVAS })).id;
    }
    const detail = await this.call<{
      instances: { id: string; paneId: string; bindings: Record<string, string> }[];
    }>('GET', `/canvases/${canvasId}`);
    let instance = detail.instances.find((i) => i.paneId === pane.id);
    if (instance === undefined) {
      if (!create) throw missing('pane instance');
      const placed = await this.call<{ id: string }>('POST', `/canvases/${canvasId}/instances`, {
        paneId: pane.id,
      });
      instance = { id: placed.id, paneId: pane.id, bindings: {} };
    }
    if (instance.bindings[SMOKE_SECRET] !== secret.id) {
      if (!create) throw missing('binding');
      await this.call('PUT', `/instances/${instance.id}/bindings`, {
        slots: { [SMOKE_SECRET]: secret.id },
      });
    }
    return canvasId;
  }
}
