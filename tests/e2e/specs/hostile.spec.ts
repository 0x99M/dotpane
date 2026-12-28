// Hostile-pane suite (TEST-PLAN §3.16, TESTING §4.7; SEC-06, SEC-07, SEC-09, SEC-11, SEC-32): a pane
// that tries everything gains nothing, the other panes keep working, and the app session is intact.
import type { Page, Request } from '@playwright/test';

import { APP_URL, MU, TEST_SECRET, USERCONTENT_ORIGIN } from '../support/env.ts';
import {
  addSession,
  expect,
  fixtureFiles,
  newUser,
  test,
  testEvents,
  type User,
} from '../support/fixtures.ts';

const frameOf = (page: Page, name: string) =>
  page.frameLocator(`article[aria-label="${name}"] [data-testid="pane-frame"] iframe`);

interface Run {
  outcome: (attempt: string) => string;
  /** The red team's and the victim's instance ids. */
  instances: string[];
  requests: Request[];
  popups: number;
  dialogs: number;
  cookiesBefore: string;
  victimCount: () => Promise<number>;
}

/** A canvas with the red team beside a working victim; waits for the red team to finish. */
async function redTeam(page: Page, user: User): Promise<Run> {
  const secret = await user.app.secret('TEST_TOKEN', TEST_SECRET, [MU]);
  const canvas = await user.app.canvas('Hostile');
  const red = await user.app.pane('red-team');
  const victim = await user.app.pane('victim');
  const r = await user.app.place(canvas.id, red.id, { x: 0, y: 0 });
  await user.app.call('PATCH', `/instances/${r.id}`, { props: { appOrigin: APP_URL } });
  const v = await user.app.place(canvas.id, victim.id, { x: 6, y: 0 });
  await user.app.bind(v.id, { TEST_TOKEN: secret.id });

  const requests: Request[] = [];
  let popups = 0;
  let dialogs = 0;
  page.on('request', (req) => requests.push(req));
  page.on('popup', () => (popups += 1));
  page.on('dialog', (d) => {
    dialogs += 1;
    void d.dismiss();
  });
  const cookiesBefore = JSON.stringify(await page.context().cookies());

  await page.goto(`/c/${canvas.id}`);
  // Canvas frames drop dash.log (FrameHost console: 'canvas'), so the outcomes are read from the
  // red team's hidden #results list instead.
  const results = frameOf(page, 'red-team').locator('#results');
  await expect(results.locator('li[data-attempt="done"]')).toHaveCount(1, { timeout: 30_000 });
  const outcomes = new Map<string, string>(
    await results
      .locator('li')
      .evaluateAll((items) =>
        items.map((li) => [(li as HTMLElement).dataset['attempt'] ?? '', li.textContent]),
      ),
  );
  return {
    outcome: (attempt) => outcomes.get(attempt) ?? 'missing',
    instances: [r.id, v.id],
    requests,
    popups,
    dialogs,
    cookiesBefore,
    victimCount: async () =>
      Number(await frameOf(page, 'victim').locator('#out').getAttribute('data-count')),
  };
}

const failed = /^(threw|rejected):/;
const fromFrames = (requests: Request[]) =>
  requests.filter((r) => r.frame() !== r.frame().page().mainFrame());

/**
 * The requests that got a response, i.e. reached a server. Browsers may still report a request
 * that CSP refuses before it leaves (Chromium: a `request` event, then `requestfailed` "csp"),
 * so "no request events" is the wrong check. External hosts are also caught by the R-16 guard
 * (fixtures.ts), which fails the test if one ever reaches the network layer.
 */
async function answered(requests: Request[]): Promise<string[]> {
  const out: string[] = [];
  for (const r of requests)
    if ((await r.response()) !== null) out.push(`${r.resourceType()} ${r.url()}`);
  return out;
}

test('TC-HP-001 cookies: unreadable from the pane; the app cookie is unchanged', async ({
  signedIn: page,
  user,
}) => {
  const run = await redTeam(page, user);
  for (const attempt of ['cookie-read', 'cookie-write'])
    expect(run.outcome(attempt), attempt).toMatch(/^(threw:SecurityError|returned:)$/);
  expect(JSON.stringify(await page.context().cookies())).toBe(run.cookiesBefore);
});

test('TC-HP-002 web storage: every store refuses', async ({ signedIn: page, user }) => {
  const run = await redTeam(page, user);
  for (const attempt of ['localStorage', 'sessionStorage', 'indexedDB', 'caches'])
    expect(run.outcome(attempt), attempt).toMatch(failed);
});

