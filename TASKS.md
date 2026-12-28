# TASKS.md — Dotpane Phase 1

Work in order. Each task is one reviewable change that ends with `pnpm verify` green and is pushed straight to `main` (no pull requests). Tasks marked **⏸ CHECKPOINT** end with a written summary for the human. Wait for approval before continuing.

Status legend: `[ ]` todo · `[~]` in progress · `[x]` done. Update this file as you go.

---

## [x] T-00 Orientation
Read `CLAUDE.md` and every file in `docs/`. Create `docs/OPEN-QUESTIONS.md` listing anything unclear or contradictory, each with your proposed default. Do not block on questions; continue with the defaults.
**Done when:** `docs/OPEN-QUESTIONS.md` exists (it may say "none").

## [x] T-01 Test plan ⏸ CHECKPOINT (approved 2026-11-07)
Write `docs/TEST-PLAN.md` from `docs/TESTING.md`:
- Numbered cases `TC-<AREA>-<NNN>` for every bullet in TESTING §4, each with purpose, preconditions, steps, expected result, layer, and linked `FR-*`/`SEC-*`.
- A traceability table: every `FR-*` in PRD and every `SEC-*` in TDD §11 → test case IDs. No ID may be left unmapped.
- The CI design: workflow files, jobs, triggers, caching, services, and how each gate in TESTING §6 is enforced (branch protection, deploy workflow with GitHub environment approval).
- The fixture list (panes, seed data, mock-upstream routes) and how test data is reset.
- Risks to test reliability and how you avoid flakiness.
**Done when:** the plan is complete and you have stopped for human review. **Write no application code before approval.**

## [x] T-02 Monorepo scaffold and tooling (compose verified since: the gates run on it)
- pnpm workspaces + Turborepo; `packages/config` (tsconfig strict, eslint, prettier); Node 24; ESM.
- Empty apps and packages from the CLAUDE.md layout, each with a passing placeholder test.
- `docker-compose.yml`: postgres, redis, mailpit, mock-upstream (implement `tooling/mock-upstream` routes from TDD §15), and the `kms` profile with Infisical + its Postgres/Redis.
- Root scripts from CLAUDE.md, including `pnpm verify`.
- CI workflow (`.github/workflows/ci.yml`) running G1–G4 as designed in T-01; gitleaks; coverage thresholds wired (they start enforcing as packages get code).
- A `scripts/check-traceability.ts` that fails if any `FR-*`/`SEC-*` in docs is missing from `docs/TEST-PLAN.md`.
- `docs/DEPENDENCIES.md` started.
**Done when:** a fresh clone runs `pnpm install && pnpm verify` green and `pnpm dev` starts the compose services.

## [x] T-03 `packages/shared`
zod schemas and types: Manifest (TDD §7, all rules), LayoutItem, every API DTO in TDD §5.2, the FrameMessage union (TDD §6.4), Egress request/response (TDD §9), `ErrorCode`, `LIMITS` with env override helpers, `PLACEHOLDER_RE`, hostname pattern rules.
**Tests:** exhaustive manifest validation cases (valid examples, each rule broken), placeholder regex cases, schema round-trips.

## [x] T-04 `packages/net-guard` (test-first)
`parseAllowedUrl`, `normalizeHost`, `isHostAllowed`, `classifyIp`, `assertPublicAddresses`, following TDD §8 step 3 and SEC-01.
**Tests:** all of TESTING §4.1 at ≥ 95% branch coverage.

## [x] T-05 `packages/crypto` + KMS spike (api-level TC-CR-010/012/018/020/021 land with T-09)
- AES-256-GCM `encryptSecret`/`decryptSecret` with AAD (TDD §10.1); `generateDataKey`; `hmacSign`/`hmacVerify`; `scrubSecrets` (raw, percent-encoded, base64; skip < 8 chars).
- `KeyProvider` interface, `LocalDevKeyProvider`, `InfisicalKeyProvider` (TDD §10.2: universal-auth token caching, retries, circuit breaker).
- **Spike first:** start the compose `kms` profile, create a KMS key and machine identity, and prove encrypt/decrypt works on self-hosted Infisical without a licence. Document the exact setup steps in `docs/INFISICAL-SETUP.md`. If KMS needs a licence, **stop and report** with an `OpenBaoTransitKeyProvider` proposal.
**Tests:** TESTING §4.4, including the KMS contract job against the container.

## [x] T-06 `packages/db`
Drizzle schema exactly as TDD §4 (constraints, indexes, cascades), migrations, `createDb`, and repositories that always take `userId`. Seed script for the demo user (TESTING §4.10).
**Tests:** migration tests; repository tests with Testcontainers, including cross-user isolation at the repository level.

