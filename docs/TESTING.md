# Dotpane — Testing Strategy and Release Gates (Phase 1)

This document sets **what** must be tested and **when**. In task T-01, Claude Code turns it into `docs/TEST-PLAN.md`: concrete, numbered test cases with traceability to every `FR-*` (PRD) and `SEC-*` (TDD §11), and the CI workflow that runs them. **No application code is written before the human approves `docs/TEST-PLAN.md`.**

## 1. Principles

1. **Nothing ships untested.** Every deploy, to staging or production, runs the full gate set in §6. A red gate blocks the deploy. There is no manual override.
2. **Security has its own suite.** `pnpm test:security` holds every `SEC-*` test. It must be 100% passing, never skipped, and never marked flaky.
3. **Test the boundary, not the mock.** The proxy, egress, crypto, auth and sandbox are tested against real Postgres and Redis (Testcontainers), a real HTTP upstream (`mock-upstream`), real browsers (Playwright) and real KMS (an Infisical container in the KMS contract job).
4. **Write the test with the code.** Each task in `TASKS.md` ships its tests in the same PR. Security-critical modules are written test-first.
5. **Deterministic.** No real network to the public internet in CI except in post-deploy smoke tests. Time is faked where it matters (magic-link expiry, rate windows, signature freshness).

## 2. Test layers

| Layer | Tool | Scope | Runs |
| --- | --- | --- | --- |
| Static | tsc, eslint, prettier, gitleaks, `pnpm audit --prod` | Types, lint, format, committed secrets, vulnerable dependencies | Every push |
| Unit | Vitest | Pure logic in every package and app | Every push |
| Integration | Vitest + Testcontainers (Postgres, Redis) + mock-upstream | api endpoints against a real DB, egress against real sockets, jobs | Every push |
| Contract | Vitest | Shared schemas both sides: SDK ↔ frame-host, api ↔ egress, web ↔ api DTOs | Every push |
| Security | Vitest + Playwright | Every `SEC-*` invariant, including adversarial cases | Every push |
| KMS contract | Vitest + Infisical container | `InfisicalKeyProvider` wrap/unwrap, token refresh, failure handling | Every push to main, nightly |
| E2E | Playwright (Chromium, Firefox, WebKit) against the docker compose stack | User journeys across all services | Every push to main, every PR touching `apps/web`, `packages/sdk` or `packages/frame-host` |
| Accessibility | axe-core in Playwright | Every screen | With E2E |
| Load | k6 | Proxy overhead and limits; canvas with many panes | Nightly and before each production release |
| Migration | Vitest + Testcontainers | Migrations apply cleanly on empty and on previous-release schema with seed data | Every PR touching `packages/db` |
| Smoke | Playwright (small suite) | Deployed staging/production | After each deploy |
| Restore drill | Script + smoke | Restore Postgres + Infisical backups into staging | Before launch, then monthly |

## 3. Required coverage

- Overall line coverage ≥ 80% per package (Vitest v8 coverage); CI fails below this.
- **≥ 95% line and branch coverage** for: `packages/net-guard`, `packages/crypto`, the api proxy module (placeholder parsing, checks, scrubbing, cache key), egress request verification and fetching, auth session/magic-link logic, manifest and layout validation, the frame-host message validator; and (LR-23) sharing (`apps/api/src/shares`), payments and the Paddle webhook (`billing`), AI agents and their OAuth (`mcp`), the Marketplace (`market`), the secrets vault (`secrets`) and usercontent's headers.
- Every `FR-*` has at least one E2E or integration test. Every `SEC-*` has at least one security test. `docs/TEST-PLAN.md` holds the traceability table, and a CI script checks that every ID in PRD/TDD appears in it.

## 4. What the test plan must contain (minimum cases)

Claude Code expands each bullet into numbered cases `TC-<AREA>-<NNN>` with: purpose, preconditions, steps, expected result, layer, and the linked `FR`/`SEC` IDs.