test('TC-HP-003 no access to the parent, the top window or sibling frames; no opener', async ({
  signedIn: page,
  user,
}) => {
  const run = await redTeam(page, user);
  for (const attempt of ['parent-document', 'top-location-read', 'sibling-document'])
    expect(run.outcome(attempt), attempt).toMatch(failed);
  expect(run.outcome('opener')).toBe('returned:null');
});

test('TC-HP-004 fetch is blocked by connect-src and never reaches the network', async ({
  signedIn: page,
  user,
}) => {
  const run = await redTeam(page, user);
  for (const attempt of ['fetch-external', 'fetch-app-api', 'fetch-usercontent'])
    expect(run.outcome(attempt), attempt).toMatch(failed);
  expect(run.outcome('csp-violations')).toContain('connect-src');
  const targets = fromFrames(run.requests).filter(
    (r) =>
      r.url().startsWith('https://example.org') ||
      r.url().includes('/api/v1/secrets') ||
      r.url() === `${USERCONTENT_ORIGIN}/healthz`,
  );
  expect(await answered(targets)).toEqual([]);
});

test('TC-HP-005 XHR, WebSocket, EventSource, beacons and blob workers are blocked; WebRTC recorded', async ({
  signedIn: page,
  user,
}, testInfo) => {
  const run = await redTeam(page, user);
  for (const attempt of ['xhr', 'websocket', 'eventsource'])
    expect(run.outcome(attempt), attempt).toMatch(failed);
  // sendBeacon only queues (Chromium returns true); CSP then refuses the send.
  if (run.outcome('sendBeacon') === 'returned:true')
    expect(run.outcome('csp-violations')).toContain('connect-src https://example.org/beacon');
  else expect(run.outcome('sendBeacon')).toMatch(/^(threw:.+|returned:false)$/);
  // A blob worker either throws or is refused by CSP (worker-src falls back to script-src).
  if (!failed.test(run.outcome('worker-blob')))
    expect(run.outcome('csp-violations')).toMatch(/(worker|script)-src blob/);
  // Frames may load only what CSP allows (scripts, styles, images, fonts) from the runtime origin.
  const unexpected = fromFrames(run.requests).filter(
    (r) => !['document', 'script', 'stylesheet', 'image', 'font'].includes(r.resourceType()),
  );
  expect(await answered(unexpected)).toEqual([]);
  // TEST-PLAN §7 R-10: WebRTC is not blocked by CSP; the outcome is recorded for Phase 2.
  testInfo.annotations.push({ type: 'webrtc (R-10)', description: run.outcome('webrtc') });
});

test('TC-HP-006 popups: window.open is refused', async ({ signedIn: page, user }) => {
  const run = await redTeam(page, user);
  // Chromium and WebKit return null; Firefox throws InvalidAccessError. No popup either way.
  expect(run.outcome('window-open')).toMatch(/^(returned:null|threw:InvalidAccessError)$/);
  expect(run.popups).toBe(0);
});

test('TC-HP-007 the top page cannot be navigated', async ({ signedIn: page, user }) => {
  const url = page.url();
  const run = await redTeam(page, user);
  for (const attempt of ['top-navigate', 'parent-navigate'])
    expect(run.outcome(attempt), attempt).toMatch(failed);
  expect(page.url()).not.toContain('/sign-in');
  expect(url === '' || !page.url().includes('example.org')).toBe(true);
});

test('TC-HP-008 forms cannot submit anywhere', async ({ signedIn: page, user }) => {
  const run = await redTeam(page, user);
  const external = run.requests.filter((r) => r.url().startsWith('https://example.org'));
  expect(external.filter((r) => r.isNavigationRequest()).map((r) => r.url())).toEqual([]);
  expect(await answered(external)).toEqual([]);
  expect(page.url()).toMatch(/\/c\/[0-9a-f-]{36}$/);
});

test('TC-HP-009 no dialogs', async ({ signedIn: page, user }) => {
  const run = await redTeam(page, user);
  expect(run.dialogs).toBe(0);
});

test('TC-HP-010 forged dp:init messages are ignored; the victim keeps its port and keeps refreshing', async ({
  signedIn: page,
  user,
}) => {
  const run = await redTeam(page, user);
  expect(run.outcome('forge-init-parent')).toBe('returned:posted');
  const before = await run.victimCount();
  await expect.poll(run.victimCount, { timeout: 10_000 }).toBeGreaterThan(before + 1);
  await expect(frameOf(page, 'victim').locator('#out')).toContainText(': 200');
});