## [x] T-07 api foundation + auth
- NestJS with Fastify adapter; zod validation pipe; problem+json error filter; request id; pino with redaction (TDD §17); env validation with boot guards (SEC-10); `/healthz`, `/readyz`.
- CSRF guard (SEC-13) applied globally to non-GET routes.
- Auth (TDD §12): magic link (Resend in production, SMTP to Mailpit in dev/test), GitHub OAuth with arctic + PKCE, sessions, invites, sign-out, `GET/DELETE /me`. Invite CLI.
- Redis rate limiter utility (TDD §13).
**Tests:** TESTING §4.5, plus log-redaction capture tests.

## [x] T-08 Canvases, panes, instances, layout
All endpoints for canvases, panes (draft autosave, save version with validation and content-hash dedupe, delete-in-use), instances (placement, props validation, bindings), layout (atomic PUT with optimistic concurrency, overlap/bounds/min-max checks), `GET /instances/:id/runtime`, preview bindings, storage endpoints with limits.
**Tests:** TESTING §4.6, including the generated IDOR test over the whole route table.

## [x] T-09 Secrets vault
Endpoints in TDD §5.2 using `@dotpane/crypto`: DEK creation on first secret, encryption with AAD, hint, allowed-hosts validation (same rules as manifest `network` entries, no wildcards in Phase 1), binding counts, `last_used_at`, delete with confirm, audit log entries, DEK cache invalidation. `secrets:rewrap` CLI.
**Tests:** value never in any response, log or audit meta (SEC-03 sweep); AAD tamper tests; limits.

## [x] T-10 Egress service
Fastify app per TDD §9: verification order, nonce LRU, secret rotation, schema validation, net-guard re-check, pinned-address undici agent, manual redirects, size and time limits with decompression limit, user agent, safe logging, `/healthz`, boot guard for `EGRESS_TEST_ALLOW_HOSTS`. Also the api-side `EgressClient` (signing, timeouts, error mapping).
**Tests:** TESTING §4.2, including the DNS-rebinding test that asserts the connected remote address.

## [x] T-11 Proxy endpoint ⏸ CHECKPOINT
`POST /api/v1/proxy` following TDD §8 step by step: context loading (instance and preview), manifest, URL and host checks, header filtering, placeholder resolution with all SEC-15 checks, rate limits/inflight/quota (fail closed), cache with secret-free keys, decryption with DEK cache, egress call, scrubbing, cache store, logging, usage counters, response encoding.
**Tests:** TESTING §4.3 complete; load test script for TESTING §4.9 (first run).
**Checkpoint summary:** the security suite results, proxy p95 overhead from the first load run, and any deviations from the TDD.

## [x] T-12 Pane runtime: usercontent, SDK, frame-host
- `packages/sdk`: frame runtime (boot sequence TDD §6.3, first-`dp:init`-only rule, injection of css/html/js as a module, error forwarding) and the `dash` API (TDD §6.5) including refresh scheduling and visibility handling. Build to `sdk.js` (IIFE) + `dash.d.ts`.
- `apps/usercontent`: serves `/runtime/v1/frame.html` and `/runtime/v1/sdk.js` with the exact headers in TDD §6.2; same-site boot guard.
- `packages/frame-host`: `FrameHost` (iframe creation with exact attributes, MessageChannel, RPC with validation, size and rate limits, visibility via IntersectionObserver + Page Visibility, event bus between frames of one canvas, error overlay hooks).
**Tests:** TESTING §4.7 (contract and unit here; the hostile-pane E2E lands in T-18 but write the fixture now).

## [x] T-13 Web app shell and auth pages
Next.js App Router; `/api/:path*` rewrite to `API_INTERNAL_URL`; security headers and CSP with nonces (SEC-17); tokens file and shared UI components (UI-BASIC §1); app shell with sidebar; sign-in page; account page; TanStack Query setup; error and empty states.
**Tests:** component tests for shared UI; header tests (CSP present and exact).

## [x] T-14 Canvas screen
Canvas page per UI-BASIC §3.2: dotted grid, react-grid-layout (free placement, `preventCollision`, `compactType: null`), View/Edit modes, settings panel, add-pane dialog, debounced layout save with conflict handling, pane state overlays, mobile stacked view, FrameHost per instance with props/resize/visibility wiring.
**Tests:** component tests for layout math (px ↔ cells, first-free-spot), plus E2E flows in T-18.

## [x] T-15 Pane editor
Editor page per UI-BASIC §3.4: self-hosted Monaco with `dash.d.ts`, four file tabs, 800 ms autosave with status, live preview through FrameHost in preview context, size presets, console panel (logs, errors, proxy summaries), preview bindings and props, save version with inline validation errors, templates (UI-BASIC §4).
**Tests:** autosave debounce and status logic; validation-error mapping to files.

## [x] T-16 Secrets, panes list, usage, account
Screens UI-BASIC §3.3, §3.5, §3.6, §3.7, and the sidebar usage meter.
**Tests:** component tests; value field never pre-filled; hint display.

