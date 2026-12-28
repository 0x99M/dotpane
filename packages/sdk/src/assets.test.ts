// sdk.js and frame.html as usercontent serves them (TDD §6.2, §6.3; OQ-17).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  buildRuntimeAssets,
  readRuntimeAssets,
  runtimeBuildId,
  writeRuntimeAssets,
} from './assets.ts';

describe('runtime assets', () => {
  it('bundles sdk.js as a dependency-free IIFE that defines nothing global but dash', async () => {
    const assets = await buildRuntimeAssets();
    expect(assets.sdkJs.startsWith('"use strict";(()=>{')).toBe(true);
    expect(assets.sdkJs).not.toMatch(/\bzod\b|ZodError|require\(|import\s*\(/);
    expect(assets.sdkJs.length).toBeLessThan(40_000);
    expect(assets.buildId).toMatch(/^[0-9a-f]{16}$/);
    expect(assets.buildId).toBe(runtimeBuildId(assets.frameHtml, assets.sdkJs));
    expect(assets.dashDts).toContain('declare const dash: Dash;');
  }, 30_000);

  it('frame.html loads sdk.js from its own directory and has the pane root', async () => {
    const { frameHtml } = await buildRuntimeAssets();
    expect(frameHtml).toContain('<script src="sdk.js"></script>');
    expect(frameHtml).toContain('<div id="pane-root"></div>');
    expect(frameHtml).not.toMatch(/https?:\/\//);
  }, 30_000);

  it('the build id changes with either file and is recomputed on read', () => {
    expect(runtimeBuildId('a', 'b')).not.toBe(runtimeBuildId('a', 'c'));
    expect(runtimeBuildId('a', 'b')).not.toBe(runtimeBuildId('x', 'b'));
    const dir = mkdtempSync(join(tmpdir(), 'dp-runtime-'));
    try {
      const url = pathToFileURL(`${dir}/`);
      writeRuntimeAssets({ buildId: 'ignored', frameHtml: 'f', sdkJs: 's', dashDts: 'd' }, url);
      expect(readRuntimeAssets(url)).toEqual({
        buildId: runtimeBuildId('f', 's'),
        frameHtml: 'f',
        sdkJs: 's',
        dashDts: 'd',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
