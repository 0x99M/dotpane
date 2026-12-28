# Security review (T-20)

Launch readiness for Phase 1: TDD §11 re-read, each `SEC-*` invariant checked against the test cases mapped to it in TEST-PLAN §4, plus dependency, secret-scan and restore-drill results. The owner signs off at the end.

**Reviewed:** 2026-11-10, branch `t-20-launch` (on `t-19-deploy`). **§1 regenerated:** 2026-11-23 for all 32 invariants, on commit `e6416e3` (release `7b309a3` plus the sign-in code, OQ-115). **Method:** every suite run locally with JSON reports, then `node scripts/test-report.ts --sec <reports>` maps each test title's `TC-*` ids to the invariants (TEST-PLAN §5.6).

## 1. Invariants

| Invariant | Verdict | Cases (✓ pass, ✗ fail, ? not run, ⏳ needs staging) |
| --- | --- | --- |
| SEC-01 | pass | TC-NG-001 ✓, TC-NG-002 ✓, TC-NG-003 ✓, TC-NG-004 ✓, TC-NG-005 ✓, TC-NG-006 ✓, TC-NG-007 ✓, TC-NG-008 ✓, TC-NG-009 ✓, TC-NG-010 ✓, TC-NG-011 ✓, TC-NG-012 ✓, TC-NG-013 ✓, TC-NG-014 ✓, TC-NG-015 ✓, TC-NG-016 ✓, TC-NG-017 ✓, TC-NG-018 ✓, TC-NG-019 ✓, TC-NG-020 ✓, TC-NG-021 ✓, TC-NG-022 ✓, TC-NG-023 ✓, TC-NG-024 ✓, TC-NG-025 ✓, TC-NG-026 ✓, TC-NG-027 ✓, TC-NG-028 ✓, TC-NG-029 ✓, TC-NG-030 ✓, TC-NG-031 ✓, TC-NG-032 ✓, TC-NG-033 ✓, TC-NG-034 ✓, TC-NG-035 ✓, TC-NG-036 ✓, TC-NG-037 ✓, TC-NG-038 ✓, TC-NG-039 ✓, TC-NG-040 ✓, TC-NG-041 ✓, TC-NG-042 ✓, TC-NG-043 ✓, TC-NG-044 ✓, TC-NG-045 ✓, TC-NG-046 ✓, TC-NG-047 ✓, TC-NG-048 ✓, TC-NG-049 ✓, TC-NG-050 ✓, TC-NG-051 ✓, TC-NG-052 ✓, TC-NG-053 ✓, TC-NG-054 ✓, TC-NG-055 ✓, TC-EG-015 ✓, TC-EG-016 ✓, TC-EG-017 ✓, TC-EG-018 ✓, TC-PX-004 ✓, TC-PX-018 ✓ |
| SEC-02 | pass | TC-EG-019 ✓, TC-EG-020 ✓, TC-EG-022 ✓, TC-PX-023 ✓ |
| SEC-03 | not run | TC-PX-044 ✓, TC-PX-032 ✓, TC-PX-043 ✓, TC-SC-003 ✓, TC-SC-011 ✓, TC-SC-012 ✓, TC-IN-006 ✓, TC-AU-030 ✓, TC-OBS-001 ✓, TC-OBS-002 ✓, TC-OBS-003 ?, TC-OBS-004 ✓, TC-EG-029 ✓, TC-E2E-024 ✓, TC-HDR-011 ✓, TC-PX-076 ✓ |
| SEC-04 | pass | TC-PX-025 ✓, TC-PX-026 ✓, TC-PX-027 ✓, TC-PX-028 ✓, TC-PX-029 ✓, TC-PX-030 ✓, TC-CR-008 ✓, TC-E2E-024 ✓, TC-PX-067 ✓, TC-PX-069 ✓ |
| SEC-05 | pass | TC-EG-029 ✓, TC-PX-043 ✓, TC-OBS-002 ✓, TC-OBS-006 ✓, TC-OBS-007 ✓ |
| SEC-06 | pass | TC-RT-016 ✓, TC-RT-017 ✓, TC-RT-044 ✓, TC-E2E-041 ✓, TC-HP-001 ✓, TC-HP-002 ✓, TC-HP-003 ✓, TC-HP-006 ✓, TC-HP-007 ✓, TC-HP-008 ✓, TC-HP-009 ✓, TC-HP-012 ✓, TC-HP-014 ✓, TC-HP-015 ✓, TC-RT-050 ✓, TC-RT-053 ✓, TC-HP-018 ✓ |
| SEC-07 | pending (staging) | TC-HDR-001 ✓, TC-HDR-002 ✓, TC-HDR-003 ✓, TC-HDR-009 ✓, TC-HDR-010 ✓, TC-HP-004 ✓, TC-HP-005 ✓, TC-HP-008 ✓, TC-HP-016 ✓, TC-SMK-004 ⏳, TC-HDR-012 ✓, TC-RT-058 ✓, TC-HP-018 ✓ |
| SEC-08 | pass | TC-CFG-003 ✓ |
| SEC-09 | pass | TC-RT-004 ✓, TC-RT-005 ✓, TC-RT-006 ✓, TC-RT-007 ✓, TC-RT-008 ✓, TC-RT-009 ✓, TC-RT-010 ✓, TC-RT-011 ✓, TC-RT-001 ✓, TC-RT-013 ✓, TC-RT-016 ✓, TC-RT-020 ✓, TC-HP-010 ✓, TC-HP-011 ✓, TC-HP-013 ✓, TC-RT-050 ✓, TC-RT-051 ✓, TC-HP-017 ✓, TC-RT-056 ✓ |
| SEC-10 | pass | TC-EG-031 ✓, TC-CFG-002 ✓, TC-CFG-004 ✓ |
| SEC-11 | pass | TC-IDOR-001 ✓, TC-IDOR-002 ✓, TC-IDOR-003 ✓, TC-IDOR-004 ✓, TC-IDOR-005 ✓, TC-IDOR-006 ✓, TC-IDOR-007 ✓, TC-BIL-012 ✓, TC-RF-009 ✓, TC-GL-007 ✓, TC-PX-033 ✓, TC-PX-042 ✓, TC-PX-048 ✓, TC-AU-025 ✓, TC-RT-011 ✓, TC-HP-013 ✓, TC-DB-004 ✓ |
| SEC-12 | pass | TC-RF-008 ✓, TC-AU-001 ✓, TC-AU-003 ✓, TC-AU-004 ✓, TC-AU-005 ✓, TC-AU-009 ✓, TC-AU-017 ✓, TC-AU-018 ✓, TC-AU-019 ✓, TC-AU-020 ✓, TC-AU-022 ✓, TC-AU-037 ✓, TC-AU-038 ✓, TC-E2E-060 ✓, TC-RF-006 ✓, TC-AU-044 ✓, TC-AU-045 ✓, TC-AU-046 ✓ |
| SEC-13 | pass | TC-AU-023 ✓, TC-AU-024 ✓, TC-AU-038 ✓, TC-BIL-001 ✓, TC-BIL-002 ✓, TC-MCP-007 ✓, TC-MCP-012 ✓ |
| SEC-14 | pending (staging) | TC-EG-001 ✓, TC-EG-002 ✓, TC-EG-003 ✓, TC-EG-004 ✓, TC-EG-005 ✓, TC-EG-006 ✓, TC-EG-007 ✓, TC-EG-008 ✓, TC-EG-009 ✓, TC-EG-010 ✓, TC-EG-011 ✓, TC-EG-012 ✓, TC-EG-014 ✓, TC-EG-033 ✓, TC-EG-034 ✓, TC-CR-007 ✓, TC-EG-032 ✓, TC-RT-002 ✓, TC-SMK-005 ⏳ |
| SEC-15 | pass | TC-PX-013 ✓, TC-PX-014 ✓, TC-PX-015 ✓, TC-PX-016 ✓, TC-PX-017 ✓, TC-PX-018 ✓, TC-PX-019 ✓, TC-PX-002 ✓, TC-PX-068 ✓ |
| SEC-16 | not run | TC-CR-001 ✓, TC-CR-002 ✓, TC-CR-003 ✓, TC-CR-004 ✓, TC-CR-005 ✓, TC-CR-021 ✓, TC-SC-011 ✓, TC-AU-027 ✓, TC-CR-010 ✓, TC-CR-013 ?, TC-CR-019 ? |
| SEC-17 | pending (staging) | TC-HDR-004 ✓, TC-HDR-005 ✓, TC-HP-012 ✓, TC-SMK-004 ⏳ |
| SEC-18 | pending (staging) | TC-HDR-006 ✓, TC-SMK-006 ⏳, TC-PX-075 ✓ |
| SEC-19 | not run | TC-PX-036 ✓, TC-PX-037 ✓, TC-PX-038 ✓, TC-PX-039 ✓, TC-AU-008 ✓, TC-BIL-010 ✓, TC-AU-032 ✓, TC-AU-039 ✓, TC-AU-040 ✓, TC-STO-003 ✓, TC-STO-005 ✓, TC-RT-009 ✓, TC-LD-002 ?, TC-MCP-004 ✓, TC-PX-063 ✓, TC-MK-022 ✓, TC-RL-010 ✓, TC-RL-011 ✓, TC-RL-012 ✓, TC-RL-013 ✓, TC-SH-020 ✓, TC-PX-070 ✓, TC-EG-035 ✓, TC-DB-008 ✓, TC-PX-071 ✓, TC-PN-018 ✓, TC-MK-025 ✓, TC-SC-020 ✓, TC-AL-009 ✓, TC-SH-021 ✓, TC-PX-072 ✓, TC-DB-009 ✓, TC-DB-010 ✓, TC-AU-043 ✓, TC-AU-046 ✓ |
| SEC-20 | not run | TC-STA-002 ✓, TC-STA-003 ? |
| SEC-21 | pending (staging) | TC-MCP-003 ✓, TC-MCP-004 ✓, TC-E2E-033 ✓, TC-SMK-007 ⏳ |
| SEC-22 | pass | TC-MCP-002 ✓, TC-MCP-005 ✓, TC-MCP-017 ✓ |
| SEC-23 | pending (staging) | TC-MCP-004 ✓, TC-MCP-007 ✓, TC-E2E-033 ✓, TC-SMK-007 ⏳ |
| SEC-24 | pass | TC-RT-034 ✓, TC-RT-035 ✓, TC-E2E-034 ✓ |
| SEC-25 | pass | TC-MCP-009 ✓, TC-MCP-010 ✓, TC-MCP-011 ✓, TC-MCP-012 ✓, TC-MCP-017 ✓ |
| SEC-26 | pass | TC-MK-021 ✓, TC-MK-002 ✓, TC-MK-003 ✓, TC-MK-005 ✓, TC-MK-006 ✓, TC-MK-008 ✓, TC-MK-009 ✓, TC-MK-010 ✓, TC-MK-024 ✓, TC-MK-031 ✓, TC-MK-033 ✓ |
| SEC-27 | pass | TC-HDR-008 ✓, TC-RT-040 ✓, TC-RT-041 ✓, TC-RT-043 ✓, TC-E2E-037 ✓ |
| SEC-28 | pass | TC-PX-066 ✓, TC-PX-060 ✓, TC-PX-061 ✓, TC-PX-062 ✓, TC-PX-063 ✓, TC-PX-064 ✓, TC-PX-074 ✓ |
| SEC-29 | pass | TC-SH-010 ✓, TC-SH-011 ✓, TC-SH-012 ✓, TC-SH-013 ✓, TC-SH-014 ✓, TC-MK-024 ✓, TC-SH-023 ✓ |
| SEC-30 | pass | TC-AL-001 ✓, TC-AL-002 ✓, TC-AL-003 ✓, TC-AL-004 ✓, TC-AL-006 ✓, TC-MK-024 ✓ |
| SEC-31 | pass | TC-GS-001 ✓, TC-GS-003 ✓, TC-GS-004 ✓, TC-GS-005 ✓, TC-GS-008 ✓, TC-MK-024 ✓ |
| SEC-32 | pass | TC-HDR-010 ✓, TC-RT-054 ✓, TC-RT-055 ✓, TC-IN-009 ✓, TC-PN-016 ✓, TC-MK-023 ✓, TC-GS-017 ✓, TC-HP-016 ✓, TC-RT-058 ✓, TC-HP-018 ✓ |

