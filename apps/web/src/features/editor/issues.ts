// Save-version errors (FR-04.6, UI-BASIC §3.4): "manifest.json · size.min must be ≤ size.default",
// and where in the file each one points, so clicking it opens the file at the field.
import type { PaneFile, ValidationIssue } from '@dotpane/shared';

import { ApiError } from '../../lib/api/client.ts';

export const PANE_FILES: readonly PaneFile[] = [
  'index.html',
  'style.css',
  'component.js',
  'manifest.json',
];

const isPaneFile = (v: unknown): v is PaneFile => PANE_FILES.includes(v as PaneFile);

/**
 * "manifest.json · size.min must be ≤ size.default". The path is added only when the message
 * doesn't already start with it (the api's own messages usually do).
 */
export function formatIssue(issue: ValidationIssue): string {
  return issue.path === '' || issue.message.startsWith(issue.path)
    ? `${issue.file} · ${issue.message}`
    : `${issue.file} · ${issue.path}: ${issue.message}`;
}

/** The field errors of a failed Save version, or one whole-file issue for other failures. */
export function issuesFromError(error: unknown): ValidationIssue[] | undefined {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return undefined;
  const errors = error.problem?.errors ?? [];
  const issues = errors.map((e) => ({
    file: isPaneFile(e.file) ? e.file : 'manifest.json',
    path: e.path,
    message: e.message,
  }));
  return issues.length > 0 ? issues : undefined;
}

export interface TextPosition {
  /** 1-based, as Monaco counts. */
  line: number;
  column: number;
}

function positionAt(text: string, offset: number): TextPosition {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - before.lastIndexOf('\n');
  return { line, column };
}

/**
 * Where a dotted path ("size.min", "network.2") is in JSON text: the start of its key (or of the
 * array element). Falls back to the deepest part found, then the start of the file. A small
 * scanner, so it also works on text the editor is in the middle of changing.
 */
export function locateJsonPath(text: string, path: string): TextPosition {
  const parts = path === '' ? [] : path.split('.');
  let i = 0;
  let found = 0;
  const skipWs = () => {
    while (i < text.length && /\s/.test(text.charAt(i))) i += 1;
  };
  const skipString = () => {
    i += 1;
    while (i < text.length && text.charAt(i) !== '"') i += text.charAt(i) === '\\' ? 2 : 1;
    i += 1;
  };
  const skipValue = () => {
    skipWs();
    const c = text.charAt(i);
    if (c === '"') {
      skipString();
      return;
    }
    if (c === '{' || c === '[') {
      const close = c === '{' ? '}' : ']';
      i += 1;
      for (;;) {
        skipWs();
        if (i >= text.length) return;
        if (text.charAt(i) === close) {
          i += 1;
          return;
        }
        if (text.charAt(i) === ',' || text.charAt(i) === ':') i += 1;
        else skipValue();
      }
    }
    while (i < text.length && !/[\s,}\]]/.test(text.charAt(i))) i += 1;
  };

  for (const part of parts) {
    skipWs();
    const c = text.charAt(i);
    if (c === '{') {
      i += 1;
      let matched = false;
      for (;;) {
        skipWs();
        if (i >= text.length || text.charAt(i) === '}') break;
        if (text.charAt(i) === ',') {
          i += 1;
          continue;
        }
        if (text.charAt(i) !== '"') break;
        const keyStart = i;
        skipString();
        const key = text.slice(keyStart + 1, i - 1);
        skipWs();
        if (text.charAt(i) === ':') i += 1;
        if (key === part) {
          found = keyStart;
          matched = true;
          break;
        }
        skipValue();
      }
      if (!matched) break;
    } else if (c === '[') {
      const index = Number(part);
      if (!Number.isInteger(index)) break;
      i += 1;
      let n = 0;
      let matched = false;
      for (;;) {
        skipWs();
        if (i >= text.length || text.charAt(i) === ']') break;
        if (text.charAt(i) === ',') {
          i += 1;
          continue;
        }
        if (n === index) {
          found = i;
          matched = true;
          break;
        }
        skipValue();
        n += 1;
      }
      if (!matched) break;
    } else break;
  }
  return positionAt(text, found);
}
