// Turns manifest text into a Manifest, or into editor-friendly errors (FR-04.6, UI-BASIC §3.4).
import type * as z from 'zod';

import { utf8ByteLength } from '../json.ts';
import { DEFAULT_LIMITS } from '../limits.ts';
import {
  type Manifest,
  ManifestSchema,
  type ManifestSchemaOptions,
  createManifestSchema,
} from './schema.ts';

export type PaneFile = 'index.html' | 'style.css' | 'component.js' | 'manifest.json';

export interface ValidationIssue {
  file: PaneFile;
  /** Dotted path inside the file, e.g. "size.min" or "network.2"; "" for the whole file. */
  path: string;
  message: string;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: ValidationIssue[] };

export function formatPath(path: readonly PropertyKey[]): string {
  return path.map(String).join('.');
}

export function issuesFor(file: PaneFile, error: z.ZodError): ValidationIssue[] {
  return error.issues.map((i) => {
    // zod reports unknown keys at the parent; name them so the editor can point at them.
    const keys = i.code === 'unrecognized_keys' ? ` (${i.keys.join(', ')})` : '';
    return { file, path: formatPath(i.path), message: `${i.message}${keys}` };
  });
}

export interface ParseManifestOptions extends ManifestSchemaOptions {
  maxBytes?: number;
}

export function parseManifestText(
  text: string,
  options: ParseManifestOptions = {},
): ParseResult<Manifest> {
  const maxBytes = options.maxBytes ?? DEFAULT_LIMITS.manifestBytes;
  if (utf8ByteLength(text) > maxBytes) {
    return {
      ok: false,
      errors: [
        {
          file: 'manifest.json',
          path: '',
          message: `manifest.json must be at most ${maxBytes} bytes`,
        },
      ],
    };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    const detail = e instanceof SyntaxError ? `: ${e.message}` : '';
    return {
      ok: false,
      errors: [{ file: 'manifest.json', path: '', message: `invalid JSON${detail}` }],
    };
  }
  const schema =
    options.isPublicSuffix === undefined ? ManifestSchema : createManifestSchema(options);
  const result = schema.safeParse(json);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, errors: issuesFor('manifest.json', result.error) };
}

export interface PaneCode {
  html: string;
  css: string;
  js: string;
}

/** FR-04.9: html + css + js ≤ limit, counted in UTF-8 bytes. The error points at the largest file. */
export function checkCodeSize(
  code: PaneCode,
  maxBytes: number = DEFAULT_LIMITS.codeBytesPerVersion,
): ValidationIssue[] {
  const sizes: [PaneFile, number][] = [
    ['index.html', utf8ByteLength(code.html)],
    ['style.css', utf8ByteLength(code.css)],
    ['component.js', utf8ByteLength(code.js)],
  ];
  const total = sizes.reduce((sum, [, n]) => sum + n, 0);
  if (total <= maxBytes) return [];
  const largest = sizes.reduce((a, b) => (b[1] > a[1] ? b : a));
  return [
    {
      file: largest[0],
      path: '',
      message: `html + css + js is ${total} bytes; the limit is ${maxBytes}`,
    },
  ];
}