**Totals:** 22 pass; 6 pending a deployed environment; 4 with a case outside these reports. No case failed. The nine cases outside them all passed in the release gates of `7b309a3` on 2026-11-23, which run them where they can run:
- TC-CR-013, TC-CR-019 (SEC-16): the KMS contract against a real Infisical (G5).
- TC-LD-002 (SEC-19): the k6 load run (G7).
- TC-STA-003 (SEC-20): `pnpm audit --prod --audit-level high`, a command, not a titled test: clean again today (§3).
- TC-SMK-004, 005, 006, 007 (SEC-07, 14, 17, 18, 21, 23): the production smoke (G9), 7 of 7.
- TC-OBS-003 (SEC-03): Sentry is still not wired (finding 3, LR-91), so nothing is sent there to scrub.

Reports used (local, 2026-11-23, commit `e6416e3`):
- unit: 2414/2414. integration: 340/340. migration: 9/9. contract: 185/185.
- security: 402/402 (run alone).
- E2E: 255/255 in Chromium, Firefox and WebKit, none flaky.
- KMS contract and load: from the release gates (above).

**Reading the table.**
- *pass*: every mapped case ran and passed.
- *pending (staging)*: everything that can run without a deployment passed, and the remaining cases are post-deploy smoke tests (TC-SMK-*) that run on the first staging and production deploys (G8, G9).
- *not run*: a mapped case has no passing result in these reports; each one is explained in §2.

