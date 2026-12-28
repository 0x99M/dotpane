// FR-04.3 autosave (800 ms, status, retry), FR-04.6 error mapping to files and fields, FR-04.5
// console lines, and the manifest JSON schema given to Monaco.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client.ts';
import { type AutosaveStatus, type Draft, DraftAutosaver } from './autosave.ts';
import {
  appendLine,
  formatFetch,
  formatLog,
  hostOf,
  MAX_CONSOLE_LINES,
  visibleLines,
} from './console.ts';
import { formatIssue, issuesFromError, locateJsonPath } from './issues.ts';
import { manifestJsonSchema } from './monaco/load.ts';
import { customSize } from './PreviewPanel.tsx';

const draft = (js: string): Draft => ({ html: '<p></p>', css: '', js, manifest: '{}' });

describe('DraftAutosaver (FR-04.3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(save: (d: Draft) => Promise<unknown>) {
    const statuses: AutosaveStatus[] = [];
    const onSaved = vi.fn();
    const onError = vi.fn();
    const saver = new DraftAutosaver({ save, onStatus: (s) => statuses.push(s), onSaved, onError });
    return { saver, statuses, onSaved, onError };
  }

  it('saves all four files 800 ms after typing stops, once', async () => {
    const save = vi.fn(() => Promise.resolve({}));
    const { saver, statuses, onSaved } = setup(save);
    saver.change(draft('a'));
    await vi.advanceTimersByTimeAsync(500);
    saver.change(draft('ab'));
    await vi.advanceTimersByTimeAsync(799);
    expect(save).not.toHaveBeenCalled();
    expect(saver.status).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledExactlyOnceWith(draft('ab'));
    expect(onSaved).toHaveBeenCalledWith(draft('ab'));
    expect(statuses).toEqual(['pending', 'pending', 'saving', 'saved']);
    expect(saver.clean).toBe(true);
  });

  it('one PUT at a time: typing during a save is sent after it', async () => {
    let finish!: () => void;
    const save = vi.fn(
      () =>
        new Promise<void>((r) => {
          finish = r;
        }),
    );
    const { saver, statuses } = setup(save);
    saver.change(draft('1'));
    const first = saver.flush();
    saver.change(draft('2'));
    const second = saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    finish();
    await vi.waitFor(() => {
      expect(save).toHaveBeenCalledTimes(2);
    });
    expect(save).toHaveBeenLastCalledWith(draft('2'));
    expect(statuses).not.toContain('saved');
    finish();
    await Promise.all([first, second]);
    expect(statuses.at(-1)).toBe('saved');
  });

  it('a failed save shows "failed"; retry sends the same draft again', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    const { saver, statuses, onError } = setup(save);
    saver.change(draft('x'));
    await saver.flush();
    expect(saver.status).toBe('failed');
    expect(saver.clean).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    await saver.retry();
    expect(save).toHaveBeenLastCalledWith(draft('x'));
    expect(statuses.at(-1)).toBe('saved');
    expect(saver.clean).toBe(true);
  });

  it('typing after a failure replaces the failed draft', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    const { saver } = setup(save);
    saver.change(draft('old'));
    await saver.flush();
    saver.change(draft('new'));
    await saver.flush();
    expect(save).toHaveBeenLastCalledWith(draft('new'));
    expect(saver.status).toBe('saved');
    await saver.retry(); // nothing left to retry
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('a failure while newer typing waits does not report failed', async () => {
    let fail!: (e: Error) => void;
    const save = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_r, reject) => {
            fail = reject;
          }),
      )
      .mockResolvedValue({});
    const { saver, statuses } = setup(save);
    saver.change(draft('1'));
    const flushing = saver.flush();
    saver.change(draft('2'));
    fail(new Error('x'));
    await flushing;
    expect(statuses).not.toContain('failed');
    expect(saver.status).toBe('saved');
  });

  it('dispose stops pending saves and status reports', async () => {
    const save = vi.fn(() => Promise.resolve({}));
    const { saver, statuses } = setup(save);
    saver.change(draft('x'));
    saver.dispose();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    saver.change(draft('y'));
    expect(statuses).toEqual(['pending']);
  });
});

