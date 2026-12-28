// @vitest-environment happy-dom
// The canvas page (UI-BASIC §3.2) against a stateful fake api, with FrameHost replaced by a
// recorder: pane states, live props and resize without remounting (FR-05.3), a pane's options
// (FR-05.2; a dialog since OQ-116), layout save and conflict (FR-03.4), add pane (FR-05.1), canvas settings and
// rename (FR-02.1/2.2), and the stacked view under 768px (FR-03.5).
import type * as FrameHostModule from '@dotpane/frame-host';
import type { FrameSize } from '@dotpane/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../../components/RuntimeContext.tsx';
import { choose, meBody, problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { CanvasView, CONFLICT_MESSAGE } from './CanvasView.tsx';
import { InstanceUpdateDialog } from './InstanceUpdateDialog.tsx';

interface MountOptionsSeen {
  runtimeUrl: string;
  title: string;
  context: unknown;
  props: Record<string, unknown>;
  theme: Record<string, string>;
  size: FrameSize;
  limits: { minRefreshSeconds: number };
  console: string;
}

const harness = vi.hoisted(() => {
  class FakeHost {
    options: MountOptionsSeen | undefined;
    props: Record<string, unknown>[] = [];
    sizes: FrameSize[] = [];
    destroyed = false;
    readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    mount(container: HTMLElement, options: MountOptionsSeen) {
      this.options = options;
      // A stand-in element: happy-dom would try to load a real iframe.
      const frame = document.createElement('div');
      frame.title = options.title;
      frame.dataset['fakeFrame'] = '';
      container.append(frame);
      harness.hosts.push(this);
      return frame;
    }
    on(event: string, listener: (...args: unknown[]) => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
      return () => undefined;
    }
    fire(event: string, ...args: unknown[]) {
      for (const l of this.listeners.get(event) ?? []) l(...args);
    }
    setProps(props: Record<string, unknown>) {
      this.props.push(props);
    }
    resize(size: FrameSize) {
      this.sizes.push(size);
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return {
    FakeHost,
    hosts: [] as InstanceType<typeof FakeHost>[],
    narrow: false,
    push: vi.fn(),
    replace: vi.fn(),
  };
});

vi.mock('@dotpane/frame-host', async (importOriginal) => ({
  ...(await importOriginal<typeof FrameHostModule>()),
  FrameHost: harness.FakeHost,
}));
vi.mock('../../lib/dom-hooks.ts', () => ({
  NARROW_QUERY: '(max-width: 767.98px)',
  useMediaQuery: () => harness.narrow,
  useElementWidth: () => 1200,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/c/x',
  useRouter: () => ({ push: harness.push, replace: harness.replace }),
}));

setupDom();

const C = '01930000-0000-7000-8000-0000000000c1';
const A = '01930000-0000-7000-8000-0000000000a1'; // Weather: TOKEN bound, a title prop
const B = '01930000-0000-7000-8000-0000000000b1'; // Chart: no secrets
const P = '01930000-0000-7000-8000-0000000000f1';
const S1 = '01930000-0000-7000-8000-0000000000e1';
// The copies Duplicate makes, in order (OQ-132).
const D1 = '01930000-0000-7000-8000-0000000000d1';
const D2 = '01930000-0000-7000-8000-0000000000d2';
const RUNTIME_URL = 'https://uc.test/runtime/v1/abcdef0123456789/frame.html';

const host = 'api.example.com';
const weatherManifest = {
  name: 'Weather',
  size: { default: [4, 3], min: [2, 2], max: [8, 8] },
  props: { title: { type: 'string', label: 'Title', default: 'Hi' } },
  secrets: { TOKEN: { label: 'Token', hosts: [host], required: true } },
  network: [host],
};
const chartManifest = {
  name: 'Chart',
  size: { default: [4, 3] },
  props: {},
  secrets: {},
  network: [],
};

function instance(id: string, paneName: string, at: { x: number; y: number }, extra = {}) {
  return {
    id,
    paneId: P,
    paneName,
    versionNumber: 1,
    x: at.x,
    y: at.y,
    w: 4,
    h: 3,
    props: {},
    bindings: {},
    ...extra,
  };
}

type Inst = ReturnType<typeof instance>;

/** A stateful fake of the canvas endpoints the page uses. */
function server(
  instances: Inst[],
  options: {
    putLayout?: 'conflict';
    declared?: readonly string[];
    held?: boolean;
    /** LR-64: Weather's key goes in the address. */
    keyInUrl?: boolean;
    /** OQ-116: Chart's manifest turns the card off. */
    noCard?: boolean;
    /** OQ-121: the placed pane is a copy of this Gallery pane. */
    fromGallery?: string;
    /** OQ-132: Duplicate makes D1, then D2; this is given the request and says which version the copy runs. */
    duplicate?: (body: unknown) => number;
  } = {},
) {
  const state = {
    canvas: {
      id: C,
      name: 'Home',
      kind: 'dashboard' as 'dashboard' | 'board',
      columns: 12,
      cellHeight: 64,
      position: 0,
      instanceCount: instances.length,
      layoutVersion: 5,
      instances,
      sections: [] as unknown[],
    },
    getCount: 0,
    // LR-51: Chart's pane is a copy whose listing Dotpane removed, until it is kept.
    held: options.held === true,
  };
  // What the api answers to `?frame=1` (SEC-32): `declared` for a pane someone else wrote.
  const runtime = (
    id: string,
    manifest: unknown,
    props: Record<string, unknown>,
    bound: string[],
  ) => ({
    status: 200,
    body: {
      versionNumber: 1,
      html: '<p>x</p>',
      css: '',
      js: '',
      manifest,
      props,
      boundSlots: bound,
      pictures: options.declared?.includes(id) === true ? 'declared' : 'any',
    },
  });
  const summary = () =>
    Object.fromEntries(
      Object.entries(state.canvas).filter(([key]) => key !== 'instances' && key !== 'sections'),
    );
  // The copies Duplicate makes (OQ-132) run and take settings and keys like any placement.
  const copies: Parameters<typeof stubApi>[0] = {};
  for (const id of [D1, D2]) {
    copies[`GET /api/v1/instances/${id}/runtime?frame=1`] = runtime(id, weatherManifest, {}, []);
    copies[`PATCH /api/v1/instances/${id}`] = {
      status: 200,
      body: instance(id, 'Weather', { x: 0, y: 0 }),
    };
    copies[`PUT /api/v1/instances/${id}/bindings`] = (call) => ({ status: 200, body: call.body });
  }
  const calls = stubApi({
    'GET /api/v1/me': { status: 200, body: meBody() },
    [`GET /api/v1/canvases/${C}`]: () => {
      state.getCount += 1;
      return { status: 200, body: state.canvas };
    },
    [`GET /api/v1/instances/${A}/runtime?frame=1`]: runtime(
      A,
      options.keyInUrl === true
        ? {
            ...weatherManifest,
            secrets: { TOKEN: { ...weatherManifest.secrets.TOKEN, in: 'url' } },
          }
        : weatherManifest,
      { title: 'Hi' },
      ['TOKEN'],
    ),
    // LR-64: a pane someone else wrote only reads unless the user says otherwise.
    [`GET /api/v1/panes/${P}/write-hosts`]: {
      status: 200,
      body: { applies: options.declared?.includes(A) === true, hosts: [] },
    },
    [`PUT /api/v1/panes/${P}/write-hosts`]: (call) => ({
      status: 200,
      body: { applies: true, hosts: (call.body as { hosts: string[] }).hosts },
    }),
    [`PATCH /api/v1/secrets/${S1}`]: (call) => ({
      status: 200,
      body: {
        id: S1,
        name: 'GITHUB',
        hint: 'gh…1234',
        weak: false,
        allowedHosts: [host],
        placement: (call.body as { placement: string }).placement,
        bindingCount: 1,
        lastUsedAt: null,
      },
    }),
    [`GET /api/v1/instances/${B}/runtime?frame=1`]: () =>
      state.held
        ? { status: 409, body: problem(409, 'PANE_HELD', 'Dotpane removed this pane.') }
        : runtime(
            B,
            options.noCard === true ? { ...chartManifest, card: false } : chartManifest,
            {},
            [],
          ),
    [`POST /api/v1/panes/${P}/keep`]: () => {
      state.held = false;
      return { status: 204 };
    },
    [`PUT /api/v1/canvases/${C}/layout`]: (call) => {
      if (options.putLayout === 'conflict')
        return { status: 409, body: problem(409, 'LAYOUT_CONFLICT', 'stale') };
      const body = call.body as { layoutVersion: number; items: { instanceId: string }[] };
      state.canvas = { ...state.canvas, layoutVersion: body.layoutVersion + 1 };
      return { status: 200, body: { layoutVersion: state.canvas.layoutVersion } };
    },
    [`PATCH /api/v1/canvases/${C}`]: (call) => {
      state.canvas = { ...state.canvas, ...(call.body as object) };
      return { status: 200, body: summary() };
    },
    [`DELETE /api/v1/canvases/${C}`]: { status: 204 },
    [`PATCH /api/v1/instances/${A}`]: (call) => ({
      status: 200,
      body: { ...instances[0], ...(call.body as object) },
    }),
    [`PUT /api/v1/instances/${A}/bindings`]: (call) => ({
      status: 200,
      body: { slots: (call.body as { slots: Record<string, string> }).slots },
    }),
    // LR-59: Weather has a key and runs v1; v3 waits, adding a host.
    [`GET /api/v1/instances/${A}/update`]: {
      status: 200,
      body: { version: 3, addedHosts: ['evil.example.com'], addedSlots: [] },
    },
    [`POST /api/v1/instances/${A}/update`]: () => {
      state.canvas = {
        ...state.canvas,
        instances: state.canvas.instances.map((i) => (i.id === A ? { ...i, versionNumber: 3 } : i)),
      };
      return { status: 200, body: { ...instances[0], versionNumber: 3 } };
    },
    [`DELETE /api/v1/instances/${B}`]: () => {
      state.canvas = {
        ...state.canvas,
        instances: state.canvas.instances.filter((i) => i.id !== B),
      };
      return { status: 204 };
    },
    'GET /api/v1/secrets': {
      status: 200,
      body: [
        {
          id: S1,
          name: 'GITHUB',
          hint: 'gh…1234',
          weak: false,
          allowedHosts: [host],
          placement: 'header',
          bindingCount: 0,
          lastUsedAt: null,
        },
      ],
    },
    'GET /api/v1/panes': {
      status: 200,
      body: [
        {
          id: P,
          name: 'Weather',
          latestVersionNumber: 3,
          updatedAt: '2026-11-01T00:00:00.000Z',
          usedOnCanvases: 1,
          gallerySlug: options.fromGallery ?? null,
          locked: false,
          listing: null,
        },
        {
          id: B,
          name: 'Draft only',
          latestVersionNumber: null,
          updatedAt: '2026-11-01T00:00:00.000Z',
          usedOnCanvases: 0,
          gallerySlug: null,
          locked: false,
          listing: null,
        },
      ],
    },
    ...copies,
    [`POST /api/v1/canvases/${C}/instances`]: (call) => {
      if (options.duplicate !== undefined) {
        const body = call.body as { x: number; y: number; w: number; h: number };
        const copy = instance(
          state.canvas.instances.some((i) => i.id === D1) ? D2 : D1,
          'Weather',
          { x: body.x, y: body.y },
          { w: body.w, h: body.h, versionNumber: options.duplicate(call.body) },
        );
        state.canvas = {
          ...state.canvas,
          layoutVersion: state.canvas.layoutVersion + 1,
          instances: [...state.canvas.instances, copy],
        };
        return { status: 201, body: copy };
      }
      state.canvas = {
        ...state.canvas,
        layoutVersion: state.canvas.layoutVersion + 1,
        instances: [...state.canvas.instances, instance(B, 'Chart', { x: 0, y: 3 })],
      };
      return { status: 201, body: instance(B, 'Chart', { x: 0, y: 3 }) };
    },
  });
  return { calls, state };
}

const view = (safe = false) =>
  renderApp(
    <RuntimeProvider value={{ runtimeUrl: RUNTIME_URL }}>
      <CanvasView canvasId={C} safe={safe} />
    </RuntimeProvider>,
  );

const hostFor = (title: string) => harness.hosts.filter((h) => h.options?.title === title);
const card = (name: string) => screen.getByRole('article', { name });
/** The whole pane, while editing: drag it to move it, click it to choose it. */
const handleOf = async (name: string) =>
  within(await screen.findByRole('article', { name })).findByRole('button', {
    name: `Options for ${name}`,
  });
const toolsOf = (name: string) => screen.getByRole('toolbar', { name: `Tools for ${name}` });
/** While editing, a click on a pane chooses it, and Options is among its tools (OQ-132). */
const openOptions = async (name: string) => {
  await userEvent.click(await handleOf(name));
  await userEvent.click(within(toolsOf(name)).getByRole('button', { name: 'Options' }));
  return screen.getByRole('dialog', { name });
};
/** Why the last key or quick size did nothing, above the keys along the bottom. */
const notice = () =>
  screen.getByLabelText('Keys for the chosen pane').previousElementSibling?.textContent;
const layoutPuts = (calls: { method: string; url: string; body?: unknown }[]) =>
  calls
    .filter((c) => c.method === 'PUT' && c.url.endsWith('/layout'))
    .map((c) => (c.body as { items: unknown[] }).items);

beforeEach(() => {
  harness.hosts.length = 0;
  harness.narrow = false;
  harness.push.mockReset();
  harness.replace.mockReset();
});

describe('canvas page', () => {
  it('mounts one frame per pane with the runtime URL, context, props, theme, size and limits', async () => {
    server([
      instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 }, props: { title: 'Mine' } }),
      instance(B, 'Chart', { x: 4, y: 0 }),
    ]);
    view();
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    const weather = hostFor('Weather')[0]?.options;
    expect(weather).toMatchObject({
      // With the pane's manifest network, so its frame may call those hosts directly (SEC-27).
      runtimeUrl: `${RUNTIME_URL}?net=api.example.com`,
      context: { type: 'instance', instanceId: A },
      props: { title: 'Mine' },
      size: { cols: 4, rows: 3, width: 388, height: 180 },
      limits: { minRefreshSeconds: 15 },
      console: 'canvas',
    });
    expect(Object.keys(weather?.theme ?? {}).every((k) => k.startsWith('--dash-'))).toBe(true);
    expect(within(card('Weather')).getByTitle('Weather').dataset['fakeFrame']).toBe('');
    const grid = screen.getByTestId('canvas-grid');
    expect(grid.style.backgroundSize).toBe('100px 64px');
  });

  it('TC-RT-055 a pane someone else wrote is mounted with `pic=net`; the user’s own is not (SEC-32)', async () => {
    server(
      [
        instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 } }),
        instance(B, 'Chart', { x: 4, y: 0 }),
      ],
      // The api says so for both: one declares a host, the other none.
      { declared: [A, B] },
    );
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    expect(hostFor('Weather')[0]?.options?.runtimeUrl).toBe(
      `${RUNTIME_URL}?net=api.example.com&pic=net`,
    );
    expect(hostFor('Chart')[0]?.options?.runtimeUrl).toBe(`${RUNTIME_URL}?pic=net`);
  });

  it('TC-RT-055 the user’s own pane and a Gallery copy keep any https picture (SEC-32)', async () => {
    server([
      instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 } }),
      instance(B, 'Chart', { x: 4, y: 0 }),
    ]);
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    expect(hostFor('Weather')[0]?.options?.runtimeUrl).toBe(`${RUNTIME_URL}?net=api.example.com`);
    expect(hostFor('Chart')[0]?.options?.runtimeUrl).toBe(RUNTIME_URL);
  });

  it('needs a key: a card with the pane’s name instead of a frame; "Choose a key" opens its options; choosing one runs it', async () => {
    const { calls } = server([instance(A, 'Weather', { x: 0, y: 0 })]);
    view();
    const weather = await screen.findByRole('article', { name: 'Weather' });
    expect(
      await within(weather).findByText(/This pane needs a key before it can run:/u),
    ).toBeTruthy();
    // With no name bar, the card says which pane it is, and which key.
    expect(within(weather).getByText('Weather')).toBeTruthy();
    expect(within(weather).getByText('TOKEN')).toBeTruthy();
    expect(harness.hosts).toHaveLength(0);
    await userEvent.click(within(card('Weather')).getByRole('button', { name: 'Choose a key' }));
    const panel = screen.getByRole('dialog', { name: 'Weather' });
    // The options open as they are: no switch to Edit.
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
    await choose(await within(panel).findByLabelText('TOKEN (required)'), S1);
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    expect(calls.find((c) => c.url.endsWith('/bindings'))?.body).toEqual({ slots: { TOKEN: S1 } });
  });

  it('no saved version: tells the user to save one, with a link to the editor', async () => {
    server([instance(A, 'Weather', { x: 0, y: 0 }, { versionNumber: null })]);
    view();
    expect(
      await screen.findByText('Save a version of this pane in the editor first.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open editor' }).getAttribute('href')).toBe(
      `/panes/${P}`,
    );
    expect(harness.hosts).toHaveLength(0);
  });

  it('a pane that throws shows "This pane stopped" over its frame; Reload remounts it (FR-06.4)', async () => {
    server([instance(B, 'Chart', { x: 0, y: 0 })]);
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    harness.hosts[0]?.fire('error', { message: 'Error: boom' });
    const alert = await within(card('Chart')).findByRole('alert');
    expect(alert.textContent).toContain('This pane stopped: Error: boom');
    await userEvent.click(within(alert).getByRole('button', { name: 'Reload' }));
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    expect(harness.hosts[0]?.destroyed).toBe(true);
    expect(within(card('Chart')).queryByRole('alert')).toBeNull();
    harness.hosts[1]?.fire('stopped', { reason: 'navigated' });
    expect((await within(card('Chart')).findByRole('alert')).textContent).toContain(
      'the pane navigated away',
    );
  });

  it('View mode: a pane has no name bar and a click opens nothing; Edit mode: a click chooses it, and its options open from its tools, on a double click or on Enter', async () => {
    server([instance(B, 'Chart', { x: 0, y: 0 })]);
    view();
    const chart = await screen.findByRole('article', { name: 'Chart' });
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    // Viewing: only what the pane draws. Its name is the article's label, not text on screen.
    expect(within(chart).queryByText('Chart')).toBeNull();
    await userEvent.click(chart);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(chart).queryByRole('button', { name: 'Options for Chart' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = await openOptions('Chart');
    expect(within(dialog).getByText('Changes are saved as you make them.')).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: 'Open in editor' }).getAttribute('href')).toBe(
      `/panes/${P}`,
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // The whole pane is the handle; a click, or letting go after dragging it, opens nothing.
    const handle = within(card('Chart')).getByRole('button', { name: 'Options for Chart' });
    expect(handle.classList.contains('dp-drag-handle')).toBe(true);
    fireEvent.pointerDown(handle, { clientX: 10, clientY: 10 });
    fireEvent.click(handle, { clientX: 70, clientY: 40, detail: 1 });
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(handle);
    expect(screen.queryByRole('dialog')).toBeNull();
    // A double click opens them.
    await userEvent.dblClick(handle);
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Chart' })).getByRole('button', { name: 'Done' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    // From the keyboard, Enter opens it.
    handle.focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'Chart' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(within(card('Chart')).queryByRole('button', { name: 'Options for Chart' })).toBeNull();
  });

  it('a pane sits on a white, rounded card unless its manifest says `"card": false` (OQ-116)', async () => {
    server(
      [
        instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 } }),
        instance(B, 'Chart', { x: 4, y: 0 }),
      ],
      { noCard: true },
    );
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    const classes = (name: string) => [...card(name).classList];
    expect(classes('Weather')).toEqual(
      expect.arrayContaining(['bg-surface', 'rounded-pane', 'shadow-card', 'overflow-hidden']),
    );
    // Nothing of Dotpane's behind it: the pane's own background and corners are all there is.
    for (const drawn of ['bg-surface', 'rounded-pane', 'shadow-card', 'overflow-hidden'])
      expect(classes('Chart')).not.toContain(drawn);
  });

  it('props apply live without remounting, then save (FR-05.3)', async () => {
    const { calls } = server([instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 } })]);
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const title = await within(await openOptions('Weather')).findByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Rain');
    expect(harness.hosts[0]?.props.at(-1)).toEqual({ title: 'Rain' });
    expect(harness.hosts).toHaveLength(1);
    await waitFor(() => {
      expect(
        calls.filter((c) => c.method === 'PATCH' && c.url.includes('/instances/')).at(-1)?.body,
      ).toEqual({
        props: { title: 'Rain' },
      });
    });
  });

  it('size and position: a valid change resizes the frame and saves the whole layout; an overlap is refused', async () => {
    const { calls } = server([
      instance(B, 'Chart', { x: 0, y: 0 }),
      instance(A, 'Weather', { x: 4, y: 0 }, { bindings: { TOKEN: S1 } }),
    ]);
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const panel = await openOptions('Chart');
    const w = within(panel).getByLabelText('Width');
    await userEvent.clear(w);
    await userEvent.type(w, '6{Enter}');
    expect(within(panel).getByRole('alert').textContent).toBe('Overlaps another pane.');
    await userEvent.clear(w);
    await userEvent.type(w, '3{Enter}');
    await waitFor(() => {
      expect(hostFor('Chart')[0]?.sizes.at(-1)).toMatchObject({ cols: 3, rows: 3 });
    });
    await waitFor(
      () => {
        expect(calls.find((c) => c.method === 'PUT' && c.url.endsWith('/layout'))?.body).toEqual({
          layoutVersion: 5,
          items: [
            { instanceId: B, x: 0, y: 0, w: 3, h: 3 },
            { instanceId: A, x: 4, y: 0, w: 4, h: 3 },
          ],
        });
      },
      { timeout: 2000 },
    );
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('size and position: after a committed change the field keeps focus and shows the new value (NFR-04)', async () => {
    const { calls } = server([instance(B, 'Chart', { x: 0, y: 0 })]);
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const panel = await openOptions('Chart');
    const x = within(panel).getByLabelText<HTMLInputElement>('Column');
    await userEvent.clear(x);
    await userEvent.type(x, '5{Enter}');
    await waitFor(() => {
      expect(hostFor('Chart')[0]?.sizes.length).toBeGreaterThan(0);
    });
    expect(await screen.findByText('Saved')).toBeTruthy();
    const after = within(panel).getByLabelText<HTMLInputElement>('Column');
    expect(after.value).toBe('5');
    expect(document.activeElement).toBe(after);
    // Column 5 is the fifth: stored as 4 (OQ-121).
    expect(
      calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/layout')).at(-1)?.body,
    ).toMatchObject({ items: [{ instanceId: B, x: 4 }] });
  });

  it('TC-IN-011 a pane’s options show its picture or its letter, and a − and a + change its size and place one cell at a time (OQ-121)', async () => {
    const { calls } = server([instance(B, 'Chart', { x: 2, y: 0 })], { fromGallery: 'clock' });
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const panel = await openOptions('Chart');
    // A copy of a Gallery pane: the Gallery's picture, and a word on where it came from.
    await waitFor(() => {
      expect(panel.querySelector('img')?.getAttribute('src')).toBe('/pane-pictures/clock.webp');
    });
    expect(
      within(panel).getByText('From the Gallery · Changes are saved as you make them.'),
    ).toBeTruthy();

    const field = (name: string) => within(panel).getByLabelText<HTMLInputElement>(name);
    const press = (name: string) => userEvent.click(within(panel).getByRole('button', { name }));
    const knob = (name: string) => within(panel).getByRole<HTMLButtonElement>('button', { name });
    // Each button is named for what it does to the pane, and applies at once.
    await press('Wider');
    expect(field('Width').value).toBe('5');
    await press('Shorter');
    expect(field('Height').value).toBe('2');
    // The first column and the first row read 1; the layout stores them from 0.
    expect(field('Column').value).toBe('3');
    expect(field('Row').value).toBe('1');
    await press('Move left');
    await press('Move left');
    expect(field('Column').value).toBe('1');
    // Nothing is left of column 1 or above row 1.
    expect(knob('Move left').disabled).toBe(true);
    expect(knob('Move up').disabled).toBe(true);
    expect(knob('Narrower').disabled).toBe(false);
    await waitFor(
      () => {
        expect(
          calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/layout')).at(-1)?.body,
        ).toMatchObject({ items: [{ instanceId: B, x: 0, y: 0, w: 5, h: 2 }] });
      },
      { timeout: 2000 },
    );
    // A size can't go under one cell.
    await press('Shorter');
    expect(field('Height').value).toBe('1');
    expect(knob('Shorter').disabled).toBe(true);
  });

  it('a pane the user wrote shows its first letter in its options, with no word on the Gallery (OQ-121)', async () => {
    server([instance(B, 'Chart', { x: 0, y: 0 })]);
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const panel = await openOptions('Chart');
    expect(within(panel).getByText('Changes are saved as you make them.')).toBeTruthy();
    expect(panel.querySelector('img')).toBeNull();
    expect(within(panel).getByText('C', { selector: '[aria-hidden="true"]' })).toBeTruthy();
  });

  it(`a stale layout shows "${CONFLICT_MESSAGE}"; Reload takes the server's layout`, async () => {
    const { state } = server([instance(B, 'Chart', { x: 0, y: 0 })], { putLayout: 'conflict' });
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const x = within(await openOptions('Chart')).getByLabelText('Column');
    await userEvent.clear(x);
    await userEvent.type(x, '2{Enter}');
    const banner = await screen.findByText(
      CONFLICT_MESSAGE,
      { selector: 'span' },
      { timeout: 2000 },
    );
    expect(screen.getAllByText(CONFLICT_MESSAGE).length).toBeGreaterThanOrEqual(1);
    const gets = state.getCount;
    await userEvent.click(
      within(banner.parentElement ?? document.body).getByRole('button', { name: 'Reload' }),
    );
    await waitFor(() => {
      expect(screen.queryByText(CONFLICT_MESSAGE, { selector: 'span' })).toBeNull();
    });
    expect(state.getCount).toBeGreaterThan(gets);
    expect(
      within(screen.getByRole('dialog', { name: 'Chart' })).getByLabelText<HTMLInputElement>(
        'Column',
      ).value,
    ).toBe('1');
  });

  it('TC-CV-012 an empty canvas starts "Add pane" where its card says: the Gallery, though the user has panes (OQ-149)', async () => {
    server([]);
    view();
    expect(await screen.findByRole('heading', { name: 'Start your canvas' })).toBeTruthy();
    expect(screen.queryByText('This canvas is empty.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Browse the Gallery' }));
    const dialog = screen.getByRole('dialog', { name: 'Add pane' });
    expect(await within(dialog).findByRole('heading', { name: 'The Gallery' })).toBeTruthy();
  });

  it('Add pane lists saved panes only, searches, and places the chosen one (FR-05.1, OQ-29)', async () => {
    const { calls } = server([]);
    view();
    expect(await screen.findByRole('heading', { name: 'Start your canvas' })).toBeTruthy();
    // Closed, the dialog has asked the api for nothing: no Gallery, keys or services (the canvas
    // itself lists the user's panes, for "New version", LR-59). The empty canvas's four starter
    // panes are named in the page, so they ask for nothing either (OQ-149).
    expect(
      calls.filter((c) => /\/api\/v1\/(gallery|secrets)/u.test(c.url)).map((c) => c.url),
    ).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Choose from My panes' }));
    const dialog = screen.getByRole('dialog', { name: 'Add pane' });
    const list = await within(dialog).findByRole('list', { name: 'Panes' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([expect.stringContaining('Weather')]);
    // Nothing is chosen yet, so there is nothing to add: the right side isn't there (OQ-120).
    expect(within(dialog).queryByRole('region', { name: 'Chosen pane' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Add to canvas' })).toBeNull();
    const search = within(dialog).getByLabelText('Search your panes and the Gallery');
    await userEvent.type(search, 'zzz');
    expect(within(dialog).queryByRole('list', { name: 'Panes' })).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, 'weath');
    await userEvent.click(within(dialog).getByRole('button', { name: /Weather/ }));
    const panel = within(dialog).getByRole('region', { name: 'Chosen pane' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Add to canvas' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ paneId: P });
    expect(await screen.findByRole('article', { name: 'Chart' })).toBeTruthy();
  });

  it('TC-RT-057 opened safely, no pane runs until started; a pane’s options can remove it (LR-56)', async () => {
    const { calls } = server([
      instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 } }),
      instance(B, 'Chart', { x: 4, y: 0 }),
    ]);
    view(true);
    expect(await screen.findByText(/Opened without running its panes/u)).toBeTruthy();
    await waitFor(() => {
      expect(within(card('Chart')).getByText('Not started')).toBeTruthy();
    });
    expect(within(card('Weather')).getByText('Not started')).toBeTruthy();
    expect(harness.hosts).toHaveLength(0);
    // One pane at a time: only the one started runs.
    await userEvent.click(screen.getByRole('button', { name: 'Start Weather' }));
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    expect(hostFor('Weather')).toHaveLength(1);
    // The other can be removed from its options, with the usual question, without running it.
    await userEvent.click(screen.getByRole('button', { name: 'Options for Chart' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove from canvas' }));
    const confirm = screen.getByRole('dialog', { name: 'Remove Chart?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('article', { name: 'Chart' })).toBeNull();
    });
    expect(calls.some((c) => c.method === 'DELETE' && c.url === `/api/v1/instances/${B}`)).toBe(
      true,
    );
    expect(hostFor('Chart')).toHaveLength(0);
    // Start all leaves the safe address.
    await userEvent.click(screen.getByRole('button', { name: 'Start all panes' }));
    expect(harness.replace).toHaveBeenCalledWith(`/c/${C}`);
  });

  it('TC-IN-010 a pane with keys says a newer version waits, shows what it adds, and runs it only when asked (LR-59)', async () => {
    const { calls } = server([
      instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 } }),
      instance(B, 'Chart', { x: 4, y: 0 }),
    ]);
    view();
    // Only the placement with a key waits; Chart (no key) has no such button.
    const button = await within(await screen.findByRole('article', { name: 'Weather' })).findByRole(
      'button',
      { name: 'New version' },
    );
    expect(within(card('Chart')).queryByRole('button', { name: 'New version' })).toBeNull();
    await userEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Run Weather v3?' });
    expect(await within(dialog).findByText('evil.example.com')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/update'))).toBe(false);
    // What it adds is first to see (OQ-125): the version it runs now, the new host marked New
    // under "What v3 adds", the warning in the warning colour, and a way to the code.
    expect(within(dialog).getByText('Now running v1')).toBeTruthy();
    const added = within(dialog).getByRole('status');
    expect(within(added).getByRole('heading', { name: 'What v3 adds' })).toBeTruthy();
    expect(within(added).getByText(/^This version also calls:/u).textContent).toContain(
      'evil.example.com',
    );
    expect(within(added).getAllByText('New')).toHaveLength(1);
    expect(
      within(added)
        .getByText(/^Your keys connected to this pane would be sent to what it calls\./u)
        .classList.contains('text-warning'),
    ).toBe(true);
    expect(within(dialog).getByRole('link', { name: 'Open in editor' }).getAttribute('href')).toBe(
      `/panes/${P}`,
    );
    // While it adds something, "Run" is not the lime button.
    const run = within(dialog).getByRole('button', { name: 'Run v3' });
    expect(run.classList.contains('bg-accent')).toBe(false);
    expect(run.classList.contains('bg-text')).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run v3' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Run Weather v3?' })).toBeNull();
    });
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/update'))?.body).toEqual({
      version: 3,
    });
  });

  it('TC-IN-012 a new version that adds nothing says so, and only then is "Run" the lime button; a new key is named (OQ-125, LR-59)', async () => {
    const offer = (body: { version: number; addedHosts: string[]; addedSlots: string[] }) => {
      stubApi({ [`GET /api/v1/instances/${A}/update`]: { status: 200, body } });
      return renderApp(
        <InstanceUpdateDialog
          placement={{
            instanceId: A,
            paneId: P,
            name: 'Weather',
            version: 2,
            gallerySlug: 'clock',
          }}
          canvasKey={['canvases', C]}
          onOpenChange={() => undefined}
        />,
      );
    };
    const first = offer({ version: 3, addedHosts: [], addedSlots: [] });
    const dialog = await screen.findByRole('dialog', { name: 'Run Weather v3?' });
    const nothing = within(dialog).getByText('It calls no new host and asks for no new key.');
    expect(nothing.classList.contains('text-success')).toBe(true);
    expect(within(dialog).queryByRole('status')).toBeNull();
    expect(within(dialog).queryByText('New')).toBeNull();
    expect(
      within(dialog).getByRole('button', { name: 'Run v3' }).classList.contains('bg-accent'),
    ).toBe(true);
    // A copy of a Gallery pane shows the Gallery's picture; what it runs now is said either way.
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('/pane-pictures/clock.webp');
    expect(within(dialog).getByText('Now running v2')).toBeTruthy();
    expect(
      within(dialog).getByText(/^This pane has your keys connected, so it keeps running v2/u),
    ).toBeTruthy();
    first.unmount();

    offer({
      version: 4,
      addedHosts: ['a.example.com', 'b.example.com'],
      addedSlots: ['SLACK_TOKEN'],
    });
    const next = await screen.findByRole('dialog', { name: 'Run Weather v4?' });
    const added = within(next).getByRole('status');
    // One row for the hosts and one for the keys, each marked New.
    expect(within(added).getAllByText('New')).toHaveLength(2);
    expect(within(added).getByText(/^This version also calls:/u).textContent).toContain(
      'a.example.com, b.example.com',
    );
    expect(within(added).getByText(/^It also asks for:/u).textContent).toBe(
      'It also asks for: SLACK_TOKEN',
    );
    expect(
      within(next).getByRole('button', { name: 'Run v4' }).classList.contains('bg-accent'),
    ).toBe(false);
  });

  it('TC-MK-033 a copy Dotpane removed is stopped until kept; Keep it runs it (LR-51)', async () => {
    const { calls } = server([instance(B, 'Chart', { x: 0, y: 0 })], { held: true });
    view();
    const chart = await screen.findByRole('article', { name: 'Chart' });
    expect(
      await within(chart).findByText(/Dotpane removed this pane from the Marketplace/u),
    ).toBeTruthy();
    expect(harness.hosts).toHaveLength(0);
    await userEvent.click(within(chart).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    expect(calls.some((c) => c.method === 'POST' && c.url === `/api/v1/panes/${P}/keep`)).toBe(
      true,
    );
  });

  it('TC-PX-078 TC-PX-079 a pane’s options say where a key goes and let a pane someone else wrote change things (LR-64)', async () => {
    const { calls } = server(
      [instance(A, 'Weather', { x: 0, y: 0 }, { bindings: { TOKEN: S1 } })],
      { keyInUrl: true, declared: [A] },
    );
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const panel = await openOptions('Weather');
    // The key is connected, the pane puts it in the address, and it may go in a header only.
    const allow = await within(panel).findByRole('button', {
      name: 'Allow GITHUB in the address',
    });
    await userEvent.click(allow);
    await waitFor(() => {
      expect(
        calls.find((c) => c.method === 'PATCH' && c.url === `/api/v1/secrets/${S1}`)?.body,
      ).toEqual({ placement: 'anywhere' });
    });
    // Someone else wrote it: it only reads from its host until the user switches changes on.
    const box = await within(panel).findByLabelText(host);
    expect((box as HTMLInputElement).checked).toBe(false);
    await userEvent.click(box);
    await waitFor(() => {
      expect(
        calls.find((c) => c.method === 'PUT' && c.url === `/api/v1/panes/${P}/write-hosts`)?.body,
      ).toEqual({ hosts: [host] });
    });
  });

  it('TC-LY-021 in Edit a click chooses a pane and its tools come to it: quick sizes, Duplicate, Options, Remove (OQ-132)', async () => {
    const { calls } = server([
      instance(B, 'Chart', { x: 0, y: 0 }),
      instance(A, 'Weather', { x: 6, y: 0 }, { bindings: { TOKEN: S1 } }),
    ]);
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    // Viewing, nothing is chosen and there are no tools.
    expect(screen.queryByRole('toolbar')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('toolbar')).toBeNull();
    const handle = await handleOf('Chart');
    expect(handle.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(handle);
    expect(handle.getAttribute('aria-pressed')).toBe('true');
    const tools = toolsOf('Chart');
    expect(tools.textContent).toContain('Chart4 × 3');
    expect(screen.getByLabelText('Keys for the chosen pane').textContent).toBe(
      '← ↑ ↓ →moveShift + arrowsresizeDduplicateDelremoveEscdone',
    );
    // Three sizes from the pane's manifest (it was written for 4 × 3); the one it has is marked.
    const sizes = within(within(tools).getByRole('group', { name: 'Size' })).getAllByRole('button');
    expect(
      sizes.map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]),
    ).toEqual([
      ['Small, 2 × 2', 'false'],
      ['Medium, 4 × 3', 'true'],
      ['Large, 6 × 5', 'false'],
    ]);
    await userEvent.click(within(tools).getByRole('button', { name: 'Large, 6 × 5' }));
    await waitFor(() => {
      expect(hostFor('Chart')[0]?.sizes.at(-1)).toMatchObject({ cols: 6, rows: 5 });
    });
    expect(toolsOf('Chart').textContent).toContain('6 × 5');
    // Another pane is chosen by a click on it, and the first one's tools go.
    await userEvent.click(await handleOf('Weather'));
    expect(screen.queryByRole('toolbar', { name: 'Tools for Chart' })).toBeNull();
    await userEvent.click(within(toolsOf('Weather')).getByRole('button', { name: /^Small/ }));
    await waitFor(() => {
      expect(hostFor('Weather')[0]?.sizes.at(-1)).toMatchObject({ cols: 2, rows: 2 });
    });
    await userEvent.click(await handleOf('Chart'));
    await userEvent.click(within(toolsOf('Chart')).getByRole('button', { name: /^Small/ }));
    await userEvent.click(await handleOf('Weather'));
    await userEvent.click(within(toolsOf('Weather')).getByRole('button', { name: /^Large/ }));
    await waitFor(
      () => {
        expect(layoutPuts(calls).at(-1)).toEqual([
          { instanceId: B, x: 0, y: 0, w: 2, h: 2 },
          { instanceId: A, x: 6, y: 0, w: 6, h: 5 },
        ]);
      },
      { timeout: 2000 },
    );
    // Options, from the tools.
    await userEvent.click(within(toolsOf('Weather')).getByRole('button', { name: 'Options' }));
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Weather' })).getByRole('button', { name: 'Done' }),
    );
    // Remove asks the usual question first.
    await userEvent.click(await handleOf('Chart'));
    await userEvent.click(
      within(toolsOf('Chart')).getByRole('button', { name: 'Remove Chart from the canvas' }),
    );
    const confirm = screen.getByRole('dialog', { name: 'Remove Chart?' });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('article', { name: 'Chart' })).toBeNull();
    });
    expect(calls.some((c) => c.method === 'DELETE' && c.url === `/api/v1/instances/${B}`)).toBe(
      true,
    );
    // Back to viewing: nothing stays chosen.
    await userEvent.click(await handleOf('Weather'));
    await userEvent.click(screen.getByRole('button', { name: 'View' }));
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(screen.queryByLabelText('Keys for the chosen pane')).toBeNull();
  });

  it('TC-LY-021 the chosen pane moves and changes size from the keyboard, and says why it can’t (OQ-132, NFR-04)', async () => {
    const { calls } = server([
      instance(B, 'Chart', { x: 0, y: 0 }),
      instance(A, 'Weather', { x: 5, y: 0 }, { bindings: { TOKEN: S1 } }),
    ]);
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(2);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    // Focus alone chooses it: no pointer is needed.
    const handle = await handleOf('Chart');
    act(() => {
      handle.focus();
    });
    expect(toolsOf('Chart')).toBeTruthy();
    // Past the left edge or the top: nothing happens, and nothing is said.
    await userEvent.keyboard('{ArrowLeft}{ArrowUp}');
    expect(notice()).toBe('');
    await userEvent.keyboard('{ArrowRight}{ArrowDown}{Shift>}{ArrowDown}{/Shift}');
    expect(toolsOf('Chart').textContent).toContain('4 × 4');
    // Weather starts at column 5 (counted from 0): one more step right runs into it.
    await userEvent.keyboard('{ArrowRight}');
    expect(notice()).toBe('Overlaps another pane.');
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(notice()).toBe('');
    await waitFor(
      () => {
        expect(layoutPuts(calls).at(-1)).toEqual([
          { instanceId: B, x: 1, y: 1, w: 3, h: 4 },
          { instanceId: A, x: 5, y: 0, w: 4, h: 3 },
        ]);
      },
      { timeout: 2000 },
    );
    // Ctrl, Alt and the command key leave the key to the browser.
    await userEvent.keyboard('{Control>}{ArrowRight}{/Control}');
    expect(toolsOf('Chart').textContent).toContain('3 × 4');
    // Delete asks first; Escape there keeps the pane.
    await userEvent.keyboard('{Delete}');
    expect(screen.getByRole('dialog', { name: 'Remove Chart?' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('article', { name: 'Chart' })).toBeTruthy();
    // Escape on the pane lets go of it.
    await userEvent.click(await handleOf('Chart'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('TC-LY-021 Duplicate places the same pane again with its size and settings; keys follow only onto the version the original runs (OQ-132, LR-59)', async () => {
    const made: { body: unknown }[] = [];
    const { calls } = server(
      [
        instance(
          A,
          'Weather',
          { x: 0, y: 0 },
          { props: { title: 'Mine' }, bindings: { TOKEN: S1 } },
        ),
      ],
      {
        duplicate: (body) => {
          made.push({ body });
          // The first copy runs the original's version (1); the second, a newer one.
          return made.length;
        },
      },
    );
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(await handleOf('Weather'));
    await userEvent.click(within(toolsOf('Weather')).getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => {
      expect(made).toHaveLength(1);
    });
    // The same size, in the first free place: beside it.
    expect(made[0]?.body).toEqual({ paneId: P, x: 4, y: 0, w: 4, h: 3 });
    await waitFor(() => {
      expect(
        calls.find((c) => c.method === 'PUT' && c.url === `/api/v1/instances/${D1}/bindings`)?.body,
      ).toEqual({ slots: { TOKEN: S1 } });
    });
    expect(
      calls.find((c) => c.method === 'PATCH' && c.url === `/api/v1/instances/${D1}`)?.body,
    ).toEqual({ props: { title: 'Mine' } });
    // From the keyboard too. This copy would run a version the user hasn't seen with keys: it
    // gets the settings, and no keys.
    const original = screen.getAllByRole('article', { name: 'Weather' })[0];
    if (original === undefined) throw new Error('no original');
    await userEvent.click(within(original).getByRole('button', { name: 'Options for Weather' }));
    await userEvent.keyboard('d');
    await waitFor(() => {
      expect(made).toHaveLength(2);
    });
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PATCH' && c.url === `/api/v1/instances/${D2}`)).toBe(
        true,
      );
    });
    expect(calls.some((c) => c.url === `/api/v1/instances/${D2}/bindings`)).toBe(false);
  });

  it('Remove asks first, then deletes the instance', async () => {
    const { calls } = server([instance(B, 'Chart', { x: 0, y: 0 })]);
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await openOptions('Chart');
    await userEvent.click(screen.getByRole('button', { name: 'Remove from canvas' }));
    const confirm = screen.getByRole('dialog', { name: 'Remove Chart?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('article', { name: 'Chart' })).toBeNull();
    });
    expect(calls.some((c) => c.method === 'DELETE' && c.url === `/api/v1/instances/${B}`)).toBe(
      true,
    );
    expect(screen.getByRole('heading', { name: 'Start your canvas' })).toBeTruthy();
  });

  it('canvas settings (an Edit tool): limits enforced in the form; save; delete goes home', async () => {
    const { calls } = server([]);
    view();
    // Viewing shows only Share, TV mode and Edit; the rest comes with Edit.
    expect(await screen.findByRole('link', { name: 'TV mode' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Canvas settings' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Canvas settings' }));
    const dialog = screen.getByRole('dialog', { name: 'Canvas settings' });
    // An exact number is under "Other…", within today's limits.
    const other = (group: string) =>
      userEvent.click(
        within(within(dialog).getByRole('group', { name: group })).getByRole('button', {
          name: 'Other…',
        }),
      );
    await other('Columns');
    const columns = within(dialog).getByRole('spinbutton', { name: 'Columns' });
    await userEvent.clear(columns);
    await userEvent.type(columns, '30');
    expect(within(dialog).getByText('Between 6 and 24')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(within(dialog).queryByTestId('grid-drawing')).toBeNull();
    await userEvent.clear(columns);
    await userEvent.type(columns, '8');
    await other('Row height');
    const height = within(dialog).getByRole('spinbutton', { name: 'Row height (px)' });
    await userEvent.clear(height);
    await userEvent.type(height, '80');
    // The drawing follows: a dot every eighth of the width, every 40 px (half size).
    expect(within(dialog).getByTestId('grid-drawing').style.backgroundSize).toBe('12.5% 40px');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ columns: 8, cellHeight: 80 });

    await userEvent.click(screen.getByRole('button', { name: 'Canvas settings' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete canvas…' }));
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete Home?' })).getByRole('button', {
        name: 'Delete canvas',
      }),
    );
    await waitFor(() => {
      expect(harness.push).toHaveBeenCalledWith('/');
    });
  });

  it('canvas settings: the name, named grid sizes, and a size a pane doesn’t fit can’t be picked (OQ-116)', async () => {
    // Chart ends at column 8 (x 4, 4 wide).
    const { calls } = server([instance(B, 'Chart', { x: 4, y: 0 })]);
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Canvas settings' }));
    const dialog = screen.getByRole('dialog', { name: 'Canvas settings' });
    const columns = within(dialog).getByRole('group', { name: 'Columns' });
    expect(
      within(columns).getByRole('button', { name: 'Normal · 12' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(columns).getByRole('button', { name: 'Few · 6' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(
      within(dialog).getByText('6 columns isn’t possible: a pane on this canvas reaches column 8.'),
    ).toBeTruthy();
    await userEvent.click(within(columns).getByRole('button', { name: 'Many · 24' }));
    await userEvent.click(
      within(within(dialog).getByRole('group', { name: 'Row height' })).getByRole('button', {
        name: 'Tall · 96',
      }),
    );
    const name = within(dialog).getByLabelText('Name');
    await userEvent.clear(name);
    expect(within(dialog).getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    await userEvent.type(name, 'Ops');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      columns: 24,
      cellHeight: 96,
      name: 'Ops',
    });
    // Cancel changes nothing.
    await userEvent.click(screen.getByRole('button', { name: 'Canvas settings' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it('TC-CV-010 canvas settings: the kinds are one row with the chosen kind’s line under it, and the drawing is as tall as its pane (OQ-122)', async () => {
    server([]);
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Canvas settings' }));
    const dialog = screen.getByRole('dialog', { name: 'Canvas settings' });
    const dashboardLine = within(dialog).getByText(/^A grid that fits your screen\./u);
    const boardLine = within(dialog).getByText(/^An endless dotted canvas\./u);
    // Only the chosen kind's line is on screen; each radio is still described by its own.
    expect(dashboardLine.hidden).toBe(false);
    expect(boardLine.hidden).toBe(true);
    const board = within(dialog).getByRole('radio', { name: 'Board' });
    expect(board.getAttribute('aria-describedby')).toBe(boardLine.id);
    await userEvent.click(board);
    expect(boardLine.hidden).toBe(false);
    expect(dashboardLine.hidden).toBe(true);
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Dashboard' }));
    expect(dashboardLine.hidden).toBe(false);

    // The drawing is three rows at half size and a little room: 110 px for 64 px rows.
    expect(within(dialog).getByTestId('grid-drawing').style.height).toBe('110px');
    await userEvent.click(
      within(within(dialog).getByRole('group', { name: 'Row height' })).getByRole('button', {
        name: 'Tall · 96',
      }),
    );
    expect(within(dialog).getByTestId('grid-drawing').style.height).toBe('158px');
    // Delete, Cancel and Save are one bar.
    const bar = within(dialog).getByRole('button', { name: 'Save' }).parentElement;
    expect(
      within(bar ?? dialog)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Delete canvas…', 'Cancel', 'Save']);
  });

  it('click the title to rename; Escape cancels', async () => {
    const { calls } = server([]);
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Home (rename)' }));
    await userEvent.keyboard('{Escape}');
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Home (rename)' }));
    const input = screen.getByLabelText('Canvas name');
    await userEvent.clear(input);
    await userEvent.type(input, 'Work{Enter}');
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'Work' });
    });
    expect(await screen.findByRole('button', { name: 'Work (rename)' })).toBeTruthy();
  });

  it('under 768px: one column in reading order, no Edit, and TV mode and Canvas settings in a menu (FR-03.5)', async () => {
    harness.narrow = true;
    server([
      instance(A, 'Weather', { x: 0, y: 3 }, { bindings: { TOKEN: S1 } }),
      instance(B, 'Chart', { x: 4, y: 0 }),
    ]);
    view();
    const list = await screen.findByRole('list', { name: 'Panes' });
    expect(
      within(list)
        .getAllByRole('article')
        .map((a) => a.getAttribute('aria-label')),
    ).toEqual(['Chart', 'Weather']);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add pane' })).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'More: TV mode and Canvas settings' }),
    );
    expect(screen.getByRole('menuitem', { name: 'TV mode' }).getAttribute('href')).toBe(`/tv/${C}`);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Canvas settings' }));
    expect(screen.getByRole('dialog', { name: 'Canvas settings' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(hostFor('Chart')[0]?.options?.size).toMatchObject({ cols: 4, rows: 3, width: 1180 });
    });
  });

  it('not found and load errors', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      [`GET /api/v1/canvases/${C}`]: { status: 404, body: problem(404, 'NOT_FOUND') },
    });
    const first = view();
    expect(await screen.findByText("This canvas doesn't exist")).toBeTruthy();
    first.unmount();
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      [`GET /api/v1/canvases/${C}`]: { status: 500, body: problem(500, 'INTERNAL') },
    });
    view();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong on our side',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  });
});
