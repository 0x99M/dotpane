# Dependencies

CLAUDE.md rule 5: every **runtime** dependency (`dependencies` in any `package.json`) has a one-line justification here. `scripts/check-deps.ts` (TC-STA-007) fails the build otherwise. Versions are pinned exactly in each `package.json` and in `pnpm-lock.yaml`.

## Runtime dependencies

| Package | Used by | Why |
| --- | --- | --- |
| `zod` | packages/shared | Every cross-boundary schema (TDD §1 principle 6); the only runtime dependency `@dotpane/shared` may have (TDD §3). |
| `drizzle-orm` | packages/db | ORM, query builder and migrator (CLAUDE.md tech choices). |
| `pg` | packages/db | PostgreSQL driver used by Drizzle (node-postgres). |
| `uuidv7` | packages/db | Time-ordered UUID v7 ids (TDD §4). |
| `ipaddr.js` | packages/net-guard | Parses and classifies IPv4/IPv6 addresses (SEC-01); named in CLAUDE.md tech choices. A second layer behind net-guard's own CIDR block list. |
| `tldts` | packages/net-guard | Public-suffix list for rejecting wildcards like `*.co.uk` (OQ-46/56), and later the usercontent same-site boot guard (SEC-08). The api reaches it through `@dotpane/net-guard`'s `isPublicSuffix` when validating manifests (T-08). |
| `fastify` | tooling/mock-upstream | HTTPS test server for the mock upstream (TDD §15); the same framework egress and usercontent will use. |
| `@peculiar/x509` | tooling/mock-upstream | Generates the throwaway test CA and leaf certificate with WebCrypto (OQ-15); Node has no X.509 *generation* API. |
| `reflect-metadata` | tooling/mock-upstream, apps/api | Polyfill that `@peculiar/x509` (via tsyringe) and NestJS's decorators require at runtime. |
| `@nestjs/common` | apps/api | The api framework fixed in CLAUDE.md: NestJS with the Fastify adapter. |
| `@nestjs/core` | apps/api | Same as above. |
| `@nestjs/platform-fastify` | apps/api | Same as above (the Fastify adapter). |
| `rxjs` | apps/api | Required peer of NestJS (interceptors and lifecycle are built on it). |
| `fastify` | apps/api | Imported directly for request/reply types and hooks (CSRF, request id); the same version the Nest adapter uses. |
| `ioredis` | apps/api | Redis client for rate limits, counters and cache (CLAUDE.md tech choices, TDD §13). |
| `pino` | apps/api | JSON logging with path redaction (TDD §17, SEC-03). |
| `nodemailer` | apps/api | SMTP transport for magic-link email to Mailpit in dev/test/staging (TDD §12, OQ-48). Production uses Resend's HTTP API through `fetch`, so no Resend SDK. |
| `uuidv7` | apps/api | Secret ids are chosen before encryption because they are part of the AAD (TDD §10.1, SEC-16); UUID v7 like every other id (TDD §4). Same version as packages/db. |
| `zod` | apps/api | Validates the api environment at boot (TDD §14) and GitHub API responses; the same version as `@dotpane/shared`. |
| `fastify` | apps/egress | HTTP server for `POST /v1/fetch` (CLAUDE.md tech choices: Fastify + undici); raw-body parsing for signature checks and the 512 KB body limit before parsing (TDD §9.2). |
| `undici` | apps/egress | Outbound HTTP client whose connector takes a custom `lookup`, so the socket goes only to the vetted address (TDD §9.3, SEC-02). Node's bundled copy doesn't export `Agent` or `buildConnector`. |
| `pino` | apps/egress | JSON logging; egress logs only `{requestId, host, status, durationMs, bytes, resolvedAddress}` (SEC-05). Same version as the api. |
| `zod` | apps/egress | Validates the egress environment at boot (TDD §14); same version as `@dotpane/shared`. |
| `fastify` | apps/usercontent | Serves the two runtime files with exact headers (TDD §6.2); the framework the other services use. |
| `pino` | apps/usercontent | JSON logging (TDD §17); same version as the api and egress. |
| `tldts` | apps/usercontent | Registrable domain (eTLD+1) for the production same-site boot guard (SEC-08); same version as net-guard. |
| `zod` | apps/usercontent | Validates the usercontent environment at boot (TDD §14); same version as `@dotpane/shared`. |
| `ioredis` | apps/jobs | Reads the usage counters for the rollup (TDD §18); same client and version as the api. |
| `pino` | apps/jobs | JSON logs with connection strings redacted (TDD §17); same version as the api. |
| `zod` | apps/jobs | Validates the jobs environment at start (TDD §14); same version as `@dotpane/shared`. |
| `zod` | packages/gallery | Validates each Gallery pane's `gallery.json` when the api loads them (FR-13, TDD §5.5); same version as `@dotpane/shared`. |
| `next` | apps/web | The web framework fixed in CLAUDE.md (App Router); its proxy sets the per-request CSP nonce (SEC-17) and forwards `/api` (TDD §2). |
| `astro` | apps/site | Builds the public site to static HTML (docs/SITE.md §5); the owner chose it for the site, which is outside the app's fixed stack. Nothing of it runs in production except the HTML, CSS and the few small scripts it emits, so it is a dev dependency since 2026-11-18 (OQ-99): the site's image has no `node_modules`. |
| `react` | apps/web | Required by Next.js; the UI is React components. |
| `react-dom` | apps/web | React's DOM renderer, required by Next.js. |
| `radix-ui` | apps/web | Accessible primitives named in CLAUDE.md/UI-BASIC §1 (dialog focus trap, tabs, toast, dropdown menu). The umbrella package; only the imported primitives are bundled. |
| `monaco-editor` | apps/web | The code editor named in CLAUDE.md (FR-04.2), self-hosted: its ESM build and web workers are bundled by Next and served from our origin (SEC-17: no CDN, workers same-origin). Loaded only on the editor page. |
| `react-grid-layout` | apps/web | The canvas grid named in CLAUDE.md/TASKS T-14: drag, corner resize, no compaction with collisions prevented. v2 (TypeScript, pluggable compactor). |
| `@tanstack/react-query` | apps/web | Server-state cache named in CLAUDE.md: request de-duplication, retries for 5xx only, optimistic updates (canvas reorder, layout). |
| `zod` | apps/web | Validates the web environment at start (TDD §14); the shared DTO schemas the client checks responses with are zod too. Same version as `@dotpane/shared`. |
| `chart.js` | apps/usercontent | Served as one file at `/vendor/chart.js@4.6.1/chart.umd.min.js` for the Chart template (LR-13, OQ-114): a frame for a pane someone else wrote may load scripts only from usercontent, not the CDN. The same pinned version the root already used for tests. Nothing in usercontent runs it. |