## [x] T-17 Jobs
`apps/jobs` with `start:cleanup` and `start:rollup` (TDD §18): run once, exit, 10-minute timeout, batched deletes.
**Tests:** integration with Testcontainers (old rows deleted, recent kept; rollup upserts correctly and is idempotent).

## [x] T-18 E2E, accessibility and load suites
- Playwright projects for Chromium, Firefox, WebKit against the full compose stack with seeded data and Mailpit.
- All journeys in TESTING §4.8, the hostile-pane suite (§4.7), and axe checks on every screen.
- k6 scenarios in TESTING §4.9 wired into the nightly workflow.
**Done when:** the E2E gate (G6) passes three consecutive times in CI with no retries.

## [x] T-19 Containers, Railway and deploy pipeline ⏸ CHECKPOINT
- Dockerfiles per app (turbo prune, Node 24 slim, non-root).
- `docs/RAILWAY-SETUP.md`: step-by-step creation of both projects and environments, services, cron schedules, domains (api has none), sealed variables, Infisical deployment from template with its own Postgres/Redis, volume backups, pre-deploy migration command.
- `.github/workflows/deploy.yml`: G5–G9 per TESTING §6, Railway CLI deploys, GitHub environment approval for production, smoke suites, automatic rollback on failed production smoke.
- Smoke suite (TESTING §4.11) and the smoke account setup.
**Checkpoint summary:** what the human must do manually in Railway, GitHub, DNS and Infisical, as a checklist.
- Status 2026-11-14: Actions are off (owner's decision), so the pipeline is `pnpm deploy:prod` from the owner's machine (OQ-80). First production deploy done: G1–G7 green, all six services up, G9 smoke 6/6 after `PORT` was set on web, usercontent and egress (RAILWAY-SETUP §2). Left before inviting anyone else: the OQ-08 client-IP check (§8).

## [x] T-20 Launch readiness
- Restore drill script + run it against staging (Postgres and Infisical).
- Security review pass: re-read TDD §11 and confirm each `SEC-*` has a passing test; record results in `docs/SECURITY-REVIEW.md`.
- `pnpm audit --prod` clean; gitleaks clean; dependency list reviewed.
- Final `docs/OPEN-QUESTIONS.md` triage.
**Done when:** all gates green on the release commit and the human has signed off.
- Status 2026-11-20: extended by the launch review plan, `docs/LAUNCH-REVIEW.md` (owner's request, OQ-109): security, code, database, caching, search and launch operations, with a go or no-go list. Planned, not started.
- Status 2026-11-27: the owner signed off ("I am giving you the sign-off now, deploy everything 100% live") and sign-up opened that day on release `5a9cf25` (OQ-139). What was open at the sign-off is listed there and in `docs/LAUNCH-REVIEW.md` §8.

## [x] T-21 Public site, coming-soon release
Spec: `docs/SITE.md`. Design: `docs/design/site/` (read its `README.md` first). The app is not touched.
- `apps/site`: Astro, static output, `SITE_MODE=coming-soon|live` (SITE.md §1). Add Astro's line to `docs/DEPENDENCIES.md`.
- Shared layout, header and footer; the pages marked "Coming soon: yes" in SITE.md §2; the four policies from the text in `SiteLegal.dc.html`.
- The three interactive home-page sections and the eight example panes as small client scripts; everything else ships no JavaScript.
- Sitemap, robots, RSS, JSON-LD, canonical, `og:image` (SITE-02 to SITE-05).
- `check:metadata`, the no-third-party-request test and axe at 390 and 1440 px, wired into `pnpm verify` (SITE.md §7).
**Tests:** SITE-01 to SITE-14 each have a check; the unpublished pages answer 404 in `coming-soon` mode.
**Done when:** `pnpm verify` is green and the built site matches the design at 390, 820 and 1440 px.

## [x] T-22 Public site, first content
- Docs pages written from `packages/sdk/src/dash.d.ts` and `packages/shared`: quickstart, secrets, each `dash` function, manifest, limits, error codes.
- Three blog posts, each checked against who ranks for its query before it is written (SITE.md §8). The sample post in `SitePost.dc.html` is the first.
**Done when:** every published page passes `check:metadata` and nothing on the site is a placeholder (SITE-13).

## [x] T-23 Public site, deploy (live since 2026-11-12)
- Railway service `site` with no database, Redis or API variables; `dotpane.com` with `www` redirecting in one hop; the default Railway hostname not serving the site (SITE-06).
- Post-deploy: run `check:metadata` against the live address; submit the sitemap in Search Console; record the baseline in `apps/site/SEO.md`.
**Done when:** the owner has approved the live site.
- Status 2026-11-12: deployed and `check:live` green; waiting for the owner's approval and Search Console (OQ-79).
- Status 2026-11-14: Search Console set up and the sitemap read (27 pages); only the owner's approval is left.
- Status 2026-11-27: approved with the owner's sign-off for the whole launch (OQ-139).