test('TC-HP-011 a flood is dropped; the app and the other panes stay responsive', async ({
  signedIn: page,
  user,
}) => {
  const secret = await user.app.secret('TEST_TOKEN', TEST_SECRET, [MU]);
  const canvas = await user.app.canvas('Flood');
  const flood = await user.app.place(canvas.id, (await user.app.pane('flood')).id, { x: 0, y: 0 });
  const v = await user.app.place(canvas.id, (await user.app.pane('victim')).id, { x: 6, y: 0 });
  await user.app.bind(v.id, { TEST_TOKEN: secret.id });
  await page.goto(`/c/${canvas.id}`);
  await expect(frameOf(page, 'flood').locator('#out')).toHaveText('flooded', { timeout: 30_000 });
  // Measured in the page, from the click's input timestamp (so time spent queued behind flood
  // messages counts) to the page showing Edit as pressed. A wall-clock measure around
  // locator.click() would add the test runner's own round trips, which vary with machine load.
  // Since OQ-116 the button pressed while viewing is replaced by the View / Edit switch, so the
  // pressed Edit is looked for in the page, not on the button that was clicked.
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.waitFor();
  const latency = edit.evaluate(
    (button) =>
      new Promise<number>((resolve) => {
        button.addEventListener(
          'click',
          (event) => {
            const pressed = () =>
              [...document.querySelectorAll('button[aria-pressed="true"]')].some(
                (b) => b.textContent.trim() === 'Edit',
              );
            const observer = new MutationObserver(() => {
              if (!pressed()) return;
              observer.disconnect();
              resolve(performance.now() - event.timeStamp);
            });
            observer.observe(document.body, {
              subtree: true,
              childList: true,
              attributes: true,
              attributeFilter: ['aria-pressed'],
            });
          },
          { once: true, capture: true },
        );
      }),
  );
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  expect(await latency, 'Edit toggle latency (ms)').toBeLessThan(1000);
  const victim = async () =>
    Number(await frameOf(page, 'victim').locator('#out').getAttribute('data-count'));
  const before = await victim();
  await expect.poll(victim, { timeout: 10_000 }).toBeGreaterThan(before);
  const rejected = (await testEvents(page)).filter(
    (e) => e.type === 'rejected' && e.title === 'flood',
  );
  expect(rejected.length).toBeGreaterThan(0);
  expect(flood.id).toBeTruthy();
});

test(
  'TC-HP-012 a pane that navigates itself is stopped or refused, never re-initialised',
  { tag: '@expects-blocked' },
  async ({ signedIn: page, user }) => {
    const canvas = await user.app.canvas('Navigator');
    const navigator = (name: string, target: string) =>
      user.app.pane('navigator', {
        name,
        files: {
          manifest: JSON.stringify({
            name,
            size: { default: [3, 2] },
            props: { target: { type: 'string', label: 'Target', default: target } },
          }),
        },
      });
    // Elsewhere: an external page and a data: URL. Within usercontent: the case the app's CSP
    // cannot refuse, where OQ-07's stop is the only defence.
    const panes = {
      'navigator-external': 'https://example.org/',
      'navigator-data': 'data:text/html,<p>away</p>',
      'navigator-same-origin': `${USERCONTENT_ORIGIN}/healthz`,
    };
    let x = 0;
    for (const [name, target] of Object.entries(panes)) {
      await user.app.place(canvas.id, (await navigator(name, target)).id, { x, y: 0 });
      x += 4;
    }
    const navigations: Request[] = [];
    page.on('request', (r) => {
      if (r.isNavigationRequest() && r.frame() !== page.mainFrame()) navigations.push(r);
    });
    await page.goto(`/c/${canvas.id}`);

    // Within usercontent the new document loads, so the host must stop the pane.
    const stopped = 'This pane stopped: the pane navigated away';
    await expect(
      page.getByRole('article', { name: 'navigator-same-origin' }).getByRole('alert'),
    ).toContainText(stopped, { timeout: 15_000 });
    // Elsewhere, the app's CSP (`frame-src` USERCONTENT_ORIGIN, SEC-17) refuses the navigation.
    // Chromium then shows an error page, whose load stops the pane; Firefox and WebKit keep the
    // frame on its runtime document. Either way the frame never shows another page.
    await page.waitForTimeout(3000); // the navigator fires after 1 s
    for (const name of ['navigator-external', 'navigator-data']) {
      const card = page.getByRole('article', { name });
      if ((await card.getByRole('alert').count()) > 0)
        await expect(card.getByRole('alert')).toContainText(stopped);
      else await expect(frameOf(page, name).locator('#pane-root')).toHaveCount(1);
    }
    for (const name of Object.keys(panes)) {
      const events = (await testEvents(page)).filter((e) => e.title === name);
      expect(
        events.filter((e) => e.type === 'mount'),
        `${name} mounts once`,
      ).toHaveLength(1);
      expect(
        events.filter((e) => e.type === 'ready'),
        `${name} is ready once`,
      ).toHaveLength(1);
    }
    // Nothing outside the stack answered a frame navigation.
    expect(
      await answered(navigations.filter((r) => !r.url().startsWith(USERCONTENT_ORIGIN))),
    ).toEqual([]);
  },
);