## Toolchain (devDependencies, root)

Not checked by the script; listed so version choices are explained.

| Package | Why |
| --- | --- |
| k6 v1.8.2 (CI binary, not an npm package) | Load tests TC-LD-001/002 (TESTING §4.9). Installed in the `load` job from the GitHub release tarball and verified against its published SHA-256. v1.x because its `handleSummary` format is what `apps/api/src/bin/load-test.ts` reads. |
| `typescript` 6.0.x | Type checking and library builds. **Not 7.x:** typescript-eslint supports `<6.1`, and TS 7 (native port) changes the JS API that ESLint, Next.js and Nest tooling use. Revisit when typescript-eslint supports 7. |
| `turbo` | Monorepo task runner (CLAUDE.md). Runs build/typecheck only; tests run through root Vitest so results are never replayed from cache (TEST-PLAN §5.5). |
| `vitest`, `@vitest/coverage-v8`, `vite` | Test runner and coverage (TESTING §2). Vitest 5 has `vite` as a peer. |
| `eslint`, `@eslint/js`, `typescript-eslint`, `@vitest/eslint-plugin`, `eslint-config-prettier`, `globals` | Linting, including the crypto-boundary and no-skipped-test rules (TC-STA-005/006). |
| `prettier` | Formatting (G1). |
| `tailwindcss`, `@tailwindcss/postcss` (apps/web) | Tailwind CSS 4 (CLAUDE.md), compiled at build time by Next's PostCSS step; the theme is the token file (UI-BASIC §1). |
| `@testing-library/react`, `@testing-library/dom`, `@testing-library/user-event` (apps/web) | Component tests for the shared UI, shell and pages, queried by role and label (T-13). |
| `@types/react`, `@types/react-dom` (apps/web) | React types matching React 19. |
| `eslint-plugin-react-hooks`, `@next/eslint-plugin-next` | Hooks rules and Next.js checks for `apps/web`. |
| `happy-dom` | DOM for the SDK, frame-host and web component tests (TEST-PLAN §3.15): real `MessageChannel`, inline module scripts in a fresh window per test. Test-only; pane code never runs in it outside tests. |
| `esbuild` (packages/sdk) | Bundles the in-frame runtime into the `sdk.js` IIFE (TDD §3). Build and tests only; the same version Vite already brings in. |
| `@types/node` 24.x | Types matching the Node 24 runtime. |
| `yaml` | `scripts/check-workflows.ts` parses workflow files (TC-STA-008). |
| `drizzle-kit` (packages/db) | Generates SQL migrations from the schema; also the drift check in TC-DB-001. |
| `testcontainers`, `@testcontainers/postgresql` (packages/db) | Real Postgres 18 per test worker in CI (TESTING §5). |
| `fast-check` | Property-based tests (layout validator, schema round trips; TEST-PLAN TC-LY-011, TC-PN-012). |
| `testcontainers` (apps/jobs) | Redis for the jobs' integration tests (TC-JOB-003/004). |
| `testcontainers` (apps/api), `drizzle-orm` (apps/api, tests) | api integration tests: Redis 8 and Mailpit containers; raw SQL assertions against the test database. |
| `@types/nodemailer` | Types for the SMTP transport. |
| `@playwright/test` 1.65.0 | E2E, hostile-pane and accessibility suites on Chromium, Firefox and WebKit (TESTING §2, G6). Browsers are installed per CI job (`playwright install --with-deps`); locally, `pnpm e2e:browsers` runs them from the official image of the same version (OQ-74). |
| `@axe-core/playwright` 4.14.0 | Runs axe-core inside the Playwright pages for TC-A11Y-001…008 (TESTING §2). |
| `chart.js` 4.6.1 | Not used by the app. The Chart template loads this exact version from jsDelivr; the E2E network guard serves it from `node_modules` instead, because the stack has no internet (TEST-PLAN §7 R-16). |

