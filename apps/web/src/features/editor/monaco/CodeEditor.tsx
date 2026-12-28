'use client';
// The four pane files in one Monaco editor (FR-04.2): one model per file, switched by the tabs,
// so each keeps its own undo history and cursor. `reveal` jumps to a position (Save version
// errors, UI-BASIC §3.4).
import type { PaneFile } from '@dotpane/shared';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';

import { watchDark } from '../../../lib/theme.ts';
import type { TextPosition } from '../issues.ts';
import { loadMonaco, type Monaco } from './load.ts';

type Editor = ReturnType<Monaco['editor']['create']>;
type Model = ReturnType<Monaco['editor']['createModel']>;
interface Instance {
  editor: Editor;
  models: Map<PaneFile, Model>;
}

function jump(current: Instance, file: PaneFile, position: TextPosition): void {
  const model = current.models.get(file);
  if (model === undefined) return;
  current.editor.setModel(model);
  current.editor.setPosition({ lineNumber: position.line, column: position.column });
  current.editor.revealPositionInCenter({ lineNumber: position.line, column: position.column });
  current.editor.focus();
}

const LANGUAGE: Record<PaneFile, string> = {
  'index.html': 'html',
  'style.css': 'css',
  'component.js': 'javascript',
  'manifest.json': 'json',
};

export interface CodeEditorHandle {
  reveal: (file: PaneFile, position: TextPosition) => void;
  /**
   * LR-71: replaces every file's text (opening an older version) as an edit, so Undo in each
   * file brings the text before back and the change is saved like typing.
   */
  replaceAll: (files: Readonly<Record<PaneFile, string>>) => void;
}

export interface CodeEditorProps {
  /** Initial text of each file (later edits are the editor's own). */
  files: Readonly<Record<PaneFile, string>>;
  active: PaneFile;
  onChange: (file: PaneFile, text: string) => void;
  ref?: Ref<CodeEditorHandle>;
}

export function CodeEditor({ files, active, onChange, ref }: CodeEditorProps) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<Instance | null>(null);
  // A jump asked for before Monaco has loaded; applied once it has (TC-E2E-016).
  const pending = useRef<{ file: PaneFile; position: TextPosition } | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef({ files, active, onChange });
  useEffect(() => {
    latest.current = { files, active, onChange };
  });

  useEffect(() => {
    let disposed = false;
    let cleanup: () => void = () => undefined;
    loadMonaco().then(
      (monaco) => {
        const element = container.current;
        if (disposed || element === null) return;
        const { files: initial, active: first } = latest.current;
        const models = new Map<PaneFile, Model>(
          (Object.keys(LANGUAGE) as PaneFile[]).map((file) => [
            file,
            monaco.editor.createModel(
              initial[file],
              LANGUAGE[file],
              monaco.Uri.parse(`file:///${file}`),
            ),
          ]),
        );
        const editor = monaco.editor.create(element, {
          model: models.get(first) ?? null,
          automaticLayout: true,
          minimap: { enabled: false },
          fontSize: 13,
          tabSize: 2,
          scrollBeyondLastLine: false,
          fixedOverflowWidgets: true,
          ariaLabel: `${first} editor`,
        });
        const subscriptions = [...models].map(([file, model]) =>
          model.onDidChangeContent(() => {
            latest.current.onChange(file, model.getValue());
          }),
        );
        // OQ-152: the editor's own light and dark, with the page's.
        const paint = (dark: boolean) => {
          monaco.editor.setTheme(dark ? 'vs-dark' : 'vs');
        };
        paint(document.documentElement.dataset['theme'] === 'dark');
        const unwatch = watchDark(paint);
        instance.current = { editor, models };
        if (pending.current !== null) {
          jump(instance.current, pending.current.file, pending.current.position);
          pending.current = null;
        }
        setReady(true);
        cleanup = () => {
          unwatch();
          for (const s of subscriptions) s.dispose();
          editor.dispose();
          for (const m of models.values()) m.dispose();
          instance.current = null;
        };
      },
      () => {
        if (!disposed) setFailed(true);
      },
    );
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  useEffect(() => {
    const current = instance.current;
    const model = current?.models.get(active);
    if (current === null || model === undefined) return;
    current.editor.setModel(model);
    current.editor.updateOptions({ ariaLabel: `${active} editor` });
  }, [active, ready]);

  useImperativeHandle(
    ref,
    () => ({
      reveal: (file, position) => {
        if (instance.current === null) pending.current = { file, position };
        else jump(instance.current, file, position);
      },
      replaceAll: (next) => {
        const current = instance.current;
        for (const file of Object.keys(LANGUAGE) as PaneFile[]) {
          const model = current?.models.get(file);
          // Not loaded yet: the models are made from the files given, so pass the text on.
          if (model === undefined) latest.current.onChange(file, next[file]);
          else if (model.getValue() !== next[file])
            model.pushEditOperations(
              [],
              [{ range: model.getFullModelRange(), text: next[file] }],
              () => null,
            );
        }
      },
    }),
    [],
  );

  return (
    <div className="relative h-full min-h-64">
      <div ref={container} className="absolute inset-0" data-testid="code-editor" />
      {!ready && !failed && (
        <p className="absolute inset-0 p-3 text-sm text-muted" aria-live="polite">
          Loading editor…
        </p>
      )}
      {failed && (
        <p role="alert" className="absolute inset-0 p-3 text-sm text-danger">
          The editor couldn&apos;t load. Reload the page.
        </p>
      )}
    </div>
  );
}
