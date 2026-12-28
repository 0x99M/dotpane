// The runtime files usercontent serves (TDD §6.2) and the editor's dash.d.ts. The build id is a
// hash of frame.html and sdk.js, so the immutable /runtime/v1/{buildId}/ paths change whenever
// either file does (OQ-17).
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

import { sha256Hex } from '@dotpane/crypto';
import { RUNTIME_HEADER_RULES } from '@dotpane/shared';

import { FRAME_HTML } from './frame-html.ts';

export interface RuntimeAssets {
  buildId: string;
  frameHtml: string;
  sdkJs: string;
  dashDts: string;
}

const DASH_DTS = new URL('../src/dash.d.ts', import.meta.url);
const ENTRY = new URL('../src/runtime/main.ts', import.meta.url);
export const DIST_RUNTIME_DIR = new URL('../dist/runtime/', import.meta.url);

/**
 * The runtime's id: its two files and, from version 2, its header rules (LR-55). A kept build
 * from before passes the rules it was served under.
 */
export const runtimeBuildId = (
  frameHtml: string,
  sdkJs: string,
  rules: number = RUNTIME_HEADER_RULES,
): string =>
  sha256Hex(
    rules <= 1 ? `${frameHtml}\n${sdkJs}` : `${frameHtml}\n${sdkJs}\nheader-rules:${String(rules)}`,
  ).slice(0, 16);

/** Bundles sdk.js from source with esbuild (a devDependency: build and tests only). */
export async function buildRuntimeAssets(): Promise<RuntimeAssets> {
  const esbuild = await import('esbuild');
  const result = await esbuild.build({
    entryPoints: [ENTRY.pathname],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    conditions: ['@dotpane/source'],
    minify: true,
    legalComments: 'none',
    write: false,
  });
  const sdkJs = result.outputFiles[0]?.text ?? '';
  return {
    buildId: runtimeBuildId(FRAME_HTML, sdkJs),
    frameHtml: FRAME_HTML,
    sdkJs,
    dashDts: readFileSync(DASH_DTS, 'utf8'),
  };
}

export function writeRuntimeAssets(assets: RuntimeAssets, dir: URL = DIST_RUNTIME_DIR): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL('frame.html', dir), assets.frameHtml);
  writeFileSync(new URL('sdk.js', dir), assets.sdkJs);
  writeFileSync(new URL('dash.d.ts', dir), assets.dashDts);
  writeFileSync(new URL('runtime.json', dir), `${JSON.stringify({ buildId: assets.buildId })}\n`);
}

/** Reads a built runtime (production). The build id is recomputed, never trusted from disk. */
export function readRuntimeAssets(dir: URL = DIST_RUNTIME_DIR): RuntimeAssets {
  const frameHtml = readFileSync(new URL('frame.html', dir), 'utf8');
  const sdkJs = readFileSync(new URL('sdk.js', dir), 'utf8');
  return {
    buildId: runtimeBuildId(frameHtml, sdkJs),
    frameHtml,
    sdkJs,
    dashDts: readFileSync(new URL('dash.d.ts', dir), 'utf8'),
  };
}