describe('save-version errors (FR-04.6)', () => {
  const problem = (errors: { file?: string; path: string; message: string }[]) =>
    new ApiError(422, 'VALIDATION_FAILED', 'x', {
      type: 't',
      title: 't',
      status: 422,
      code: 'VALIDATION_FAILED',
      requestId: 'r',
      errors,
    });

  it('formats "file · message", adding the path only when the message lacks it', () => {
    expect(
      formatIssue({
        file: 'manifest.json',
        path: 'size.min',
        message: 'size.min must be ≤ size.default',
      }),
    ).toBe('manifest.json · size.min must be ≤ size.default');
    expect(formatIssue({ file: 'manifest.json', path: 'network.2', message: 'Invalid host' })).toBe(
      'manifest.json · network.2: Invalid host',
    );
    expect(formatIssue({ file: 'component.js', path: '', message: 'too large' })).toBe(
      'component.js · too large',
    );
  });

  it('reads field errors from a VALIDATION_FAILED problem; anything else is not a field error', () => {
    expect(
      issuesFromError(
        problem([
          { file: 'manifest.json', path: 'size.min', message: 'm' },
          { file: 'component.js', path: '', message: 'big' },
          { path: 'x', message: 'no file' },
          { file: 'secret.txt', path: 'y', message: 'unknown file' },
        ]),
      ),
    ).toEqual([
      { file: 'manifest.json', path: 'size.min', message: 'm' },
      { file: 'component.js', path: '', message: 'big' },
      { file: 'manifest.json', path: 'x', message: 'no file' },
      { file: 'manifest.json', path: 'y', message: 'unknown file' },
    ]);
    expect(issuesFromError(problem([]))).toBeUndefined();
    expect(issuesFromError(new ApiError(500, 'INTERNAL', 'x'))).toBeUndefined();
    expect(issuesFromError(new Error('x'))).toBeUndefined();
  });

  const MANIFEST = `{
  "name": "Zen",
  "description": "a \\"quoted\\" text, with: colons",
  "size": {
    "default": [4, 2],
    "min": [2, 2]
  },
  "network": ["a.example.com", "b.example.com"],
  "props": { "title": { "type": "string", "label": "T" } }
}`;

  it('finds the field a path points at (line and column of its key or element)', () => {
    expect(locateJsonPath(MANIFEST, 'size.min')).toEqual({ line: 6, column: 5 });
    expect(locateJsonPath(MANIFEST, 'size')).toEqual({ line: 4, column: 3 });
    expect(locateJsonPath(MANIFEST, 'network.1')).toEqual({ line: 8, column: 32 });
    expect(locateJsonPath(MANIFEST, 'props.title.type')).toEqual({ line: 9, column: 25 });
    expect(locateJsonPath(MANIFEST, 'size.default.1')).toEqual({ line: 5, column: 20 });
  });

  it('falls back to the deepest part found, or the start of the file', () => {
    expect(locateJsonPath(MANIFEST, 'size.max')).toEqual({ line: 4, column: 3 });
    expect(locateJsonPath(MANIFEST, 'missing')).toEqual({ line: 1, column: 1 });
    expect(locateJsonPath(MANIFEST, '')).toEqual({ line: 1, column: 1 });
    expect(locateJsonPath(MANIFEST, 'network.9')).toEqual({ line: 8, column: 3 });
    expect(locateJsonPath(MANIFEST, 'name.x')).toEqual({ line: 2, column: 3 });
    expect(locateJsonPath(MANIFEST, 'network.x')).toEqual({ line: 8, column: 3 });
    expect(locateJsonPath('{ "a": ', 'a.b')).toEqual({ line: 1, column: 3 });
    expect(locateJsonPath('{not json', 'a')).toEqual({ line: 1, column: 1 });
    expect(locateJsonPath('{ "a": 1, , "b": 2 }', 'b')).toEqual({ line: 1, column: 13 });
    expect(locateJsonPath('[1, , 2]', '1')).toEqual({ line: 1, column: 7 });
    expect(locateJsonPath('{ "a": [1, 2', 'a.5')).toEqual({ line: 1, column: 3 });
    expect(locateJsonPath('{ "a": {"b": 1', 'a.c')).toEqual({ line: 1, column: 3 });
  });
});

describe('console lines (FR-04.5)', () => {
  it('formats logs, fetch summaries and hosts', () => {
    expect(formatLog({ level: 'log', args: ['count', 3, { a: [1] }, null] })).toBe(
      'count 3 {"a":[1]} null',
    );
    expect(
      formatFetch({
        method: 'GET',
        url: 'https://api.github.com/zen',
        durationMs: 123.4,
        status: 200,
        fromCache: true,
      }),
    ).toBe('GET api.github.com 200 · 123 ms · cache');
    expect(
      formatFetch({
        method: 'POST',
        url: 'https://x.test/a',
        durationMs: 5,
        code: 'PROXY_HOST_NOT_ALLOWED',
      }),
    ).toBe('POST x.test PROXY_HOST_NOT_ALLOWED · 5 ms');
    expect(formatFetch({ method: 'GET', url: 'not a url', durationMs: 1 })).toBe(
      'GET not a url — · 1 ms',
    );
    expect(hostOf('https://h.example.com:8443/x')).toBe('h.example.com:8443');
  });

  it('filters by kind and keeps the newest lines', () => {
    const lines = (['log', 'error', 'network'] as const).map((kind, id) => ({
      id,
      kind,
      text: kind,
      at: 0,
    }));
    expect(visibleLines(lines, 'all')).toHaveLength(3);
    expect(visibleLines(lines, 'error').map((l) => l.text)).toEqual(['error']);
    let many: ReturnType<typeof appendLine> = [];
    for (let id = 0; id < MAX_CONSOLE_LINES + 5; id += 1)
      many = appendLine(many, { id, kind: 'log', text: String(id), at: 0 });
    expect(many).toHaveLength(MAX_CONSOLE_LINES);
    expect(many[0]?.id).toBe(5);
  });
});

describe('preview size (FR-04.4)', () => {
  it('custom W×H: whole numbers from 1×1 to the manifest maximum', () => {
    expect(customSize('5', '5')).toEqual({ w: 5, h: 5 });
    expect(customSize('24', '40')).toEqual({ w: 24, h: 40 });
    expect(customSize('0', '5')).toEqual({ error: 'Use whole numbers of at least 1.' });
    expect(customSize('2.5', '5')).toEqual({ error: 'Use whole numbers of at least 1.' });
    expect(customSize('25', '5')).toEqual({ error: 'At most 24 × 40.' });
  });
});

describe('manifest JSON schema for Monaco', () => {
  it('describes the manifest fields', () => {
    const schema = manifestJsonSchema() as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(Object.keys(schema.properties).sort()).toEqual([
      'card',
      'description',
      'name',
      'network',
      'props',
      'secrets',
      'size',
    ]);
    expect(schema.required).toEqual(expect.arrayContaining(['name', 'size']));
  });
});
