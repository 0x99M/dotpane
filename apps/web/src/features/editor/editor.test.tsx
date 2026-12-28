// @vitest-environment happy-dom
// The pane editor page (UI-BASIC §3.4) against a stateful fake api. Monaco can't run in
// happy-dom, so CodeEditor is a textarea per file (the real editor is checked in a browser, and
// in T-18's E2E); FrameHost is a recorder.
import type * as FrameHostModule from '@dotpane/frame-host';
import type { FrameSize } from '@dotpane/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useImperativeHandle, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RuntimeProvider } from '../../components/RuntimeContext.tsx';
import { choose, meBody, problem, renderApp, setupDom, stubApi } from '../../test/render.tsx';
import { EditorView } from './EditorView.tsx';
import type { CodeEditorProps } from './monaco/CodeEditor.tsx';

interface Seen {
  /** The frame's address, with what usercontent is asked for (SEC-27, SEC-32). */
  runtimeUrl: string;
  title: string;
  context: unknown;
  code: { html: string; css: string; js: string };
  props: Record<string, unknown>;
  size: FrameSize;
  console: string;
}

const harness = vi.hoisted(() => {
  class FakeHost {
    options: Seen | undefined;
    props: Record<string, unknown>[] = [];
    sizes: FrameSize[] = [];
    destroyed = false;
    readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    mount(container: HTMLElement, options: Seen) {
      this.options = options;
      container.append(document.createElement('div'));
      harness.hosts.push(this);
      return container.firstChild;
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
    reveals: [] as unknown[],
    push: vi.fn(),
  };
});

vi.mock('@dotpane/frame-host', async (importOriginal) => ({
  ...(await importOriginal<typeof FrameHostModule>()),
  FrameHost: harness.FakeHost,
}));
vi.mock('./monaco/CodeEditor.tsx', () => ({
  CodeEditor: ({ files, active, onChange, ref }: CodeEditorProps) => {
    const [replaced, setReplaced] = useState(0);
    useImperativeHandle(ref, () => ({
      reveal: (file: string, position: unknown) => harness.reveals.push([file, position]),
      // As the real editor: each file's text changes as an edit, which the page saves.
      replaceAll: (next: Record<string, string>) => {
        for (const [file, text] of Object.entries(next))
          onChange(file as CodeEditorProps['active'], text);
        setReplaced((n) => n + 1);
      },
    }));
    return (
      <textarea
        aria-label={`${active} editor`}
        defaultValue={files[active]}
        key={`${active}:${String(replaced)}`}
        onChange={(e) => {
          onChange(active, e.target.value);
        }}
      />
    );
  },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/panes/x',
  useRouter: () => ({ push: harness.push, replace: vi.fn() }),
}));

setupDom();

const P = '01930000-0000-7000-8000-0000000000f1';
const S1 = '01930000-0000-7000-8000-0000000000e1';
const C1 = '01930000-0000-7000-8000-0000000000c1';
const NOW = '2026-11-08T10:00:00.000Z';
const MANIFEST = JSON.stringify(
  {
    name: 'Zen',
    size: { default: [4, 2], min: [2, 2] },
    props: { title: { type: 'string', label: 'Title', default: 'Hi' } },
    secrets: { TOKEN: { label: 'Token', hosts: ['api.example.com'], required: true } },
    network: ['api.example.com'],
  },
  null,
  2,
);

interface Options {
  /** What the api says the preview's frame may load pictures from (SEC-32). */
  pictures?: 'declared' | 'any';
  failDraft?: number;
  /** Drafts answered 409 DRAFT_CONFLICT while they carry a basedOn (LR-71). */
  conflictDraft?: number;
  version?: 'invalid' | 'created' | 'same';
  remove?: 'in-use' | 'ok';
  /** A pane with no saved version yet. */
  noVersions?: boolean;
  /** The preview's keys, already chosen. */
  previewBindings?: Record<string, string>;
}

function server(options: Options = {}) {
  let failures = options.failDraft ?? 0;
  let conflicts = options.conflictDraft ?? 0;
  const pane = {
    id: P,
    name: 'Zen',
    gallerySlug: null,
    locked: false,
    listing: null,
    draft: { html: '<p id="zen"></p>', css: 'p{}', js: 'dash.log("hi")', manifest: MANIFEST },
    draftUpdatedAt: NOW,
    versions: options.noVersions === true ? [] : [{ number: 2, createdAt: NOW, sizeBytes: 100 }],
    usages: [],
    previewBindings: options.previewBindings ?? {},
    pictures: options.pictures ?? 'any',
  };
  const calls = stubApi({
    'GET /api/v1/me': { status: 200, body: meBody() },
    [`GET /api/v1/panes/${P}?frame=1`]: () => ({ status: 200, body: pane }),
    [`PUT /api/v1/panes/${P}/draft`]: (call) => {
      if (failures > 0) {
        failures -= 1;
        return { status: 503, body: problem(503, 'INTERNAL') };
      }
      const { basedOn, ...files } = call.body as typeof pane.draft & { basedOn?: unknown };
      if (conflicts > 0 && basedOn !== undefined) {
        conflicts -= 1;
        return { status: 409, body: problem(409, 'DRAFT_CONFLICT', 'Changed in another tab.') };
      }
      pane.draft = files;
      return { status: 200, body: { draftUpdatedAt: NOW } };
    },
    [`POST /api/v1/panes/${P}/versions`]: () => {
      if (options.version === 'invalid')
        return {
          status: 422,
          body: {
            ...problem(422, 'VALIDATION_FAILED', 'Fix the problems in manifest.json.'),
            errors: [
              {
                file: 'manifest.json',
                path: 'size.min',
                message: 'size.min must be ≤ size.default',
              },
            ],
          },
        };
      if (options.version === 'same') return { status: 200, body: { number: 2, created: false } };
      pane.versions = [...pane.versions, { number: 3, createdAt: NOW, sizeBytes: 100 }];
      return { status: 201, body: { number: 3, created: true } };
    },
    [`GET /api/v1/panes/${P}/versions/2`]: () => ({
      status: 200,
      body: {
        number: 2,
        html: '<p id="old"></p>',
        css: 'p{color:blue}',
        js: 'dash.log("v2")',
        manifest: JSON.parse(MANIFEST) as unknown,
        createdAt: NOW,
      },
    }),
    [`PATCH /api/v1/panes/${P}`]: (call) => {
      pane.name = (call.body as { name: string }).name;
      // As the api: only `GET …?frame=1` says what the frame may load.
      const detail: Partial<typeof pane> = { ...pane };
      delete detail.pictures;
      return { status: 200, body: detail };
    },
    [`DELETE /api/v1/panes/${P}`]: () =>
      options.remove === 'in-use'
        ? {
            status: 409,
            body: {
              ...problem(409, 'PANE_IN_USE', 'In use.'),
              canvases: [{ id: C1, name: 'Home' }],
            },
          }
        : { status: 204 },
    [`PUT /api/v1/panes/${P}/preview-bindings`]: (call) => ({
      status: 200,
      body: { slots: (call.body as { slots: Record<string, string> }).slots },
    }),
    'GET /api/v1/secrets': {
      status: 200,
      body: [
        {
          id: S1,
          name: 'GH',
          hint: 'gh…1',
          weak: false,
          allowedHosts: ['api.example.com'],
          placement: 'header',
          bindingCount: 0,
          lastUsedAt: null,
        },
      ],
    },
  });
  return { calls, pane };
}

const view = () =>
  renderApp(
    <RuntimeProvider value={{ runtimeUrl: 'https://uc.test/runtime/v1/abc/frame.html' }}>
      <EditorView paneId={P} />
    </RuntimeProvider>,
  );

const draftPuts = (calls: ReturnType<typeof server>['calls']) =>
  calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/draft'));

beforeEach(() => {
  harness.hosts.length = 0;
  harness.reveals.length = 0;
  harness.push.mockReset();
});

describe('pane editor', () => {
  it('TC-RT-055 the preview of a pane someone else wrote is mounted with `pic=net` (SEC-32)', async () => {
    // A Marketplace copy or a pane from a file, opened in the editor: the api says `declared`.
    server({ pictures: 'declared' });
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    expect(harness.hosts[0]?.options?.runtimeUrl).toBe(
      'https://uc.test/runtime/v1/abc/frame.html?net=api.example.com&pic=net',
    );
  });

  it('TC-RT-055 the preview of the user’s own pane keeps any https picture (SEC-32)', async () => {
    server();
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    expect(harness.hosts[0]?.options?.runtimeUrl).toBe(
      'https://uc.test/runtime/v1/abc/frame.html?net=api.example.com',
    );
  });

  it('shows the four files, the save status and the version label; the preview runs the draft', async () => {
    server();
    view();
    const files = await screen.findByRole('tablist', { name: 'Files' });
    expect(
      within(files)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['index.html', 'style.css', 'component.js', 'manifest.json']);
    expect(screen.getByRole('tab', { name: 'component.js' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByText('Draft · last saved v2')).toBeTruthy();
    // The slim bar (OQ-116, screen 11): the way back, and nothing open that wasn't asked for.
    expect(screen.getByRole('link', { name: 'Back to My panes' }).getAttribute('href')).toBe(
      '/panes',
    );
    expect(
      screen.getByRole('button', { name: 'Open the console' }).getAttribute('aria-expanded'),
    ).toBe('false');
    expect(screen.getByRole('article', { name: 'Preview of Zen' }).textContent).not.toContain(
      'Zen',
    );
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    expect(harness.hosts[0]?.options).toMatchObject({
      context: { type: 'preview', paneId: P },
      code: { html: '<p id="zen"></p>', css: 'p{}', js: 'dash.log("hi")' },
      props: { title: 'Hi' },
      size: { cols: 4, rows: 6 },
      console: 'editor',
    });
  });

  it('autosaves all four files 800 ms after typing; the preview then runs the new code (FR-04.3)', async () => {
    const { calls } = server();
    view();
    const editor = await screen.findByLabelText('component.js editor');
    fireEvent.change(editor, { target: { value: 'dash.log(1)' } });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(draftPuts(calls)).toHaveLength(0);
    await waitFor(
      () => {
        expect(screen.getByText('Saved')).toBeTruthy();
      },
      { timeout: 2000 },
    );
    expect(draftPuts(calls).map((c) => c.body)).toEqual([
      // LR-71: based on the draft time the editor opened.
      { html: '<p id="zen"></p>', css: 'p{}', js: 'dash.log(1)', manifest: MANIFEST, basedOn: NOW },
    ]);
    await waitFor(() => {
      expect(harness.hosts.at(-1)?.options?.code.js).toBe('dash.log(1)');
    });
    expect(harness.hosts[0]?.destroyed).toBe(true);
  });

  it('a failed save says so, with the api’s reason (LR-71); Retry saves the same draft', async () => {
    const { calls } = server({ failDraft: 1 });
    view();
    fireEvent.change(await screen.findByLabelText('component.js editor'), {
      target: { value: 'x' },
    });
    const failed = await screen.findByText(/^Save failed/, {}, { timeout: 2000 });
    expect(failed.textContent).toMatch(/^Save failed: \S/);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(draftPuts(calls)).toHaveLength(2);
    expect(draftPuts(calls)[1]?.body).toMatchObject({ js: 'x' });
  });

  it('TC-PN-019 a save refused as a conflict offers Reload or Keep mine; Keep mine saves over it (LR-71)', async () => {
    const { calls } = server({ conflictDraft: 1 });
    view();
    fireEvent.change(await screen.findByLabelText('component.js editor'), {
      target: { value: 'mine' },
    });
    expect(await screen.findByText(/Changed in another tab/u, {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    // The first save was based on what the editor opened.
    expect(draftPuts(calls)[0]?.body).toMatchObject({ js: 'mine', basedOn: NOW });
    await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(draftPuts(calls)).toHaveLength(2);
    expect(draftPuts(calls)[1]?.body).not.toHaveProperty('basedOn');
    expect(draftPuts(calls)[1]?.body).toMatchObject({ js: 'mine' });
  });

  it('TC-PN-020 Versions lists the saved versions; opening one asks first, then puts its code in the editor and saves it as the draft (LR-71)', async () => {
    const { calls } = server();
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Versions' }));
    const list = await screen.findByRole('list', { name: 'Saved versions' });
    expect(within(list).getByText('v2')).toBeTruthy();
    expect(list.textContent).toContain('100 B');
    // The newest version is marked (OQ-126).
    expect(within(list).getAllByText('Latest')).toHaveLength(1);
    await userEvent.click(within(list).getByRole('button', { name: 'Open v2 in the editor' }));
    // Nothing is fetched or changed until the user confirms.
    expect(await screen.findByText('Open v2 in the editor?')).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/versions/2'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Open v2' }));
    expect(await screen.findByText('Opened v2 in the editor')).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>('component.js editor').value).toBe(
      'dash.log("v2")',
    );
    await waitFor(
      () => {
        expect(draftPuts(calls).at(-1)?.body).toMatchObject({
          html: '<p id="old"></p>',
          css: 'p{color:blue}',
          js: 'dash.log("v2")',
          manifest: JSON.stringify(JSON.parse(MANIFEST), null, 2),
        });
      },
      { timeout: 2000 },
    );
    // No new version is made: that stays the user's choice.
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('Versions is offered only once a version is saved', async () => {
    server({ noVersions: true });
    view();
    expect(await screen.findByText('Draft · no saved version yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Versions' })).toBeNull();
  });

  it('switching tabs (click and arrow keys) edits each file', async () => {
    const { calls } = server();
    view();
    await userEvent.click(await screen.findByRole('tab', { name: 'style.css' }));
    fireEvent.change(screen.getByLabelText('style.css editor'), {
      target: { value: 'p{color:red}' },
    });
    screen.getByRole('tab', { name: 'style.css' }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'index.html' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(document.activeElement?.textContent).toBe('index.html');
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'manifest.json' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await waitFor(
      () => {
        expect(draftPuts(calls).at(-1)?.body).toMatchObject({ css: 'p{color:red}' });
      },
      { timeout: 2000 },
    );
  });

  it('Save version: errors are listed and clicking one opens the file at the field (FR-04.6)', async () => {
    server({ version: 'invalid' });
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Save version' }));
    // The console opens on the problems; nothing is pushed above the code.
    const problems = await screen.findByRole('alert', { name: 'Problems' });
    const panel = screen.getByRole('region', { name: 'Console' });
    expect(panel.contains(problems)).toBe(true);
    expect(
      within(panel).getByRole('button', { name: 'Problems: 1' }).getAttribute('aria-pressed'),
    ).toBe('true');
    const item = within(problems).getByRole('button', {
      name: 'manifest.json · size.min must be ≤ size.default',
    });
    await userEvent.click(item);
    expect(screen.getByRole('tab', { name: 'manifest.json' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(harness.reveals).toEqual([['manifest.json', { line: 8, column: 5 }]]);
  });

  it('Save version flushes the draft first, then reports the new version (or no change)', async () => {
    const { calls } = server({ version: 'created' });
    view();
    fireEvent.change(await screen.findByLabelText('component.js editor'), {
      target: { value: 'v3' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save version' }));
    expect(await screen.findByText('Saved v3')).toBeTruthy();
    const order = calls
      .filter((c) => c.method !== 'GET')
      .map((c) => `${c.method} ${c.url.split('/').pop() ?? ''}`);
    expect(order).toEqual(['PUT draft', 'POST versions']);
    expect(await screen.findByText('Draft · last saved v3')).toBeTruthy();
  });

  it('Save version with no changes', async () => {
    server({ version: 'same' });
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Save version' }));
    expect(await screen.findByText('No changes since v2')).toBeTruthy();
  });

  it('Save version refuses while the draft could not be saved', async () => {
    const { calls } = server({ failDraft: 5, version: 'created' });
    view();
    fireEvent.change(await screen.findByLabelText('component.js editor'), {
      target: { value: 'x' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save version' }));
    expect(await screen.findByText('The draft is not saved yet. Retry saving first.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('the console shows the error message when the stack leaves it out (Firefox, WebKit; FR-04.5)', async () => {
    server();
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    act(() => {
      harness.hosts[0]?.fire('error', {
        message: 'Error: boom later',
        stack: '@http://usercontent.test/runtime/v1/x/frame.html line 1 > injectedScript:4:26',
      });
    });
    const panel = screen.getByRole('region', { name: 'Console' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Open the console' }));
    expect(
      within(panel)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'error: Error: boom later\n@http://usercontent.test/runtime/v1/x/frame.html line 1 > injectedScript:4:26',
    ]);
  });

  it('the console shows logs, errors and proxy summaries; filters and Clear work (FR-04.5)', async () => {
    server();
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    const host = harness.hosts[0];
    act(() => {
      host?.fire('log', { level: 'log', args: ['hello', 2] });
      host?.fire('error', { message: 'TypeError: x', stack: 'TypeError: x\n  at y' });
      host?.fire('fetch', {
        method: 'GET',
        url: 'https://api.example.com/a',
        durationMs: 12,
        status: 200,
        fromCache: false,
      });
      host?.fire('stopped', { reason: 'navigated' });
    });
    const panel = screen.getByRole('region', { name: 'Console' });
    const texts = () =>
      within(panel)
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    // Closed, the bar counts what happened (OQ-116, screen 11).
    expect(within(panel).queryByRole('list')).toBeNull();
    for (const name of ['Problems: 0', 'Errors: 2', 'Network: 1', 'Logs: 1'])
      expect(within(panel).getByRole('button', { name })).toBeTruthy();
    await userEvent.click(within(panel).getByRole('button', { name: 'Open the console' }));
    expect(texts()).toEqual([
      'log: hello 2',
      'error: TypeError: x\n  at y',
      'network: GET api.example.com 200 · 12 ms',
      'error: The preview stopped: the pane navigated away',
    ]);
    expect(await screen.findByText('This pane stopped: the pane navigated away')).toBeTruthy();
    await userEvent.click(within(panel).getByRole('button', { name: 'Network: 1' }));
    expect(texts()).toEqual(['network: GET api.example.com 200 · 12 ms']);
    await userEvent.click(within(panel).getByRole('button', { name: 'Problems: 0' }));
    expect(within(panel).getByText(/^No problems\./u)).toBeTruthy();
    await userEvent.click(within(panel).getByRole('button', { name: 'All' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Clear' }));
    expect(texts()).toEqual(['Nothing yet.']);
    await userEvent.click(within(panel).getByRole('button', { name: 'Close the console' }));
    expect(within(panel).queryByRole('list')).toBeNull();
    // A count opens the console on its kind.
    await userEvent.click(within(panel).getByRole('button', { name: 'Errors: 0' }));
    expect(
      within(panel)
        .getByRole('button', { name: 'Close the console' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('size presets and custom W×H resize the live preview (FR-04.4)', async () => {
    server();
    view();
    await waitFor(() => {
      expect(harness.hosts).toHaveLength(1);
    });
    // One menu holds the size: the presets and a custom one (OQ-116, screen 11).
    const openSizes = async (current: string) => {
      await userEvent.click(screen.getByRole('button', { name: `Preview size: ${current}` }));
      return screen.getByRole('dialog', { name: 'Preview size' });
    };
    let sizes = await openSizes('4 × 6 cells');
    expect(within(sizes).getByRole('button', { name: '4×6' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await userEvent.click(within(sizes).getByRole('button', { name: '6×8' }));
    expect(harness.hosts[0]?.sizes.at(-1)).toMatchObject({ cols: 6, rows: 8 });
    expect(screen.queryByRole('dialog', { name: 'Preview size' })).toBeNull();
    sizes = await openSizes('6 × 8 cells');
    await userEvent.clear(within(sizes).getByLabelText('W'));
    await userEvent.type(within(sizes).getByLabelText('W'), '30');
    await userEvent.click(within(sizes).getByRole('button', { name: 'Apply' }));
    expect(within(sizes).getByRole('alert').textContent).toBe('At most 24 × 40.');
    await userEvent.clear(within(sizes).getByLabelText('W'));
    await userEvent.type(within(sizes).getByLabelText('W'), '5');
    await userEvent.click(within(sizes).getByRole('button', { name: 'Apply' }));
    expect(harness.hosts[0]?.sizes.at(-1)).toMatchObject({ cols: 5, rows: 5 });
    expect(screen.getByRole('button', { name: 'Preview size: 5 × 5 cells' })).toBeTruthy();
    expect(harness.hosts).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Reload the preview' }));
    expect(harness.hosts).toHaveLength(2);
  });

  it('preview secrets and props: bind a slot; props reach the frame live', async () => {
    const { calls } = server();
    view();
    expect(await screen.findByText('Bind TOKEN below to use it in the preview.')).toBeTruthy();
    await choose(await screen.findByLabelText('TOKEN (required)'), S1);
    await waitFor(() => {
      expect(calls.find((c) => c.url.endsWith('/preview-bindings'))?.body).toEqual({
        slots: { TOKEN: S1 },
      });
    });
    await waitFor(() => {
      expect(screen.queryByText('Bind TOKEN below to use it in the preview.')).toBeNull();
    });
    const title = screen.getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Rain');
    expect(harness.hosts[0]?.props.at(-1)).toEqual({ title: 'Rain' });
    expect(harness.hosts).toHaveLength(1);
  });

  it('an invalid manifest: no secrets or props forms, the preview still runs', async () => {
    server();
    view();
    await userEvent.click(await screen.findByRole('tab', { name: 'manifest.json' }));
    fireEvent.change(screen.getByLabelText('manifest.json editor'), {
      target: { value: '{not json' },
    });
    expect(
      await screen.findByText(
        'Fix manifest.json to set the preview’s keys and settings.',
        {},
        { timeout: 2000 },
      ),
    ).toBeTruthy();
  });

  it('TC-PN-026 test values: closed when nothing is missing, counted in the bar, opened on demand', async () => {
    server({ previewBindings: { TOKEN: S1 } });
    view();
    const values = await screen.findByRole('region', { name: 'Test values' });
    expect(values.textContent).toContain('Keys 1');
    expect(values.textContent).toContain('Settings 1');
    const open = within(values).getByRole('button', { name: 'Open the test values' });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Title')).toBeNull();
    await userEvent.click(open);
    expect(screen.getByLabelText('Title')).toBeTruthy();
    expect(await screen.findByLabelText('TOKEN (required)')).toBeTruthy();
    await userEvent.click(within(values).getByRole('button', { name: 'Close the test values' }));
    expect(screen.queryByLabelText('Title')).toBeNull();
  });

  it('TC-PN-026 the divider between code and preview moves with the keyboard and is remembered', async () => {
    window.localStorage.removeItem('dp.editor.split');
    server();
    const first = view();
    const divider = await screen.findByRole('separator', {
      name: 'Divider between code and preview',
    });
    expect(divider.getAttribute('aria-valuenow')).toBe('58');
    fireEvent.keyDown(divider, { key: 'ArrowLeft' });
    expect(divider.getAttribute('aria-valuenow')).toBe('56');
    fireEvent.keyDown(divider, { key: 'End' });
    expect(divider.getAttribute('aria-valuenow')).toBe('75');
    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(divider.getAttribute('aria-valuenow')).toBe('75');
    fireEvent.keyDown(divider, { key: 'Home' });
    expect(divider.getAttribute('aria-valuenow')).toBe('30');
    expect(window.localStorage.getItem('dp.editor.split')).toBe('30');
    first.unmount();
    view();
    expect(
      (
        await screen.findByRole('separator', { name: 'Divider between code and preview' })
      ).getAttribute('aria-valuenow'),
    ).toBe('30');
    window.localStorage.removeItem('dp.editor.split');
  });

  it('TC-PN-026 Add to a canvas: off until a version is saved, then it asks which canvas', async () => {
    server({ noVersions: true });
    const first = view();
    const off = await screen.findByRole('button', { name: 'Add to a canvas' });
    expect(off.hasAttribute('disabled')).toBe(true);
    expect(off.getAttribute('title')).toContain('Save a version first');
    first.unmount();

    server();
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to a canvas' }));
    expect(screen.getByRole('dialog', { name: 'Add Zen to a canvas' })).toBeTruthy();
  });

  it('TC-PN-026 the "more" menu renames in a dialog', async () => {
    const { calls } = server();
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'More for this pane' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const dialog = screen.getByRole('dialog', { name: 'Rename pane' });
    const name = within(dialog).getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Zen 3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'Zen 3' });
    });
  });

  it('TC-PN-027 under 1024px Code, Preview and Console are three tabs, one shown at a time', async () => {
    const happy = (window as unknown as { happyDOM: { setViewport: (v: object) => void } })
      .happyDOM;
    happy.setViewport({ width: 390, height: 800 });
    try {
      server({ version: 'invalid' });
      view();
      const tabs = within(await screen.findByRole('tablist', { name: 'What to show' }));
      const selected = () =>
        tabs
          .getAllByRole('tab')
          .filter((t) => t.getAttribute('aria-selected') === 'true')
          .map((t) => t.textContent);
      const shown = (name: string) =>
        !screen.getByRole('region', { name, hidden: true }).className.split(' ').includes('hidden');
      expect(selected()).toEqual(['Code']);
      expect([shown('Code'), shown('Preview')]).toEqual([true, false]);
      await userEvent.click(tabs.getByRole('tab', { name: 'Preview' }));
      expect(selected()).toEqual(['Preview']);
      expect([shown('Code'), shown('Preview')]).toEqual([false, true]);
      // The preview keeps running behind the other tabs: one frame, never remounted.
      await userEvent.click(tabs.getByRole('tab', { name: 'Console' }));
      expect(harness.hosts).toHaveLength(1);
      // The console is a tab of its own: always open, with nothing to open or close.
      const panel = screen.getByRole('region', { name: 'Console' });
      expect(within(panel).queryByRole('button', { name: /the console$/u })).toBeNull();
      expect(within(panel).getByText('Nothing yet.')).toBeTruthy();

      // A refused Save version goes to the Console tab, which counts the problems; choosing
      // one goes back to the code.
      await userEvent.click(screen.getByRole('button', { name: 'Save version' }));
      const problems = await screen.findByRole('alert', { name: 'Problems' });
      expect(selected()).toEqual(['Console1']);
      await userEvent.click(within(problems).getByRole('button'));
      expect(selected()).toEqual(['Code']);
    } finally {
      happy.setViewport({ width: 1024, height: 768 });
    }
  });

  it('rename by clicking the title', async () => {
    const { calls } = server();
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'Zen (rename)' }));
    const input = screen.getByLabelText('Pane name');
    await userEvent.clear(input);
    await userEvent.type(input, 'Zen 2{Enter}');
    await waitFor(() => {
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ name: 'Zen 2' });
    });
    expect(await screen.findByRole('button', { name: 'Zen 2 (rename)' })).toBeTruthy();
  });

  it('delete: a pane in use lists its canvases and is kept (FR-04.8)', async () => {
    server({ remove: 'in-use' });
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'More for this pane' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete Zen?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete pane' }));
    const link = await within(dialog).findByRole('link', { name: 'Home' });
    expect(link.getAttribute('href')).toBe(`/c/${C1}`);
    expect(within(dialog).queryByRole('button', { name: 'Delete pane' })).toBeNull();
    expect(harness.push).not.toHaveBeenCalled();
  });

  it('delete: an unused pane is deleted and the editor leaves', async () => {
    server({ remove: 'ok' });
    view();
    await userEvent.click(await screen.findByRole('button', { name: 'More for this pane' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete pane' }),
    );
    await waitFor(() => {
      expect(harness.push).toHaveBeenCalledWith('/panes');
    });
  });

  it('not found and load errors', async () => {
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      [`GET /api/v1/panes/${P}?frame=1`]: { status: 404, body: problem(404, 'NOT_FOUND') },
    });
    const first = view();
    expect(await screen.findByText("This pane doesn't exist")).toBeTruthy();
    first.unmount();
    stubApi({
      'GET /api/v1/me': { status: 200, body: meBody() },
      [`GET /api/v1/panes/${P}?frame=1`]: { status: 500, body: problem(500, 'INTERNAL') },
    });
    view();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong on our side',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  });
});
