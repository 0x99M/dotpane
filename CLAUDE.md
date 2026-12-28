# CLAUDE.md — Dotpane

Dotpane (dotpane.com) is a web app where a signed-in user builds **panes**: small HTML/CSS/JS components that can call external APIs and process data. Panes are placed on a **dotted grid canvas**. Each pane runs in a sandboxed iframe and reaches the outside world through the Dotpane **proxy**, which injects the user's secrets server-side; a call with no secret may go straight from the browser, to the pane's declared hosts only (SEC-27, OQ-95).

This repository is a single pnpm + Turborepo monorepo that holds every service for **Phase 1**, in production at app.dotpane.com since 2026-11-14 and open to anyone since 2026-11-27 (OQ-139), with the public site at dotpane.com.

**The app was switched off on 2026-12-28 (OQ-169).** The public site stays, built with `SITE_MODE=closed`, and `dotpane.com/pay` must keep working for the operator's other products. What follows describes the product as it was.

## Read first, in this order

1. `docs/PRD.md`: what Phase 1 does and does not include, functional requirements (`FR-*`), limits.
2. `docs/TDD.md`: the technical design. Architecture, services, data model, APIs, SDK protocol, proxy, secrets, security invariants (`SEC-*`), config, deployment.
3. `docs/TESTING.md` and `docs/TEST-PLAN.md`: the testing strategy, the release gates, every test case (`TC-*`) and the FR/SEC traceability table.
4. `docs/UI-BASIC.md`: screens and behaviour, as rebuilt in the app's redesign (OQ-116). The approved drawings, screen by screen, are in `docs/design/app/` (`REVAMP.md` is the record).
5. `docs/OPEN-QUESTIONS.md`: the owner's recorded decisions (OQ-*), many of which changed the scope after the PRD was first written.
6. `docs/LAUNCH-REVIEW.md` and `docs/LAUNCH-REVIEW-RESULTS.md`: the launch review (LR-*), its fix table and what is still open.
7. `docs/RAILWAY-SETUP.md`: production, and how a release goes out (§8).
8. `docs/SITE.md`: the public site at dotpane.com. Its design is in `docs/design/site/`.
9. `TASKS.md`: the original task list, now history; new work comes from the owner and the launch review.

If documents disagree, the order of authority is: `docs/TDD.md` §Security invariants > the owner's decisions in `docs/OPEN-QUESTIONS.md` > `docs/PRD.md` > `docs/TDD.md` (rest) > `docs/UI-BASIC.md` > `TASKS.md`. Record any conflict you find in `docs/OPEN-QUESTIONS.md` and choose the safer reading.

## Phase 1 scope in one paragraph

Sign-in by magic link (open to anyone since 2026-11-27; `SIGNUP_MODE=invite` closes it again; GitHub sign-in is built but off in production). Users create canvases and boards, write panes in a code editor with live preview, place and resize them on a grid, store secrets in a vault encrypted with Infisical KMS, and bind those secrets to panes. Every `dash.fetch` with a secret goes browser → web → api → egress → internet, with the secret injected in the api and the request made by an isolated egress service; one without a secret may go straight from the browser to the pane's declared hosts (SEC-27). Built since the first plan, each by the owner's decision (PRD FR-12 to FR-20, OQ-*): plans and payments through Paddle, the Gallery of ready-made panes, AI agents over MCP (Max), the Marketplace (sellers list panes they sell on their own stores), sharing canvases as pictures, read-only links and with people, TV mode, alerts from panes, and the public canvas (one promotion pane for each account, a wall drawn each day). **Not in Phase 1:** editable shared canvases, payments between users, AI generation by Dotpane itself, server-side handlers, schedules for users, WebSockets/push, teams, final visual design (PRD §7). The public site is specified separately in `docs/SITE.md`.

## Non-negotiable rules

1. **Tests before deploys.** Nothing is deployed unless every gate of its lane in `docs/TESTING.md` §Release gates passes: all of them for a full release, G1–G4, G6 in Chromium and G9 for a quick one, which the release script allows only for changes that touch nothing sensitive (OQ-164). Never weaken, skip or delete a test to make a build pass. If a test is wrong, fix the test in its own commit and explain why in that commit message.
2. **Security invariants are law.** `docs/TDD.md` §11 lists `SEC-01…SEC-36`. Every invariant has at least one automated test. Any change touching the proxy, egress, crypto, auth, sandbox or CSP must cite the invariants it affects in the commit message.
3. **Secrets never leave the server in plaintext.** No secret value in API responses, logs, error messages, analytics, test snapshots or the browser. Use the redaction helpers.
4. **Pane code is hostile.** Treat everything inside a pane iframe, and every message from it, as attacker-controlled input. Validate with the shared zod schemas.
5. **No new runtime dependencies without a reason.** Add a one-line justification to `docs/DEPENDENCIES.md` for every runtime dependency you add.
6. **Small, reviewable steps.** One task = one reviewable change, committed and pushed straight to `main` (no pull requests). Fast-forward only; never force push. Commit messages follow Conventional Commits (`feat(api): …`, `test(egress): …`).
7. **Deploy only when the owner asks.** A release goes out with `pnpm deploy:prod` from the owner's machine (`docs/RAILWAY-SETUP.md` §8), which runs every gate first. GitHub Actions are off (OQ-80): the workflows in `.github/workflows/` are kept for reference and do not run.
8. **Do not invent product scope.** If something is not in the PRD or an owner's decision in `docs/OPEN-QUESTIONS.md`, do not build it. Add it to `docs/OPEN-QUESTIONS.md` instead.

