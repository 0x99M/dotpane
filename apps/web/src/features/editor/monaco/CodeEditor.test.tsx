// @vitest-environment happy-dom
// CodeEditor's reveal (Save version errors jump to the field, UI-BASIC §3.4) with a fake Monaco
// whose loading the test controls: a jump asked for while Monaco is still loading must not be
// lost (TC-E2E-016 clicked a problem before the editor had loaded).
import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CodeEditor, type CodeEditorHandle } from './CodeEditor.tsx';

const fake = vi.hoisted(() => {
  const state: { resolve: (monaco: unknown) => void; calls: unknown[][] } = {
    resolve: () => undefined,
    calls: [],
  };
  const model = (uri: string) => ({
    uri,
    onDidChangeContent: () => ({ dispose: () => undefined }),
    getValue: () => '',
    dispose: () => undefined,
  });
  const monaco = {
    Uri: { parse: (s: string) => s },
    editor: {
      // OQ-152: the editor is told the page's theme as it is created.
      setTheme: () => undefined,
      createModel: (_value: string, _language: string, uri: string) => model(uri),
      create: () => ({
        setModel: (m: { uri: string } | null) => state.calls.push(['setModel', m?.uri]),
        setPosition: (p: unknown) => state.calls.push(['setPosition', p]),
        revealPositionInCenter: (p: unknown) => state.calls.push(['reveal', p]),
        focus: () => state.calls.push(['focus']),
        updateOptions: () => undefined,
        dispose: () => undefined,
      }),
    },
  };
  return { state, monaco };
});

vi.mock('./load.ts', () => ({
  loadMonaco: () =>
    new Promise((resolve) => {
      fake.state.resolve = resolve;
    }),
}));

const FILES = {
  'index.html': '',
  'style.css': '',
  'component.js': '',
  'manifest.json': '{}',
};

beforeEach(() => {
  fake.state.calls.length = 0;
});

describe('CodeEditor reveal', () => {
  it('a jump asked for while Monaco is loading happens once it has loaded', async () => {
    const ref = createRef<CodeEditorHandle>();
    render(
      <CodeEditor ref={ref} files={FILES} active="manifest.json" onChange={() => undefined} />,
    );
    act(() => {
      ref.current?.reveal('manifest.json', { line: 8, column: 5 });
    });
    expect(fake.state.calls).toEqual([]);
    await act(async () => {
      fake.state.resolve(fake.monaco);
      await Promise.resolve();
    });
    const calls = fake.state.calls;
    const at = calls.findIndex((c) => c[0] === 'setPosition');
    expect(calls[at]).toEqual(['setPosition', { lineNumber: 8, column: 5 }]);
    expect(calls.slice(at)).toContainEqual(['reveal', { lineNumber: 8, column: 5 }]);
    expect(calls.slice(at)).toContainEqual(['focus']);
    // Nothing after the jump switches to another file (the same model again is a no-op).
    expect(
      calls.slice(at).filter((c) => c[0] === 'setModel' && c[1] !== 'file:///manifest.json'),
    ).toEqual([]);
  });

  it('a jump after loading happens at once', async () => {
    const ref = createRef<CodeEditorHandle>();
    render(<CodeEditor ref={ref} files={FILES} active="index.html" onChange={() => undefined} />);
    await act(async () => {
      fake.state.resolve(fake.monaco);
      await Promise.resolve();
    });
    fake.state.calls.length = 0;
    act(() => {
      ref.current?.reveal('manifest.json', { line: 2, column: 1 });
    });
    expect(fake.state.calls).toEqual([
      ['setModel', 'file:///manifest.json'],
      ['setPosition', { lineNumber: 2, column: 1 }],
      ['reveal', { lineNumber: 2, column: 1 }],
      ['focus'],
    ]);
  });
});
