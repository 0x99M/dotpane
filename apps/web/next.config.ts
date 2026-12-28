import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readRuntimeAssets } from '@dotpane/sdk';
import type { NextConfig } from 'next';

import { STATIC_SECURITY_HEADERS } from './src/security/headers.ts';

const here = dirname(fileURLToPath(import.meta.url));
const runtime = readRuntimeAssets();

const nextConfig: NextConfig = {
  // The pane runtime's build id, from the same commit's @dotpane/sdk build that usercontent
  // serves (OQ-17, OQ-68). Inlined at build time; frames load /runtime/v1/{buildId}/frame.html.
  // dash.d.ts (the SDK's types) is inlined for the editor's autocomplete (FR-04.2).
  env: {
    DOTPANE_RUNTIME_BUILD_ID: runtime.buildId,
    DOTPANE_DASH_DTS: runtime.dashDts,
    // Test-only hooks (TEST-PLAN §6.7): always inlined as '0' or '1', so production builds drop them.
    NEXT_PUBLIC_DP_TEST: process.env.NEXT_PUBLIC_DP_TEST === '1' ? '1' : '0',
  },
  reactStrictMode: true,
  poweredByHeader: false,
  // `next dev` would otherwise write an AGENTS.md into the app directory.
  agentRules: false,
  // The monorepo root, so Turbopack and output tracing see the workspace packages.
  turbopack: { root: join(here, '../..') },
  outputFileTracingRoot: join(here, '../..'),
  // HSTS, nosniff and Referrer-Policy on every response (SEC-17). The CSP is per request
  // (src/proxy.ts).
  headers: () => Promise.resolve([{ source: '/:path*', headers: [...STATIC_SECURITY_HEADERS] }]),
};

export default nextConfig;