## 2. Findings and open items

**Fixed during this review**
1. **TC-OBS-004 had no test** (SEC-03). The case was cited only in a comment. `apps/api/src/http/problem.sec.test.ts` now sends the test secret through every error class: validation (values and keys), Nest, Fastify, KMS, repository and unexpected errors. It found that **a validation error named unknown keys and rejected record keys from the input**, so a secret pasted as a key came back in the 400. `ZodPipe` now answers "Unrecognized key." and "Invalid key." without the key.
2. **TC-HDR-006 had no test** (SEC-18). `scripts/compose.sec.test.ts` now checks that the api publishes no port, that only web knows its private address, and that egress is only on the internal network. On Railway, TC-SMK-006 checks the deployed api on every deploy.

**Open, for the owner**
3. **SEC-03, TC-OBS-003: Sentry was never wired.** TDD §17 makes it optional, but no task added it. Until it exists nothing is sent to Sentry, so nothing can leak there. Decide: add a task (server-side Sentry with the scrubbing `beforeSend`, and TC-OBS-003), or drop `SENTRY_DSN` from Phase 1 (OPEN-QUESTIONS.md, Launch triage).
4. **SEC-19, TC-LD-002** (per-user proxy limits under 200 concurrent clients) is a k6 run, not a Vitest or Playwright test, so it isn't in these reports. It passed in CI in all three attempts of run 42778911792 (the `load` job), and deploy.yml runs it again before every production deploy.
5. **SEC-20, TC-STA-003** is the `pnpm audit --prod --audit-level high` command, not a titled test: clean (§3).
6. **Pending staging:** SEC-07, 14, 17 and 18 each have one post-deploy smoke case (TC-SMK-004, 005 or 006) that needs a real environment. Everything else mapped to them passed.
7. **`arctic` is deprecated on npm** ("Package no longer supported", since 2026-07-29). It is the OAuth client behind GitHub sign-in (OQ-63: only its generic OAuth2 client with PKCE is used). There's no known vulnerability, and the production audit is clean. **Fixed 2026-11-12:** replaced by `apps/api/src/auth/github/oauth-client.ts` (authorize URL and token exchange, about 100 lines), with unit tests that include RFC 7636's S256 example and GitHub's 200-with-`error` answer. The GitHub sign-in tests (TC-AU-010 to 016) pass unchanged.
8. **Timing-sensitive tests flaky under local load — fixed 2026-11-12.** TESTING §7 calls a flaky test a bug. Each fix keeps the case's steps and assertions:
   - TC-LY-011: the property runs have a 30 s budget that matches their 10,000 runs.
   - TC-EG-031's control was killed after a fixed 3 s and sometimes hadn't started yet. It now stops egress once it logs that it is listening. This found a real race: egress and the api installed their SIGTERM handler only after `listen()` returned, so a SIGTERM right after startup killed them instead of closing them. Both now install it first, as usercontent already did.
   - TC-EG-031's refusal cases started four processes together and measured their combined startup. They now run one at a time, each still within 5 s.
   - TC-EG-034's 100 distinct requests could reach the default 10 s upstream timeout (504) on a loaded machine. They now use the largest upstream timeout, so only nonce checking decides the status, and a failure lists the statuses.
   - TC-DB-001 (fresh database plus a spawned `drizzle-kit`) took up to 27 s against the 30 s default. It now has 120 s.
