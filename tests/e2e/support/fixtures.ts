// Test fixtures (TEST-PLAN P-E2E): each test gets its own invited user
// (e2e-<label>-<uuid>@e2e.dotpane.test; no +tag, since LR-77 counts every +tag of one inbox as one
// address), signed in through the real magic-link flow (Mailpit), and an `app` helper that sets up canvases,
// panes, secrets and bindings through the api the way the web client does.
import { readFileSync } from 'node:fs';

import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test as base,
} from '@playwright/test';

import { APP_URL, MAILPIT_URL, USERCONTENT_ORIGIN } from './env.ts';
import { clearIpSignInLimits, invite, setPlan } from './stack.ts';

const FIXTURES = new URL('../../fixtures/panes/', import.meta.url);

/** The SEC-13 headers every non-GET api call carries (as the web client sends them). */
const CSRF = { 'content-type': 'application/json', 'x-dotpane-client': 'web', origin: APP_URL };

export interface PaneFiles {
  html: string;
  css: string;
  js: string;
  manifest: string;
}

/** A TEST-PLAN §6.2 fixture's four files. */
export function fixtureFiles(name: string): PaneFiles {
  const read = (file: string) => readFileSync(new URL(`${name}/${file}`, FIXTURES), 'utf8');
  return {
    html: read('index.html'),
    css: read('style.css'),
    js: read('component.js'),
    manifest: read('manifest.json'),
  };
}

/** Mailpit messages whose link this worker already returned: a link works once (FR-01.1). */
const returned = new Set<string>();

/**
 * Polls Mailpit for the newest magic link sent to `email` at or after `after`, skipping messages
 * already returned. `after` may carry slack for the host/Mailpit clock difference, so without the
 * skip a second sign-in within that slack could pick up the first, spent link.
 */
export async function magicLink(
  request: APIRequestContext,
  email: string,
  after = 0,
): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const search = await request.get(
      `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
    );
    const { messages = [] } = (await search.json()) as {
      messages?: { ID: string; Created: string }[];
    };
    const fresh = messages.filter((m) => Date.parse(m.Created) >= after && !returned.has(m.ID));
    const newest = fresh[0];
    if (newest !== undefined) {
      returned.add(newest.ID);
      const message = await request.get(`${MAILPIT_URL}/api/v1/message/${newest.ID}`);
      const { Text } = (await message.json()) as { Text: string };
      // LR-74: the app's confirm page, with the token in the fragment.
      const link = /https?:\/\/\S+\/sign-in\/link#[A-Za-z0-9_-]{43}/.exec(Text)?.[0];
      if (link !== undefined) return link;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no magic link for ${email}`);
}

/** Requests a link through the api, opens it, and returns the session cookie value. */
/** OQ-115: the sign-in code in the newest email to `email` sent after `after`. */
export async function emailedCode(
  request: APIRequestContext,
  email: string,
  after = 0,
): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const search = await request.get(
      `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
    );
    const { messages = [] } = (await search.json()) as {
      messages?: { ID: string; Created: string }[];
    };
    const newest = messages.find((m) => Date.parse(m.Created) >= after);
    if (newest !== undefined) {
      const message = await request.get(`${MAILPIT_URL}/api/v1/message/${newest.ID}`);
      const { Text } = (await message.json()) as { Text: string };
      const code = /Or enter this code on the sign-in page:\r?\n\r?\n(\d{6})/u.exec(Text)?.[1];
      if (code !== undefined) return code;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no sign-in code for ${email}`);
}

export async function signIn(request: APIRequestContext, email: string): Promise<string> {
  clearIpSignInLimits();
  const before = Date.now() - 1000;
  const res = await request.post('/api/v1/auth/magic-link', { headers: CSRF, data: { email } });
  expect(res.status()).toBe(202);
  const link = await magicLink(request, email, before);
  // What the confirm page's button does (LR-74).
  const verify = await request.post('/api/v1/auth/magic-link/verify', {
    headers: CSRF,
    data: { token: new URL(link).hash.slice(1) },
  });
  expect(verify.status()).toBe(200);
  const cookie = verify
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => /^__Host-dp_session=([^;]+)/.exec(h.value)?.[1])
    .find((v) => v !== undefined && v !== '');
  if (cookie === undefined) throw new Error('no session cookie after the magic link');
  return cookie;
}