## Repository layout

```
dotpane/
  apps/
    web/            Next.js (App Router). UI + same-origin rewrite of /api/* to the api service
    api/            NestJS (Fastify adapter). Auth, canvases, panes, secrets, proxy entry point
    egress/         Fastify + undici. Makes outbound requests. Deployed in a SEPARATE Railway project
    usercontent/    Fastify. Serves the pane runtime (frame.html + sdk.js) from a separate domain
    jobs/           Cron entry points (cleanup, usage rollup)
    site/           Public site, dotpane.com. Astro, static. Spec in docs/SITE.md (T-21)
  packages/
    shared/         zod schemas, DTO types, error codes, limits, SDK protocol
    sdk/            In-frame runtime + `dash` SDK (built to an IIFE) + .d.ts for the editor
    frame-host/     Host-side frame manager and RPC (used by web)
    net-guard/      SSRF protection: URL, hostname and IP validation
    crypto/         AES-256-GCM envelope encryption + KeyProvider (Infisical, LocalDev)
    db/             Drizzle schema, migrations, repositories
    config/         Shared tsconfig, eslint, prettier
  tooling/
    mock-upstream/  Test HTTPS server used by integration, security and E2E tests
    vitest/         Zero-skip reporter and shared test constants
  scripts/          verify, gitleaks, traceability/dependency/workflow checks
  tests/
    e2e/            Playwright
    fixtures/       Pane and manifest fixtures (TEST-PLAN §6.2)
    load/           k6
  docker-compose.yml
  .github/workflows/
  docs/
```

## Commands

```
pnpm install
pnpm dev                 # docker compose up deps + all apps in watch mode
pnpm lint                # eslint, one package at a time, + prettier --check
pnpm typecheck
pnpm test                # unit tests (all packages)
pnpm test:integration    # testcontainers: postgres, redis
pnpm test:security       # gitleaks + pnpm audit + security suite (must be 100% passing, zero skipped)
pnpm coverage            # merge all suites' coverage and enforce TESTING §3 thresholds
pnpm test:kms            # KMS contract against the Infisical container (G5)
pnpm test:contract       # sdk <-> frame-host, api <-> egress
pnpm test:e2e            # playwright against docker compose stack
pnpm test:load           # k6 (nightly / pre-release)
pnpm test:smoke          # post-deploy smoke (G8/G9)
pnpm check:trace         # FR/SEC → test-case traceability (TEST-PLAN §4.5)
pnpm db:generate         # drizzle-kit generate
pnpm db:migrate
pnpm verify              # everything that must pass before pushing to main, in order
pnpm deploy:prod         # the production release: plan only; `-- --yes` runs the gates and deploys; `-- --yes --quick` the quick lane (OQ-164)
pnpm smoke:prod          # G9 against what is live
```

## Tech choices (fixed for Phase 1)

- Node.js 24 LTS, TypeScript 6.0 strict everywhere (not 7.x yet, see `docs/DEPENDENCIES.md`), ESM. Relative imports use `.ts` extensions (`rewriteRelativeImportExtensions`), and code stays `erasableSyntaxOnly` so root scripts run directly on Node.
- pnpm workspaces + Turborepo. Exact versions pinned in the lockfile; use the latest stable releases at implementation time.
- Web: Next.js App Router, React, Tailwind CSS, Radix primitives, TanStack Query, react-grid-layout, Monaco (self-hosted, not CDN).
- API: NestJS with Fastify adapter, zod validation via a shared pipe, Drizzle ORM, PostgreSQL 18, Redis 8 (ioredis).
- Egress: Fastify + undici with custom DNS lookup; ipaddr.js for IP classification.
- Crypto: Node `crypto` (AES-256-GCM, HMAC-SHA256). KMS: self-hosted Infisical (KMS encrypt/decrypt API).
- Email: Resend (production), Mailpit (local/test).
- Logs: pino with redaction. Errors: Sentry (optional via DSN).
- Tests: Vitest, Testcontainers, Playwright, k6, axe-core.
- Payments: Paddle Billing. Public site: Astro, static.
- Hosting: Railway (production only; the app's project, egress's own project, and the site's). No AWS.

## Definition of done (every task)

- Code + tests written; `pnpm verify` green locally.
- New behaviour mapped to `FR-*` / `SEC-*` IDs in `docs/TEST-PLAN.md` traceability table.
- Docs updated if behaviour or config changed (`docs/TDD.md`, `.env.example`).
- No `TODO` without an issue reference in `docs/OPEN-QUESTIONS.md`.