### 4.1 net-guard (unit, SEC-01)
- Every blocked IPv4 and IPv6 range in TDD SEC-01: first, last and one middle address each.
- Embedded IPv4 in `::ffff:a.b.c.d`, `::a.b.c.d`, `64:ff9b::/96`, `2002::/16` with private and with public IPv4.
- Hostname tricks: `localhost`, `LOCALHOST.`, trailing dot, `*.railway.internal`, `.local`, `.internal`, punycode/IDN homographs normalised, URLs with userinfo (`https://a@b`), non-https schemes (`http`, `ftp`, `file`, `data`, `javascript`, `gopher`), explicit ports (`:443` allowed, `:8443` rejected), IP literals in every notation (dotted, decimal `2130706433`, hex `0x7f000001`, octal `0177.0.0.1`, short `127.1`, bracketed IPv6), over-long URLs.
- Host pattern matching: exact, single wildcard, wildcard does not match apex or two levels, case-insensitivity.

### 4.2 Egress (integration + security, SEC-01, 02, 05, 10, 14)
- Signature: valid accepted; wrong secret, altered body, altered ts, altered nonce → 401; ts ±31 s → 401; replayed nonce → 401; previous-secret rotation accepted; missing headers → 401; oversized body → 413.
- DNS rebinding: a custom resolver returns a public IP for the vetting lookup; assert the socket connects to exactly that IP (inspect the connected remote address), never re-resolving.
- A hostname resolving to multiple addresses where one is private → blocked.
- Redirect from mock-upstream to a private/other host is returned as 3xx, not followed.
- Timeout (`/slow`), response too large (`/big`), gzip bomb (`/gzip-bomb`) aborted after decompression limit.
- Log capture: request headers, query and body never appear in egress logs.
- Boot guard: `EGRESS_TEST_ALLOW_HOSTS` with `NODE_ENV=production` → process exits non-zero.