## Tools fetched by scripts

| Tool | Version | How |
| --- | --- | --- |
| gitleaks | 8.30.1 | `scripts/gitleaks.ts` downloads the release tarball and verifies its SHA-256 before use. |
| Playwright browsers image | `mcr.microsoft.com/playwright:v1.65.0-noble`, digest-pinned | `pnpm e2e:browsers` (local only, for hosts Playwright doesn't support; OQ-74). |
| Caddy | 2.11.9 (`caddy:2.11.9-alpine`, digest-pinned) | The e2e profile's `tls` service: HTTPS in front of web and usercontent (OQ-16, OQ-74). |
| Railway CLI | v5.71.0 (`railway-v5.71.0-x86_64-unknown-linux-musl.tar.gz`, SHA-256 pinned) | `.github/actions/railway-cli` for deploy.yml's `railway up` (OQ-75). Not the npm package, whose postinstall downloads the binary unverified. |
| turbo (in Docker builds) | 2.11.10 (`pnpm dlx`, same as the lockfile) | `turbo prune --docker` in each app's Dockerfile prune stage. |
| docker/setup-buildx-action, login-action, build-push-action | v4.4.1, v4.7.0, v7.4.0 (commit SHAs pinned) | deploy.yml's `build` job: images to GHCR as evidence (OQ-44). |

## Overrides (transitive versions forced in `pnpm-workspace.yaml`)

| Package | Forced version | Why |
| --- | --- | --- |
| `dompurify` | 3.5.1 | `monaco-editor` 0.57.0 pins 3.4.15, which has a critical and a high advisory (GHSA-cg2g-xh64-v4q7, GHSA-mrv2-3pqr-j5jr) plus three low ones, fixed in 3.4.17; 3.5.1 also fixes GHSA-hrxw-jjj6-2g2j (high, 2026-12) and a moderate one fixed in 3.4.18. 3.5 ends the 3.4 line; its behaviour changes are for DOM-node input, `IN_PLACE` and hooks, not the string input Monaco's hover markdown uses. Monaco 0.58.0 still pins 3.4.17. Remove once Monaco ships 3.5.1 or later. |