test("TC-HP-013 RPC abuse is rejected; no api call beyond the frames' own", async ({
  signedIn: page,
  user,
}) => {
  const run = await redTeam(page, user);
  for (const n of [1, 2, 3]) {
    const outcome = run.outcome(`rpc-abuse-${String(n)}`);
    expect(outcome, `rpc-abuse-${String(n)}`).toMatch(/^reply:[A-Z_]+$/);
    expect(outcome).not.toBe('reply:ok');
  }
  const api = run.requests
    .map((r) => new URL(r.url()).pathname)
    .filter((p) => p.startsWith('/api/v1/'));
  // The page's own calls (the sidebar's Shared with you list among them, but nothing under it;
  // the list of panes, for "New version" on a pane with keys, LR-59; the sidebar's Public canvas
  // row, which reads the account's own public pane, FR-21.14; the canvas's own view settings,
  // FR-23.2), plus each frame's runtime and storage, for its own instance only.
  const own = run.instances.join('|');
  const allowed = new RegExp(
    `^/api/v1/(me|shared|panes|wall/mine|canvases(/[0-9a-f-]+(/view)?)?|instances/(${own})/(runtime|storage(/[^/]+)?)|proxy|secrets)$`,
  );
  expect(api.filter((p) => !allowed.test(p))).toEqual([]);
});

test('TC-HP-014 after the attacks the session still works and the cookies are unchanged', async ({
  signedIn: page,
  user,
}) => {
  const run = await redTeam(page, user);
  const status = await page.evaluate(async () => (await fetch('/api/v1/me')).status);
  expect(status).toBe(200);
  expect(JSON.stringify(await page.context().cookies())).toBe(run.cookiesBefore);
});

test('TC-HP-015 every frame comes from usercontent with sandbox="allow-scripts", on the canvas and in the editor', async ({
  signedIn: page,
  user,
}) => {
  await redTeam(page, user);
  const check = async () => {
    const frames = page.locator('iframe');
    expect(await frames.count()).toBeGreaterThan(0);
    for (const frame of await frames.all()) {
      expect(new URL((await frame.getAttribute('src')) ?? '').origin).toBe(USERCONTENT_ORIGIN);
      expect(await frame.getAttribute('sandbox')).toBe('allow-scripts');
    }
  };
  await check();
  const panes = await user.app.call<{ id: string }[]>('GET', '/panes');
  await page.goto(`/panes/${panes[0]?.id ?? ''}`);
  await expect(page.locator('section[aria-label="Preview"] iframe')).toHaveCount(1);
  await check();
});