### 4.3 Proxy in api (integration + security, FR-07, SEC-03, 04, 11, 15, 19)
- Host not in `network` → `PROXY_HOST_NOT_ALLOWED`. Wildcard host rules honoured.
- Placeholder cases: unknown slot; unbound slot; slot host mismatch; secret `allowedHosts` mismatch; placeholder in path, query, header, text body; placeholder in the host, port or userinfo rejected; placeholder in a header name rejected; placeholder in a binary body not substituted; multiple secrets in one request; whitespace inside braces; lowercase name rejected.
- Exfiltration attempts: secret placeholder sent to an allowed host that is not in the slot's hosts; secret in a URL to an allowed host owned by an attacker (must still require slot + secret host match).
- Scrubbing via `/leak`: raw, percent-encoded and base64-encoded secret replaced with `[redacted]` in body and headers; short secrets (< 8 chars) behaviour as specified.
- Cache: key contains no secret values (inspect Redis keys); per-user isolation (user B never gets user A's cached response for the same URL); only GET; TTL respected.
- Rate limit, concurrency and monthly quota, including fail-closed when Redis is down.
- Preview context uses draft manifest + preview bindings; invalid draft manifest → error.
- IDOR: user B calling the proxy with user A's `instanceId` or `paneId` → 404.
- Logs and `proxy_logs` rows contain templated URLs only; a known test secret value never appears in any log line, DB column (except ciphertext), Redis value or HTTP response (SEC-03 sweep test).

### 4.4 Crypto and KMS (unit + KMS contract, SEC-16)
- Encrypt/decrypt round trip; wrong AAD (different user id or secret id) fails; flipped ciphertext/tag/IV byte fails.
- DEK cache: hit, TTL expiry, invalidation on secret update and account deletion.
- `InfisicalKeyProvider` against a real Infisical container: wrap/unwrap, token refresh on expiry, 5xx retry, circuit breaker opens and closes, `KMS_UNAVAILABLE` surfaced.
- `LocalDevKeyProvider` with `NODE_ENV=production` → api exits non-zero (SEC-10).
- Rewrap script: idempotent, all secrets decrypt afterwards.

### 4.5 Auth and sessions (integration + security, FR-01, SEC-12, 13, 19)
- Magic link: success; reuse rejected; expired rejected; token for a non-invited email → no account created and the same 202 response (no enumeration); rate limits per email and per IP.
- GitHub OAuth with a mocked GitHub (state mismatch, missing PKCE verifier, unverified email, invite required, account linking).
- Session: cookie flags exact; token rotation on login; logout invalidates the server side; sliding expiry; expired session → 401.
- CSRF: missing `X-Dotpane-Client`, wrong `Origin`, `text/plain` content type → 403 on every non-GET route (generated test over the route table).
- Account deletion removes all rows; secrets cannot be decrypted afterwards.
- Invite CLI add/list/remove.

### 4.6 Resources and IDOR (integration, FR-02…FR-05, FR-08, FR-09, SEC-11)
- A generated test enumerates every route in the api route table and, for each one taking an id, checks that user B gets 404 for user A's resource.
- Canvases CRUD and limits; columns change rejected when the layout would not fit.
- Layout: overlap rejected, out-of-bounds rejected, manifest min/max enforced, stale `layoutVersion` → 409, atomicity (a failed item leaves no partial update).
- Panes: draft autosave with an invalid manifest stored; save version validates; content-hash dedupe; size limits; delete in use → 409 with canvas list.
- Instances: first-free-spot placement; props validated against the manifest; bindings validated (slot exists, secret owned).
- Secrets: name pattern, limits, hint format, value never in any response; delete bound requires confirm.
- Storage: limits on value, total and keys; write rate limit.

### 4.7 Frame runtime, SDK and frame-host (unit + contract + E2E, FR-06, SEC-06, 07, 09)
- Contract: every `FrameMessage` variant round-trips the shared schema in both packages.
- frame-host rejects: unknown method, oversized message, malformed params, messages before `ready`, messages from a port of another frame; enforces 10 in flight / 60 per minute per frame.
- SDK: `refresh` clamping, no overlapping runs, pause/resume on visibility, catch-up run; `DashResponse` helpers; `DashError` codes.
- usercontent headers: exact CSP and headers on `frame.html` and `sdk.js` (SEC-07); same-site boot guard (SEC-08).
- E2E hostile pane (the "red team pane", a fixture pane that tries everything) asserts each attempt fails and the app session stays intact:
  - read `document.cookie`, `localStorage`, `sessionStorage`, `indexedDB`;
  - access `window.parent.document`, `window.top.location`, other frames;
  - `fetch`/`XMLHttpRequest`/`WebSocket`/`EventSource`/`navigator.sendBeacon` to any URL (CSP blocks; a Playwright route asserts no request leaves the frame except images/fonts/scripts allowed by CSP);
  - `window.open`, top navigation, form submission, `alert`;
  - posting forged `dp:init` messages, or flooding the port.

### 4.8 Web UI (E2E + accessibility, FR-02…FR-10, NFR-03, NFR-04)
- Sign in via magic link (read from Mailpit API), sign out.
- Create canvas, rename, reorder, delete.
- Create pane from each template; edit all four files; autosave status; live preview at three sizes; console shows log, error and proxy summary; save version; validation errors shown inline.
- Add pane to canvas; move and resize in Edit mode; overlap prevented; reload keeps the layout; second tab conflict message.
- Create secret; bind it; pane fetches mock-upstream with the secret; data renders; frame and host network logs never contain the secret value.
- Storage persists across reload; `dash.on/emit` between two panes.
- Refresh pauses when the tab is hidden (Page Visibility emulation) and when scrolled out of view.
- Usage page shows calls; sidebar meter updates.
- Mobile width: panes stacked, edit disabled.
- axe: no serious or critical violations on every screen.

### 4.9 Load (k6, NFR-02)
- 50 req/s for 5 minutes through `/api/v1/proxy` to a mock upstream with fixed 100 ms latency: added p95 ≤ 150 ms, error rate < 0.1%, api memory stable.
- Rate-limit correctness under concurrency (no user exceeds 60/min or 10 in flight).
- Canvas with 20 panes, each with `dash.refresh(15)`: interactive ≤ 3 s (Playwright performance timing in the load job).

### 4.10 Migrations and data
- All migrations apply on an empty DB; on the previous release's schema with seed data; idempotent re-run is a no-op.
- Seed script creates a realistic demo user (3 canvases, 10 panes, secrets bound to mock-upstream) used by E2E and staging smoke.

### 4.11 Post-deploy smoke (staging and production)
- `/healthz` and `/readyz` of web, api (through web), usercontent, egress.
- Sign in with the dedicated smoke account (magic link through a test inbox on staging; a long-lived smoke session token stored as a sealed variable for production).
- Open the smoke canvas; a pane calls a harmless public endpoint (`https://api.github.com/zen`) through the proxy and renders.
- usercontent CSP header present; app CSP header present.
- Egress rejects an unsigned request (expects 401).

## 5. Test data and environments

- **Testcontainers:** Postgres 16 and Redis 7, fresh per test file; transactions rolled back per test where possible.
- **mock-upstream:** see TDD §15. Runs as a container in compose and as an in-process server in integration tests.
- **Mailpit:** captures magic-link emails; tests read them via its HTTP API.
- **Fixtures:** `tests/fixtures/panes/*` (templates, the red-team pane, a slow pane, a pane that throws).
- **Secrets in tests:** use the constant `TEST_SECRET = "dp_test_secret_value_7f3a9c2e"` so the SEC-03 sweep can grep for it everywhere.

## 6. Release gates (enforced by CI before any deploy)

```mermaid
flowchart LR
  A[Push / PR] --> B[Static]
  B --> C[Unit + coverage]
  C --> D[Integration + Contract + Migration]
  D --> E[Security suite]
  E --> F[KMS contract]
  F --> G[E2E + a11y, 3 browsers]
  G --> H[Build images]
  H --> I[Deploy staging]
  I --> J[Staging smoke]
  J --> K{Manual approval}
  K --> L[Deploy production]
  L --> M[Production smoke]
  M -- fail --> N[Auto rollback to previous deployment]
```

| Gate | Blocks | Pass condition |
| --- | --- | --- |
| G1 Static | merge | tsc, eslint, prettier, gitleaks clean; `pnpm audit --prod` has no high/critical |
| G2 Unit | merge | all pass; coverage thresholds in §3 |
| G3 Integration, contract, migration | merge | all pass |
| G4 Security | merge | 100% pass, zero skipped |
| G5 KMS contract | deploy | pass |
| G6 E2E + a11y | deploy | all pass on Chromium, Firefox, WebKit; no serious/critical axe issues |
| G7 Load (release only) | production deploy | thresholds in §4.9 |
| G8 Staging smoke | production deploy | all pass |
| G9 Production smoke | release complete | all pass, else automatic rollback |

**Two lanes (OQ-164).** A full release runs G1–G7 and G9. A quick release (`pnpm deploy:prod -- --yes --quick`) runs G1–G4, G6 in Chromium alone and G9 with the automatic rollback. It is refused for a release that changes anything only a full release may ship (the proxy, egress, crypto, auth, sandbox, CSP, the database, billing, the public wall, dependencies, images and the release tooling: `FULL_ONLY` in `scripts/lib/release-lane.ts`) and when the last full release is more than 7 days old. The security suite (G4) runs in both lanes.

Branch protection on `main`: G1–G4 required. The deploy workflow runs G5–G9 and is the only path to Railway (auto-deploy disabled).

## 7. Flaky tests

A flaky test is a bug. Quarantine is allowed only for E2E tests outside the security suite, for at most 7 days, with an entry in `docs/OPEN-QUESTIONS.md`. Security tests can never be quarantined.
