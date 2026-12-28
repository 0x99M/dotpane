'use client';
// Loads the self-hosted Monaco editor once (FR-04.2, SEC-17: no CDN; workers are same-origin
// bundles) and configures the languages: `dash` types for component.js and the manifest's JSON
// schema for manifest.json.
import { ManifestSchema } from '@dotpane/shared';
import type * as MonacoModule from 'monaco-editor';
import * as z from 'zod';

export type Monaco = typeof MonacoModule;

function workerFor(label: string): Worker {
  switch (label) {
    case 'typescript':
    case 'javascript':
      return new Worker(new URL('./ts.worker.ts', import.meta.url), {
        type: 'module',
        name: label,
      });
    case 'css':
      return new Worker(new URL('./css.worker.ts', import.meta.url), {
        type: 'module',
        name: label,
      });
    case 'html':
      return new Worker(new URL('./html.worker.ts', import.meta.url), {
        type: 'module',
        name: label,
      });
    case 'json':
      return new Worker(new URL('./json.worker.ts', import.meta.url), {
        type: 'module',
        name: label,
      });
    default:
      return new Worker(new URL('./editor.worker.ts', import.meta.url), {
        type: 'module',
        name: label,
      });
  }
}

/** The manifest's JSON schema, for completion and hovers in manifest.json. */
export function manifestJsonSchema(): object {
  return z.toJSONSchema(ManifestSchema, { io: 'input', unrepresentable: 'any' });
}

function configure(monaco: Monaco, dashDts: string): void {
  const js = monaco.typescript.javascriptDefaults;
  js.setCompilerOptions({
    target: monaco.typescript.ScriptTarget.ESNext,
    module: monaco.typescript.ModuleKind.ESNext,
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: false,
    lib: ['es2022', 'dom'],
  });
  js.addExtraLib(dashDts, 'file:///dash.d.ts');
  monaco.json.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: false,
    schemas: [
      {
        uri: 'https://dotpane.com/schemas/manifest.json',
        fileMatch: ['manifest.json'],
        schema: manifestJsonSchema(),
      },
    ],
  });
}

let loading: Promise<Monaco> | undefined;

export function loadMonaco(): Promise<Monaco> {
  loading ??= (async () => {
    globalThis.MonacoEnvironment = {
      getWorker: (_moduleId: string, label: string) => workerFor(label),
    };
    const monaco = await import('monaco-editor');
    configure(monaco, process.env.DOTPANE_DASH_DTS ?? '');
    return monaco;
  })();
  return loading;
}