/** Opens an emailed link in the page and presses its button, as a person does (LR-74). */
export async function openLink(page: Page, link: string): Promise<void> {
  await page.goto(link);
  await page.getByRole('button', { name: /^Sign in as / }).click();
}

export async function addSession(context: BrowserContext, value: string): Promise<void> {
  // Host-only, like the api's Set-Cookie: WebKit refuses a Domain=localhost cookie.
  await context.addCookies([
    {
      name: '__Host-dp_session',
      value,
      url: APP_URL,
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    },
  ]);
}

export interface Canvas {
  id: string;
  name: string;
  layoutVersion: number;
}
export interface Instance {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Setup through the api, as the signed-in user (assertions stay in the UI). */
export class App {
  readonly #request: APIRequestContext;
  readonly #cookie: string;
  constructor(request: APIRequestContext, cookie: string) {
    this.#request = request;
    this.#cookie = cookie;
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.#request.fetch(`/api/v1${path}`, {
      method,
      headers: { ...(method === 'GET' ? {} : CSRF), cookie: `__Host-dp_session=${this.#cookie}` },
      ...(method === 'GET' ? {} : { data: body ?? {} }),
    });
    if (!res.ok())
      throw new Error(`${method} ${path}: ${String(res.status())} ${await res.text()}`);
    return (res.status() === 204 ? undefined : await res.json()) as T;
  }

  canvas(
    name = 'E2E canvas',
    settings: { columns?: number; cellHeight?: number; kind?: 'dashboard' | 'board' } = {},
  ) {
    return this.call<Canvas>('POST', '/canvases', { name, ...settings });
  }

  /** A pane with the fixture's files, saved as a version (unless `version: false`). */
  async pane(
    fixture: string,
    options: { name?: string; version?: boolean; files?: Partial<PaneFiles> } = {},
  ) {
    const pane = await this.call<{ id: string }>('POST', '/panes', {
      name: options.name ?? fixture,
      template: 'blank',
    });
    await this.call('PUT', `/panes/${pane.id}/draft`, {
      ...fixtureFiles(fixture),
      ...options.files,
    });
    if (options.version !== false) await this.call('POST', `/panes/${pane.id}/versions`);
    return pane;
  }

  place(canvasId: string, paneId: string, at: Partial<Instance> = {}) {
    return this.call<Instance>('POST', `/canvases/${canvasId}/instances`, { paneId, ...at });
  }

  /** LR-64: `placement` 'anywhere' lets the key go in the URL or body too (default: one header). */
  secret(
    name: string,
    value: string,
    allowedHosts: string[],
    placement: 'header' | 'anywhere' = 'header',
  ) {
    return this.call<{ id: string }>('POST', '/secrets', {
      name,
      value,
      allowedHosts,
      placement,
    });
  }

  bind(instanceId: string, slots: Record<string, string | null>) {
    return this.call('PUT', `/instances/${instanceId}/bindings`, { slots });
  }

  previewBind(paneId: string, slots: Record<string, string | null>) {
    return this.call('PUT', `/panes/${paneId}/preview-bindings`, { slots });
  }
}

export interface User {
  email: string;
  cookie: string;
  app: App;
}

/** Unique enough for test addresses (not a secret, so no crypto needed). */
export const uniqueId = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/**
 * A fresh, invited, signed-in user (not yet in a browser context), on Pro unless `plan` says
 * otherwise: the plan the specs were written for (FR-12.7).
 */
export async function newUser(
  request: APIRequestContext,
  label = 'user',
  plan: 'free' | 'pro' | 'max' | 'ultra' = 'pro',
): Promise<User> {
  const email = `e2e-${label}-${uniqueId()}@e2e.dotpane.test`;
  invite(email);
  if (plan !== 'free') setPlan(email, plan);
  const cookie = await signIn(request, email);
  return { email, cookie, app: new App(request, cookie) };
}

/** Chart.js at the version the Chart template pins, served from node_modules (TEST-PLAN §7 R-16). */
const CHART_JS = {
  url: 'https://cdn.jsdelivr.net/npm/chart.js@4.6.1/dist/chart.umd.min.js',
  body: readFileSync(
    new URL('../../../node_modules/chart.js/dist/chart.umd.min.js', import.meta.url),
  ),
};
const LOCAL = new Set([new URL(APP_URL).origin, USERCONTENT_ORIGIN, new URL(MAILPIT_URL).origin]);