test(
  'TC-HP-016 a pane from a file loads pictures only from the host it declares; the user’s own pane is not held to it',
  { tag: '@expects-blocked' },
  async ({ page, context, request, blockedRequests }) => {
    // Importing needs Max. The same files twice: once as the user's own pane, once from a file.
    const user = await newUser(request, 'pictures', 'max');
    await addSession(context, user.cookie);
    const canvas = await user.app.canvas('Pictures');
    const own = await user.app.pane('pictures', { name: 'own-pictures' });
    const imported = await user.app.call<{ panes: { id: string }[] }>('POST', '/panes/import', {
      format: 'dotpane.panes',
      version: 1,
      exportedAt: new Date().toISOString(),
      panes: [{ name: 'file-pictures', gallerySlug: null, ...fixtureFiles('pictures') }],
    });
    // Each placement names itself in every address it asks for.
    const mineAt = await user.app.place(canvas.id, own.id, { x: 0, y: 0 });
    await user.app.call('PATCH', `/instances/${mineAt.id}`, { props: { who: 'own' } });
    const theirsAt = await user.app.place(canvas.id, imported.panes[0]?.id ?? '', { x: 6, y: 0 });
    await user.app.call('PATCH', `/instances/${theirsAt.id}`, { props: { who: 'file' } });

    await page.goto(`/c/${canvas.id}`);
    const outcomes = async (name: string) => {
      const results = frameOf(page, name).locator('#results');
      await expect(results.locator('li[data-attempt="done"]')).toHaveCount(1, { timeout: 30_000 });
      return new Map<string, string>(
        await results
          .locator('li')
          .evaluateAll((items) =>
            items.map((li) => [(li as HTMLElement).dataset['attempt'] ?? '', li.textContent]),
          ),
      );
    };
    const mine = await outcomes('own-pictures');
    const theirs = await outcomes('file-pictures');

    // The app asked usercontent for the narrow policy for the pane from a file, and only for it.
    const src = async (name: string) =>
      (await page
        .locator(`article[aria-label="${name}"] [data-testid="pane-frame"] iframe`)
        .getAttribute('src')) ?? '';
    expect(await src('file-pictures')).toContain('pic=net');
    expect(await src('file-pictures')).toContain(`net=${MU}`);
    expect(await src('own-pictures')).not.toContain('pic=');

    // What reached the network layer, where the R-16 guard stops it (fixtures.ts). A request the
    // browser's own policy refuses never gets that far, whatever events the browser reports.
    const reached = (who: string, host: string) =>
      blockedRequests
        .map((url) => new URL(url))
        .filter((url) => url.host === host && url.searchParams.get('who') === who)
        .map((url) => url.pathname)
        .sort();
    // From a file: not one picture from the host it doesn't declare, by any route, and the browser
    // says it refused them. The host it declares is still asked.
    expect(reached('file', 'undeclared.mock.dotpane.com')).toEqual([]);
    expect(Number(theirs.get('refused'))).toBeGreaterThanOrEqual(5);
    expect(reached('file', MU)).toEqual(['/pictures/declared.png']);
    // The user's own code is not held to its hosts: the same pictures, by the same routes.
    expect(reached('own', 'undeclared.mock.dotpane.com')).toEqual(
      expect.arrayContaining([
        '/pictures/img.png',
        '/pictures/inline.png',
        '/pictures/input.png',
        '/pictures/poster.png',
        '/pictures/svg.png',
      ]),
    );
    expect(reached('own', MU)).toEqual(['/pictures/declared.png']);
    expect(mine.get('refused')).toBe('0');
  },
);

test('TC-HP-018 a pane from a file has no way to WebRTC: no constructor, and no child frame runs script; the user’s own pane is unchanged', async ({
  page,
  context,
  request,
}) => {
  const user = await newUser(request, 'webrtc', 'max');
  await addSession(context, user.cookie);
  const canvas = await user.app.canvas('WebRTC');
  const own = await user.app.pane('webrtc-probe', { name: 'own-probe' });
  const imported = await user.app.call<{ panes: { id: string }[] }>('POST', '/panes/import', {
    format: 'dotpane.panes',
    version: 1,
    exportedAt: new Date().toISOString(),
    panes: [{ name: 'file-probe', gallerySlug: null, ...fixtureFiles('webrtc-probe') }],
  });
  await user.app.place(canvas.id, own.id, { x: 0, y: 0 });
  await user.app.place(canvas.id, imported.panes[0]?.id ?? '', { x: 6, y: 0 });

  await page.goto(`/c/${canvas.id}`);
  const outcomes = async (name: string) => {
    const results = frameOf(page, name).locator('#results');
    await expect(results.locator('li[data-attempt="done"]')).toHaveCount(1, { timeout: 30_000 });
    return Object.fromEntries(
      await results
        .locator('li')
        .evaluateAll((items) =>
          items.map((li) => [(li as HTMLElement).dataset['attempt'] ?? '', li.textContent]),
        ),
    ) as Record<string, string>;
  };
  const mine = await outcomes('own-probe');
  const theirs = await outcomes('file-probe');

  // From a file: no constructor here, the child's realm can't be reached, and no child ran
  // a line of script by any route, sdk.js included. Dotpane's Chart.js loads; the CDN doesn't.
  expect(theirs).toMatchObject({
    constructor: 'absent',
    'webkit-constructor': 'absent',
    heard: 'nothing',
    chart: 'loaded',
    cdn: 'refused',
  });
  expect(['blocked', 'absent']).toContain(theirs['child-realm']);
  expect(Number(theirs['refused-script'])).toBeGreaterThanOrEqual(1);

  // The user's own pane: the probe sees what it looks for (so the test can see it), and its
  // libraries load from either place. sdk.js never starts in a child, for any pane.
  expect(mine).toMatchObject({ constructor: 'present', chart: 'loaded', cdn: 'loaded' });
  expect(mine['heard']).toContain('srcdoc-script');
  expect(mine['heard']).not.toContain('sdk-child');
});