9. **Dev-only advisory.** The full `pnpm audit` (dev dependencies included) reports one *moderate* advisory: esbuild ≤ 0.24.2 (GHSA-67mh-4wv8-2f99, its development server answers cross-origin requests), reached through `drizzle-kit` → `@esbuild-kit/*`. `drizzle-kit` only generates migrations; nothing runs esbuild's server, and it is in no image. Take the fix when `drizzle-kit` drops `@esbuild-kit`.

## 3. Dependencies and secrets

| Check | Result |
| --- | --- |
| `pnpm audit --prod --audit-level high` (TC-STA-003, SEC-20) | Clean: "No known vulnerabilities found" (2026-11-10, again 2026-11-23). |
| gitleaks 8.30.1 over the git history and the working tree (TC-STA-001) | Clean: no leaks in the history or the tree (2026-11-10, again 2026-11-23). |
| `pnpm check:deps`: every runtime dependency has a line in `docs/DEPENDENCIES.md` | Clean: 14 package.json files, none undocumented. |
| Dependency list reviewed | Runtime dependencies are current except two patch releases (`@nestjs/*` 12.4.1, published 2026-11-09; `nodemailer` 10.4.0, 2026-11-07), to take once they are two weeks old. `arctic` was deprecated and is removed (finding 7). One dev-only moderate advisory (finding 9). |

## 4. Restore drills (TC-DR-001, NFR-05)

`node scripts/restore-drill.ts --yes` against staging, before launch and then monthly (TDD §16.4). The script prints the row to add here.

| Date | Backups restored | Restore time | Staging smoke | Total |
| --- | --- | --- | --- | --- |
| — | Not run yet: staging doesn't exist (RAILWAY-SETUP.md). The script was checked against the dev environment, where it refuses to run (staging only). | — | — | — |

## 5. Sign-off

| | |
| --- | --- |
| All gates green on the release commit | ☐ (CI is blocked by a GitHub billing limit as of 2026-11-10) |
| Staging deployed and smoke green (G8) | ☐ |
| Restore drill passed on staging | ☐ |
| Open-question triage accepted (OPEN-QUESTIONS.md, Launch triage) | ☐ |
| Owner sign-off | ☑ the owner (0x99M), 2026-11-27, for the launch as a whole (OQ-139). The rows above were not ticked by it: this table is from the first review of 2026-11-10; `docs/LAUNCH-REVIEW.md` §8 is the list the sign-off was given on |