export const test = base.extend<{ user: User; signedIn: Page; blockedRequests: string[] }>({
  /**
   * TEST-PLAN §7 R-16: the stack has no internet. Local origins pass; the pinned Chart.js is
   * served from node_modules; every other request is aborted and recorded, and the test fails
   * if any was. Specs that expect blocked attempts (hostile panes) read the list instead.
   * A pane's own direct call (SEC-27: a call without a secret first tries the browser, to a host
   * its frame's CSP allows) is refused like an API that doesn't allow browser calls, so it falls
   * back to the proxy as the specs expect; it isn't a stray request. TC-E2E-037 checks the
   * direct path itself.
   */
  blockedRequests: [
    async ({ context }, use, testInfo) => {
      const blocked: string[] = [];
      await context.route('**/*', async (route) => {
        const url = route.request().url();
        if (url === CHART_JS.url) {
          await route.fulfill({ contentType: 'text/javascript', body: CHART_JS.body });
          return;
        }
        const origin = (() => {
          try {
            return new URL(url).origin;
          } catch {
            return '';
          }
        })();
        if (LOCAL.has(origin) || url.startsWith('data:') || url.startsWith('blob:')) {
          await route.fallback();
          return;
        }
        const from = (() => {
          try {
            return new URL(route.request().frame().url()).origin;
          } catch {
            return '';
          }
        })();
        if (from === USERCONTENT_ORIGIN && route.request().resourceType() === 'fetch') {
          await route.abort('failed');
          return;
        }
        blocked.push(url);
        await route.abort('blockedbyclient');
      });
      await use(blocked);
      if (!testInfo.tags.includes('@expects-blocked'))
        expect(blocked, 'requests to non-local hosts (R-16)').toEqual([]);
    },
    { auto: true },
  ],
  user: async ({ request }, use) => {
    await use(await newUser(request));
  },
  /** `page`, with the user's session cookie. */
  signedIn: async ({ page, context, user }, use) => {
    await addSession(context, user.cookie);
    await use(page);
  },
});

export { expect };

/**
 * Waits until React has hydrated `target`. Server-rendered pages with no data to load (sign-in)
 * are visible before hydration: a click then is lost, and text filled in is reset to the
 * controlled input's empty state (seen in WebKit).
 *
 * "Hydrated" means committed. React tags the element (`__reactProps`, `__reactFiber`) while it
 * renders the hydration, before the commit, and a click in that gap sends nothing (TC-E2E-003,
 * Firefox, in the deploy gate). So this follows the element's fiber to its root and waits until
 * the root's committed state says it is no longer dehydrated. The app has no Suspense boundary
 * (nothing hydrates separately from the root). `=== false` on purpose: if React renames the
 * field, this times out instead of passing.
 */
export async function hydrated(target: Locator): Promise<void> {
  await expect
    .poll(() =>
      target.evaluate((el) => {
        interface Fiber {
          tag: number;
          return: Fiber | null;
          stateNode: unknown;
          memoizedState: unknown;
        }
        const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
        if (key === undefined) return false;
        let top = (el as unknown as Record<string, Fiber>)[key];
        while (top?.return) top = top.return;
        const HOST_ROOT = 3;
        if (top?.tag !== HOST_ROOT) return false;
        const committed = (top.stateNode as { current?: Fiber }).current;
        return (
          (committed?.memoizedState as { isDehydrated?: boolean } | null)?.isDehydrated === false
        );
      }),
    )
    .toBe(true);
}

export interface TestEvent {
  at: number;
  context: string;
  title: string;
  type: 'mount' | 'ready' | 'log' | 'error' | 'fetch' | 'stopped' | 'rejected';
  detail?: unknown;
}

/** window.__dpTestEvents (TEST-PLAN §6.7), in E2E builds only. */
export function testEvents(page: Page): Promise<TestEvent[]> {
  return page.evaluate(
    () => (window as unknown as { __dpTestEvents?: TestEvent[] }).__dpTestEvents ?? [],
  );
}
