# Dotpane — Technical Design (Phase 1)

Companion to `docs/PRD.md`. Requirement IDs (`FR-*`) come from the PRD; security invariants (`SEC-*`) are defined in §11 here.

---

## 1. Principles

1. **Pane code is untrusted.** It runs in a sandboxed iframe on a separate registrable domain, with an opaque origin and no network access of its own.
2. **One door to the network.** The only way a pane reaches the internet is `dash.fetch` → host page → web (same origin) → api → egress.
3. **Secrets live on the server.** They are decrypted in the api only, per request, in memory, and injected only for allowed hosts.
4. **Outbound fetching is isolated.** The egress service runs in a separate Railway project, so it has no private-network route to Postgres, Redis or Infisical.
5. **Grid units, not pixels.** Layout is stored as `{x, y, w, h}` cells.
6. **Shared contracts.** Every cross-boundary message (HTTP DTOs, frame RPC, api↔egress) is a zod schema in `packages/shared`, used on both sides.

## 2. Architecture

```mermaid
flowchart TB
  subgraph Browser
    Host["Host page (app.dotpane.com)\nNext.js UI + frame-host"]
    Frame["Pane iframe (usercontent domain)\nsandbox=allow-scripts, CSP connect-src 'none'"]
  end
  subgraph RP1["Railway project: dotpane (private network)"]
    Web["web (Next.js)\n/api/* rewrite"]
    API["api (NestJS)"]
    UC["usercontent (Fastify)"]
    Jobs["jobs (cron)"]
    PG[(Postgres)]
    RD[(Redis)]
    INF["Infisical (+ own Postgres/Redis)"]
  end
  subgraph RP2["Railway project: dotpane-egress"]
    EG["egress (Fastify + undici)"]
  end
  Ext["External APIs"]
  Host <-- "MessageChannel RPC" --> Frame
  Frame -- "GET frame.html, sdk.js" --> UC
  Host -- "HTTPS, session cookie" --> Web
  Web -- "private network" --> API
  API --> PG
  API --> RD
  API -- "wrap/unwrap data keys" --> INF
  API -- "HTTPS, HMAC-signed" --> EG
  EG --> Ext
  Jobs --> PG
  Jobs --> RD
```

### 2.1 Services

| Service | Railway project | Public | Port (dev) | Responsibility |
| --- | --- | --- | --- | --- |
| web | dotpane | `app.dotpane.com` | 3000 | UI. Rewrites `/api/:path*` to `http://api.railway.internal:4000/:path*`, so the browser only ever talks to one origin. The rewrite happens in Next's proxy (`src/proxy.ts`) from `API_INTERNAL_URL` at run time, so one build serves every environment (OQ-69). |
| api | dotpane | **no** (private only) | 4000 | Auth, canvases, panes, instances, secrets, storage, proxy logic, usage. |
| usercontent | dotpane | separate registrable domain, e.g. `dotpane-usercontent.com` | 4100 | Serves `/runtime/v1/frame.html` and `/runtime/v1/sdk.js` with strict headers. Static only. No cookies, no database. |
| egress | dotpane-egress | Railway-generated domain | 4200 | Validates HMAC-signed fetch requests from the api and makes them with SSRF protection. No database, no Redis, no stored secrets. |
| jobs | dotpane | no | — | Railway cron services: `cleanup` (daily 03:00 UTC), `usage-rollup` (hourly). |
| postgres, redis | dotpane | no | 5432, 6379 | App data, rate limits, cache, usage counters. |
| infisical (+ its postgres, redis) | dotpane | no | 8080 | KMS: wraps per-user data keys. |

Phase 1 needs **no object storage**: pane code is small and lives in Postgres. (A bucket arrives with paid encrypted bundles in Phase 3.)

### 2.2 Request paths

- **Page load:** browser → web (Next.js SSR/static) → api via rewrite for data.
- **Pane boot:** host creates the iframe (`src` = usercontent `frame.html`), fetches `GET /api/v1/instances/:id/runtime`, and posts the code into the frame over a MessageChannel.
- **Pane fetch:** frame `dash.fetch` → host frame-host (validates) → `POST /api/v1/proxy` → api checks, caches, decrypts, signs → egress `POST /v1/fetch` → external API → back the same way, with secrets scrubbed by the api.

## 3. Packages and their public APIs

| Package | Exports | Notes |
| --- | --- | --- |
| `@dotpane/shared` | zod schemas + inferred types: `ManifestSchema`, `LayoutItemSchema`, API DTOs, `FrameMessage` union, `EgressRequest/Response`, `ErrorCode` enum, `LIMITS` defaults, `PLACEHOLDER_RE` | Zero runtime deps except zod. |
| `@dotpane/net-guard` | `parseAllowedUrl(url)`, `isHostAllowed(host, patterns)`, `classifyIp(ip)` → `'public' \| reason`, `assertPublicAddresses(addresses)`, `normalizeHost(host)` | Pure, exhaustively tested. Used by api (pre-checks) and egress (authoritative). |
| `@dotpane/crypto` | `KeyProvider` interface, `InfisicalKeyProvider`, `LocalDevKeyProvider`, `encryptSecret`, `decryptSecret`, `generateDataKey`, `hmacSign`, `hmacVerify`, `timingSafeEqualHex`, `scrubSecrets(text, values)` | No other app code imports Node `crypto` directly. |
| `@dotpane/db` | Drizzle schema, `createDb(url)`, migrations folder, repositories (`canvases`, `panes`, `instances`, `secrets`, …) | Every repository function takes `userId` and scopes queries by it (SEC-11). |
| `@dotpane/sdk` | Built artifact `sdk.js` (IIFE, defines `window.dash`), `dash.d.ts` for Monaco; for Node: `buildRuntimeAssets`, `readRuntimeAssets` (frame.html, sdk.js, dash.d.ts and the content-hash build id, OQ-17/68) | The in-frame runtime has no dependencies (zod isn't bundled; OQ-68). |
| `@dotpane/frame-host` | `FrameHost` class: `mount(container, opts)`, `setProps`, `resize`, `setTheme`, `setVisibility`, `emit`, `destroy`; events `ready`, `log`, `error`, `fetch`, `stopped`, `rejected`; `CanvasBus`; `HostApi` | Used by web for canvas panes and editor preview (OQ-68). |

## 4. Data model (PostgreSQL, Drizzle)

All ids are UUID v7 (`uuidv7` package) unless noted. All timestamps are `timestamptz`. `ON DELETE CASCADE` follows ownership.

```sql
users (
  id uuid pk,
  email citext unique not null,
  name text, avatar_url text,
  github_id text unique,
  wrapped_dek text,              -- data key wrapped by KMS; null until first secret
  kms_key_id text,               -- KMS key used to wrap it
  last_canvas_id uuid,
  disabled_at timestamptz,       -- LR-01, FR-01.7: switched off by the operator (`account` CLI)
  referrals_counted int not null default 0 check (>= 0),  -- LR-36 (0019): invitees ever counted
  alerts_seen_at timestamptz,    -- OQ-116 (0026): when the user last opened Settings → Alerts
  created_at, updated_at, deleted_at
)

invites (email citext pk, invited_by text, created_at, used_at)

plan_grants (email text pk, plan text not null check (plan in ('pro','max')), granted_by text,
             created_at,   -- FR-12.7, OQ-93: a plan given to an address with the plan CLI; migration
                           -- 0006 granted Pro to every account and invite before the Free plan
             expires_at)   -- FR-16.8 (0009): null = permanent; a free month from inviting friends,
                           -- or a CLI grant with --days/--until (OQ-163), ends by itself, and an
                           -- expired grant counts as no grant

sessions (
  id text pk,                    -- sha256(token) hex; raw token only in the cookie
  user_id uuid fk users cascade,
  created_at, expires_at, last_seen_at,
  user_agent text, ip inet
)

magic_links (token_hash text pk, email citext, expires_at, used_at, created_at, request_ip inet)

canvases (
  id uuid pk, user_id uuid fk cascade,
  name text not null check (length(name) between 1 and 60),
  columns int not null default 12 check (columns between 6 and 24),
  cell_height int not null default 64 check (cell_height between 40 and 120),
  position int not null,         -- sidebar order
  layout_version int not null default 0,
  kind text not null default 'dashboard' check (kind in ('dashboard', 'board')),  -- FR-03.7
  sections jsonb not null default '[]' check (jsonb_typeof(sections) = 'array'),  -- FR-03.10, boards only
  extended_opens text not null default 'hover' check (extended_opens in ('hover', 'button', 'off')),  -- FR-23.2
  created_at, updated_at
)
index (user_id, position)

panes (                          -- "components"
  id uuid pk, user_id uuid fk cascade,
  name text not null check (length(name) between 1 and 80),
  draft_html text not null default '', draft_css text not null default '',
  draft_js text not null default '', draft_manifest jsonb not null,
  draft_updated_at timestamptz,
  latest_version_number int,     -- null until first save
  gallery_slug text check (length(gallery_slug) between 1 and 64),  -- FR-13: copied from this Gallery pane
  created_at, updated_at
)
index (user_id, updated_at desc)

pane_versions (
  id uuid pk, pane_id uuid fk cascade,
  number int not null,
  html text, css text, js text, manifest jsonb not null,
  content_hash text not null,    -- sha256 of canonical JSON {html,css,js,manifest}
  size_bytes int not null,
  created_at,
  unique (pane_id, number)
)
-- LR-52: saving a version deletes those older than the newest 50 of its pane, except any a
-- placed pane is pinned to; an account saves at most LIMIT_VERSIONS_PER_HOUR (60) an hour.

instances (
  id uuid pk,
  canvas_id uuid fk canvases cascade,
  pane_id uuid fk panes restrict,  -- cannot delete a pane in use (FR-04.8)
  pinned_version_number int,       -- null = follow latest (Phase 1 always null)
  x int not null, y int not null, w int not null, h int not null,
  props jsonb not null default '{}',
  extended_off boolean not null default false,  -- FR-23.3: its owner switched its extended view off
  created_at, updated_at,
  -- A board's x/y may be negative (FR-03.7); a dashboard's x, y >= 0 is a layout rule (api).
  check (x between -10000 and 10000 and y between -10000 and 10000 and w >= 1 and h >= 1)
)
index (canvas_id)

secrets (
  id uuid pk, user_id uuid fk cascade,
  name text not null check (name ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  iv bytea not null, ciphertext bytea not null, auth_tag bytea not null,
  hint text not null,
  allowed_hosts text[] not null check (cardinality(allowed_hosts) between 1 and 10),
  last_used_at timestamptz, created_at, updated_at,
  unique (user_id, name)
)

instance_secret_bindings (
  instance_id uuid fk instances cascade,
  slot text not null,
  secret_id uuid fk secrets cascade,
  primary key (instance_id, slot)
)

preview_bindings (               -- bindings used by the editor's live preview
  pane_id uuid fk panes cascade, slot text, secret_id uuid fk secrets cascade,
  primary key (pane_id, slot)
)

instance_storage (
  instance_id uuid fk instances cascade,
  key text not null check (length(key) between 1 and 128),
  value jsonb not null, size_bytes int not null, updated_at,
  primary key (instance_id, key)
)

proxy_logs (
  id bigserial pk, user_id uuid, instance_id uuid, pane_id uuid,
  method text, host text, url_template text,  -- placeholders kept, never values
  status int, error_code text, duration_ms int, response_bytes int,
  cache_hit boolean, created_at
)
index (user_id, created_at desc)

usage_monthly (user_id uuid, month date, proxy_calls int, cache_hits int, primary key (user_id, month))

access_tokens (               -- MCP (FR-14, SEC-21)
  id uuid pk, user_id uuid fk cascade,
  name text not null check (length between 1 and 80),
  token_hash text unique not null,   -- sha256(token) hex; the token is shown once
  prefix text not null,              -- the token's first 12 characters, to tell tokens apart
  scope text not null check (scope in ('read','build')),
  created_at, expires_at timestamptz not null, last_used_at timestamptz
)
audit_log (id bigserial pk, user_id uuid, action text, target_type text, target_id text,
           meta jsonb, ip inet, created_at)
-- actions: login, logout, secret.create, secret.update, secret.delete, account.delete, invite.add, invite.remove, plan.grant, plan.revoke (FR-12.7), token.create, token.revoke, mcp.call (FR-14), oauth.grant, oauth.revoke (FR-14.6)

-- The Marketplace (FR-15, SEC-26). Panes gain listing_id, listing_version and redemption_id
-- (a buyer's copy: the listing and version it came from and the redemption that opened it).
seller_profiles (user_id pk -> users cascade, handle unique ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$',
                 display_name, bio, store_url (https or null), created_at, updated_at)
listings (id pk, seller_id -> users cascade, source_pane_id -> panes set null, name, summary,
          description, tags jsonb, access 'free'|'key', license 'personal'|'commercial'|'custom',
          license_text, buy_url (https or null), gumroad_product_id, lemon_squeezy_product_id,
          status 'draft'|'published'|'removed', latest_version, created_at, updated_at)
listing_versions (listing_id -> listings cascade, number, html, css, js, manifest_text, manifest
                  jsonb, code_hash, notes, created_at; pk (listing_id, number))
listing_pictures (listing_id, version -> listing_versions cascade, kind 'usual'|'wide'|'phone',
                  mime 'image/png'|'image/webp', width, height, bytes bytea (1..524288), sha256,
                  created_at; pk (listing_id, version, kind))   -- FR-15.10, OQ-117, SEC-33
license_keys (id pk, seller_id -> users cascade, key_hash unique (sha256 of the key), prefix,
              max_accounts 1..100, expires_at, revoked_at, created_at)
license_key_listings (key_id -> license_keys cascade, listing_id -> listings cascade; pk both)
key_redemptions (id pk, key_id -> license_keys cascade | store + store_key_hash, listing_id ->
                 listings cascade, user_id -> users cascade, created_at;
                 unique (key_id, user_id, listing_id), unique (store_key_hash, listing_id))
listing_reports (id pk, listing_id -> listings cascade, reporter_id -> users cascade, reason,
                 created_at; unique (listing_id, reporter_id))

billing (                        -- FR-12, OQ-83; one row per user, created at their first checkout
  user_id uuid pk -> users on delete cascade,
  paddle_customer_id text unique not null,
  subscription_id text unique,   -- null until Paddle reports a subscription
  status text,                   -- active | trialing | past_due | paused | canceled (null with subscription_id)
  price_id text, period text,    -- 'month' | 'year'
  current_period_ends_at, cancels_at,
  event_at,                      -- occurred_at of the last applied webhook event
  created_at, updated_at
)

-- Invite friends (FR-16.7, FR-16.8, OQ-100; migration 0009)
referral_codes (user_id uuid pk -> users cascade, code text unique not null check (code ~ '^[a-z0-9]{8}$'),
                created_at)      -- made on the user's first GET /invites; the link is {APP_ORIGIN}/i/<code>
referrals (id pk, inviter_id -> users cascade, invitee_id -> users cascade unique, created_at,
           paid_since,           -- start of the invitee's current unbroken run on a paid plan; null when not paying
           qualified_at;         -- the run reached 30 days: counts for good
           check (inviter_id <> invitee_id))
referral_rewards (id pk, inviter_id -> users cascade, created_at,
                  applied_at, how text check (how in ('billing_date','grant'));  -- both null while it waits
                  bill_from, bill_to;  -- LR-35 (0018): a subscriber's payment date and its target, saved
                                       -- before Paddle moves it; both or neither, bill_to later
                  index (inviter_id, created_at))
wall_panes (id pk, user_id -> users cascade unique, source_pane_id -> panes set null, name, by,
            tagline, link (https), categories jsonb, pending jsonb, pending_at, live jsonb,
            live_at, note, rejected_at, removed_at, size_plan 'free'|'pro'|'max'|'ultra',
            created_at, updated_at)                          -- FR-21, SEC-35 (migration 0027)
wall_draws (day date pk, placements jsonb, created_at)       -- FR-21.5: one row a UTC day (sizes read; placements [] since OQ-160)
wall_reports (id pk, wall_pane_id -> wall_panes cascade, reporter_id -> users set null, reason,
              created_at)
wall_stats (wall_pane_id -> wall_panes cascade, day date, views, opens, clicks; pk (wall_pane_id,
            day))                                            -- FR-21.10 (migration 0028)
```

Server-side validation in addition to DB checks:
- Layout: `0 ≤ x`, `x + w ≤ canvas.columns`, `w/h` within the manifest's min/max of the effective version, no two instances overlap (rectangle intersection).
- Ownership: every query joins up to `user_id` (SEC-11).

## 5. HTTP API (api service)

The browser reaches it as `https://app.dotpane.com/api/v1/...` (web rewrite). JSON only. Request bodies are validated with zod schemas from `@dotpane/shared`.

### 5.1 Conventions
- **Auth:** `__Host-dp_session` cookie (HttpOnly, Secure, SameSite=Lax, Path=/, no Domain, 30 days sliding). The `__Host-` prefix makes browsers refuse a cookie of that name set by any other `dotpane.com` host or for a narrower path (LR-78); the api refuses `SESSION_COOKIE_DOMAIN`.
- **Caching (LR-03):** every answer that sets no `Cache-Control` of its own gets `no-store`; most hold one user's data, and none may be kept by a browser, a proxy or a CDN unless its route says so.
- **CSRF (SEC-13):** every non-GET request must have `Content-Type: application/json` and the header `X-Dotpane-Client: web`, and an `Origin` header equal to `APP_ORIGIN`. Otherwise `403 CSRF_REJECTED`. The exceptions, matched by route, not by URL text: `POST /billing/paddle/webhook`, which Paddle calls without a session and which is authenticated by Paddle's signature instead (§5.4); and `/mcp`, which AI agents call with a bearer token and which refuses any request with an `Origin` header and any POST that isn't JSON (§5.6, SEC-23); and OAuth's `POST /oauth/register`, `/oauth/token` and `/oauth/revoke`, which MCP clients call from their servers without a session, never read the cookie, and authenticate by code, PKCE verifier or refresh token (§5.6, SEC-25).
- **Errors:** RFC 9457 `application/problem+json` with `{ type, title, status, code, detail, requestId }`. `code` comes from `ErrorCode`.
- **Request id:** `x-request-id` is accepted or generated, and propagated to egress and the logs.
- **Pagination:** `?cursor=&limit=` (max 100) where lists can grow.

### 5.2 Endpoints

| Method & path | Purpose | Notes |
| --- | --- | --- |
| POST `/auth/magic-link` | Send sign-in link `{email}` | Always 202 (no account enumeration). Rate limited. |
| GET `/auth/magic-link/verify?token=` | Links emailed before LR-74 | Never signs in: 302 to `/sign-in/link#<token>` (or `/sign-in?error=link_invalid` for a malformed token), with nothing read or used. |
| POST `/auth/magic-link/peek` | `{token}` → `{email}` | LR-74: the address an unused, unexpired link is for, without using it, so the page can name the account. 400 `MAGIC_LINK_INVALID` otherwise. 60 a minute per address. |
| POST `/auth/magic-link/verify` | `{token}` → `{}` | LR-74: consume the link, create the session, set the cookie. Single use, 15 min. CSRF-checked like every POST (SEC-13). 400 `MAGIC_LINK_INVALID`, 403 `INVITE_REQUIRED`. |
| GET `/auth/providers` | `{github: boolean}`: whether GitHub sign-in is configured (OQ-85) | Public. The sign-in page shows "Continue with GitHub" only when `true`. |
| GET `/auth/github/start` | Redirect to GitHub with state + PKCE | State in a signed short-lived cookie. |
| GET `/auth/github/callback` | Finish OAuth, create session | Requires verified primary email; invite check. |
| POST `/auth/logout` | Delete session | |
| GET `/me` | Current user + limits + usage summary | |
| DELETE `/me` | Delete account (FR-01.5) | Requires body `{confirm: "<email>"}`. |
| GET `/canvases` | List with pane counts | |
| POST `/canvases` | `{name, kind?, columns?, cellHeight?}` | `kind`: `dashboard` (default) or `board` (FR-03.7). |
| GET `/canvases/:id` | Canvas + instances (no code) + `sections` (a board's; `[]` on a dashboard) | |
| PATCH `/canvases/:id` | `{name?, columns?, cellHeight?, position?, kind?}` | Changing `columns` on a dashboard re-validates the layout; 409 if instances would not fit. A kind change bumps `layoutVersion`; becoming a dashboard is 409 `LAYOUT_INVALID` unless every instance has x, y >= 0 and fits the columns, and clears the sections. |
| DELETE `/canvases/:id` | Delete canvas and its instances | |
| GET `/canvases/:id/view` | `{extended: {opens: 'hover'\|'button'\|'off', off: [instanceId]}}` (`CanvasViewSchema`) | FR-23.2, FR-23.3 (§5.13). An answer of its own, so the canvas's answer keeps its shape for a web build from before. The same answer for a viewer: GET `/shares/:token/view` and GET `/shared/:id/view` (FR-23.6). |
| PUT `/canvases/:id/view` | `{opens?, panes?: {instanceId: boolean}}` → the same answer | At least one of the two. A pane id that is not on this canvas changes nothing. |
| PUT `/canvases/:id/layout` | `{layoutVersion, items:[{instanceId,x,y,w,h}], sections?:[{id,name,color,x,y,w,h}]}` | Atomic. 409 `LAYOUT_CONFLICT` if `layoutVersion` is stale. Returns the new `layoutVersion`. On a board there are no column edges and x/y may be negative (still within ±10,000, still no overlap). `sections` (a board only, ≤ 50, each id once; 409 `LAYOUT_INVALID` otherwise) replaces them all; absent keeps them. |
| POST `/canvases/:id/instances` | `{paneId, x?, y?, w?, h?, near?:{x,y}}` | Without a position, place at the first free spot for the default size (a board: within 24 columns from 0, 0; or, with `near`, the free spot whose centre is nearest that cell). |
| PATCH `/instances/:id` | `{props}` | Props validated against the manifest. |
| DELETE `/instances/:id` | | |
| PUT `/instances/:id/bindings` | `{slots: {NAME: secretId \| null}}` | Slot must exist in the manifest; secret must belong to the user. LR-59 (OQ-114): a placement left with a binding is pinned (`pinned_version_number`) to the version it runs, if it isn't already; with none left, the pin is cleared and it follows the newest version. The user's own save in the app (`POST /panes/:id/versions`) and an accepted Marketplace update move pinned placements that have keys to the newest version; an agent's `update_pane` doesn't. Migration 0020 pinned the placements that had keys before. |
| GET `/instances/:id/update` | `{version: n \| null, addedHosts, addedSlots}` | LR-59: the pane's newer version waiting for a pinned placement, and the hosts and secret slots it adds to the version running. |
| POST `/instances/:id/update` | `{version}` | LR-59: runs `version`, which must still be the pane's newest (else 409 `VALIDATION_FAILED`). Returns the instance. |
| GET `/instances/:id/runtime` | `{versionNumber, html, css, js, manifest, props, boundSlots: string[]}`; with `?frame=1` also `pictures: 'declared' \| 'any'` (SEC-32, §6.2) | Never includes secret values. The shares' runtime routes (§5.8, §5.11) and `GET /panes/:id` take `?frame=1` the same way; any other query is 400. |
| GET `/instances/:id/storage` | List keys | |
| GET/PUT/DELETE `/instances/:id/storage/:key` | Storage ops | Limits FR-09.2. |
| GET `/panes` | List | Each pane has `gallerySlug` and `locked` (FR-13.5). |
| POST `/panes` | `{name, template: 'blank'\|'fetch-json'\|'chart'}` | |
| GET `/panes/:id` | Draft + versions list + where it's used | `draft` is null for a locked Gallery copy. |
| PATCH `/panes/:id` | `{name?}` | |
| PUT `/panes/:id/draft` | `{html, css, js, manifest, basedOn?}` | Autosave. Size checks; the manifest may be invalid in a draft (stored raw as JSON text inside jsonb `{raw: string}` when unparsable). LR-71: `basedOn` is the `draftUpdatedAt` the editor last loaded or saved (null: none yet); the update is conditional on it, and when the stored draft changed since (another tab, an agent) the answer is 409 `DRAFT_CONFLICT` and nothing is saved. Without it (MCP `update_pane`), the draft is saved as before. |
| POST `/panes/:id/versions` | Save version from draft | Validates manifest + sizes; dedupes by `content_hash` (returns the existing version if unchanged). |
| GET `/panes/:id/versions/:number` | One version | |
| PUT `/panes/:id/preview-bindings` | `{slots}` | For editor preview. |
| DELETE `/panes/:id` | 409 `PANE_IN_USE` with canvas list if instances exist | |
| POST `/panes/export` | `{paneIds}` (1–100, each once) → the export file `{format: "dotpane.panes", version: 1, exportedAt, panes: [{name, gallerySlug, html, css, js, manifest}]}` | FR-04.10, Max only (403 `FORBIDDEN`). Drafts, in the order asked; another user's pane is 404 (SEC-11); 413 if the file would pass 2 MB. Never secrets, bindings, props or canvases. |
| POST `/panes/import` | The export file (strict schema) → `{panes: [{id, name, versioned}]}` | FR-04.10, Max only. All or nothing in one transaction (`panes.createMany`): sizes per pane as for a draft (413, `path: panes.<i>`), the pane limit for all of them under the user lock (409 `LIMIT_REACHED`). A valid manifest becomes version 1; `gallerySlug` is kept only for an existing Gallery pane, so the copy is locked off Max like any copy (FR-13.5). |
| GET `/gallery` | `[{slug, name, summary, note, tags, refresh, steps, manifest, plan, extends, extendedBy, available}]` | FR-13.1, FR-13.7. Never the code. `available` is false for a Max pane unless the user is on Max. |
| GET `/gallery/:slug` | One entry | 404 for an unknown slug. |
| GET `/tokens` | The user's MCP access tokens `[{id, name, prefix, scope, createdAt, expiresAt, lastUsedAt}]` | FR-14.2. Never the token or its hash. Any plan. |
| POST `/tokens` | `{name, scope: "read" \| "build", expiresInDays: 30 \| 90}` → `{token, accessToken}` | FR-14.2. Max only (403). The only response that ever has the token. 409 `LIMIT_REACHED` past `LIMIT_MCP_TOKENS`. Audit `token.create`. |
| DELETE `/tokens/:id` | Revoke (delete) | Any plan; another user's token is 404. Audit `token.revoke`. |
| GET `/tokens/activity` | The latest 50 `mcp.call`, `token.create`, `token.revoke` entries | FR-14.5. From `audit_log`. |
| GET `/.well-known/oauth-protected-resource[/api/v1/mcp]`, GET `/.well-known/oauth-authorization-server` | OAuth discovery (RFC 9728, RFC 8414) | FR-14.6. At the app's origin root: web rewrites these three paths to the api. Public. |
| POST `/oauth/register` | RFC 7591 registration → `{client_id, …}` | Public, no session, CSRF-exempt by route. Public clients only (`token_endpoint_auth_method: none`); 1–5 redirect URIs, https or http on loopback, no fragments. 20 an hour per IP. |
| POST `/oauth/token` | `grant_type=authorization_code` (code, redirect_uri, client_id, code_verifier, resource?) or `refresh_token` | Public, form or JSON. RFC 6749 errors (`invalid_grant`, `invalid_client`, `invalid_target`, `unsupported_grant_type`), `Cache-Control: no-store`. 120 a minute per IP. |
| POST `/oauth/revoke` | RFC 7009 `token=` | Ends the grant. Always 200. |
| GET `/oauth/authorize/request` | The consent page's view of an authorization request | Session. 400 for an unknown client or unregistered redirect URI (never a redirect); `{redirect}` for every other error (with `state`, `iss`). |
| POST `/oauth/authorize` | `{params, decision, access}` → `{redirect}` | Session, CSRF. Allow needs Max (403). 30 a minute per user. Audit `oauth.grant`. |
| GET `/oauth/grants`, DELETE `/oauth/grants/:id` | Account's connected apps; disconnect | Session; another user's grant is 404. Audit `oauth.revoke`. |
| POST `/mcp` | One JSON-RPC message (MCP, Streamable HTTP, stateless) | FR-14.3, §5.6. Bearer access token only (SEC-21); no `Origin` (SEC-23). |
| GET `/mcp` | 405 `Allow: POST` | No event stream. Still authenticated first. |
| POST `/gallery/:slug/use` | `{name, canvasId \| null, props?, slots?}` → `{paneId, instanceId \| null}` | FR-13.3. §5.5. 403 `FORBIDDEN` for a Max pane unless the user is on Max (FR-13.7). |
| GET `/secrets` | `[{id,name,hint,allowedHosts,bindingCount,lastUsedAt}]` | Never the value (SEC-03). |
| GET `/secrets/usages` | `{secrets: [{secretId, createdAt, panes: [{paneId, paneName, gallerySlug, canvasId, canvasName}]}]}` | OQ-116, for the Keys page: when each was added and the panes that use it. An answer of its own, so `GET /secrets` keeps its shape for a web build from before the deploy. Never the value (SEC-03). |
| GET `/secrets/services` | `{services: [{name, hosts, slots: [{name, label, varies}], panes, slugs}]}` | OQ-116: the services the Gallery's panes take a key for, read from their manifests when the api starts (`keyServices` in `packages/gallery`). The same for every user. |
| POST `/secrets` | `{name, value, allowedHosts}` | |
| PATCH `/secrets/:id` | `{value?, allowedHosts?}` | |
| DELETE `/secrets/:id` | `?confirm=true` needed if bound | |
| POST `/proxy` | See §8 | |
| GET `/usage` | Month totals + last 50 proxy logs | |
| GET `/usage/panes` | `{month, panes: [{paneId, paneName, gallerySlug, calls, cacheHits, firstCallAt}]}` | OQ-116: this month's calls by pane, the 20 busiest first, counted from `proxy_logs` since the first of the month (kept 30 days, written best effort, so a little under the total at most) and kept 5 minutes in Redis (`usage-panes:{user}:{yyyymm}`). A deleted pane keeps its count with `paneId` and `paneName` null. |
| GET `/invites` | `{link, code, signupOpen, signedUp, qualified, monthsEarned, nextIn, capReached, people: [{who, joinedAt, status: 'free'\|'paid'\|'counted'}]}` | FR-16.7, FR-16.8, OQ-100. Makes the user's code on first read (8 of `[a-z0-9]` from the CSPRNG). `link` is `{APP_ORIGIN}/i/<code>`; `nextIn` (1–3) is how many more counted invitees make the next free month; `capReached` when 12 months were made in the last 365 days; `people` newest first, at most 50, `who` = the address's first letter + `•••@` + its domain. Only the user's own referrals (SEC-11). |
| GET `/invites/progress` | `{daysNeeded, people: [{who, joinedAt, status, paidDay}]}` | OQ-116: the same people as `/invites`, with which day of their paid run a paying one is on (from `referrals.paid_since`, which the referrals job sets; null until it has, and for anyone not paying). |
| GET `/billing` | `{available, plan: 'pro'\|'max'\|'none', subscription: {status, plan: 'pro'\|'max'\|null, period, currentPeriodEndsAt, cancelsAt} \| null}` | FR-12.1, FR-12.3. `plan` is the subscription's plan (from its price) for active, trialing and past_due, else `none`; a live subscription at a price the api doesn't name counts as `pro`. |
| POST `/billing/checkout` | `{plan: 'pro'\|'max', period: 'month'\|'year'}` → `{url}` | FR-12.2. Finds or creates the user's Paddle customer, creates a transaction for that plan's price with `custom_data.user_id` and `checkout.url` set to `PADDLE_CHECKOUT_URL` (so Paddle's links and emails for it open Dotpane's page, not the account's shared default payment link), returns `https://dotpane.com/checkout?txn=<id>&plan=<plan>`. 409 `ALREADY_SUBSCRIBED` while a subscription is live; 503 `BILLING_UNAVAILABLE` without Paddle config or when Paddle fails. Rate limited (§13). |
| POST `/billing/plan` | `{plan: 'pro'\|'max'}` → the GET `/billing` body | FR-12.6. §5.4. 404 without a live subscription; 409 `PLAN_CHANGE_UNAVAILABLE` on the same plan, while past due or paused, with a cancellation scheduled, or when Paddle refuses (e.g. the prorated payment is declined). Rate limited with checkout and portal. |
| POST `/billing/portal` | `{}` → `{url}` | FR-12.4. A Paddle customer-portal session. 404 before the first checkout. Rate limited (§13). |
| POST `/billing/paddle/webhook` | Paddle notifications | FR-12.3. No session, no CSRF headers; `Paddle-Signature` checked (§5.4). 403 `FORBIDDEN` for a bad signature, 400 for a malformed event, 200 otherwise. A subscription neither at a configured price nor already stored belongs to another product in the shared Paddle account and is ignored. |
| GET `/healthz`, `/readyz` | Liveness / dependencies (db, redis, KMS reachability, egress reachability) | Not behind auth; `/readyz` returns no details publicly beyond ok/fail per dependency. |

Response shapes are the `*Schema` DTOs in `packages/shared/src/api.ts`. Status codes, locking and the resource details decided in T-08 (bindings in canvas and pane responses, version dedupe, storage write accounting) are in OQ-64.

### 5.3 Error codes (non-exhaustive, all in `ErrorCode`)

`UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`, `CSRF_REJECTED`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `LIMIT_REACHED`, `LAYOUT_CONFLICT`, `LAYOUT_INVALID`, `PANE_IN_USE`, `SECRET_IN_USE`, `INVITE_REQUIRED`, `MAGIC_LINK_INVALID`, `PROXY_URL_INVALID`, `PROXY_HOST_NOT_ALLOWED`, `PROXY_SECRET_UNKNOWN_SLOT`, `PROXY_SECRET_NOT_BOUND`, `PROXY_SECRET_HOST_MISMATCH`, `PROXY_BLOCKED_ADDRESS`, `PROXY_DNS_FAILED`, `PROXY_TIMEOUT`, `PROXY_RESPONSE_TOO_LARGE`, `PROXY_REQUEST_TOO_LARGE`, `PROXY_UPSTREAM_ERROR`, `EGRESS_UNAVAILABLE`, `KMS_UNAVAILABLE`.

Billing adds `BILLING_UNAVAILABLE` (503), `ALREADY_SUBSCRIBED` (409) and `PLAN_CHANGE_UNAVAILABLE` (409). The frame host adds `STORAGE_NOT_LOADED`: a pane's save refused because that key (or its key list) failed to load (LR-88; never an api answer). The Marketplace adds `PANE_HELD` (409): a copy of a listing the owner removed, from its instance runtime and the proxy, until the buyer keeps it (LR-51).

Note that `NOT_FOUND` is returned for resources owned by another user. Never return `FORBIDDEN` for those, so ids cannot be probed (SEC-11).

### 5.4 Payments (Paddle Billing, FR-12, OQ-83)

- **Who pays for whom.** The browser never names a customer or a price id. `POST /billing/checkout` takes only the period; the api links one Paddle customer to the user (looked up by the account email, created if Paddle has none, the id taken from Paddle's 409 for an archived one) and stores it in `billing`. Webhooks are matched to users by that customer id, with one exception (LR-17): Paddle makes a new customer when the buyer changes the email in its form, so the site opens the form with `allowLogout: false`, and a subscription for an unknown customer at a Dotpane price is credited to the user named in `custom_data.user_id` of the transaction that started it, read back from Paddle and only when the api created that transaction (`GET /transactions?subscription_id=…&origin=api`), never from the event, since a form opened with the public client token can carry any custom data. The user's billing row then moves to the new customer, unless they already have a live subscription.
- **One subscription per user (LR-18).** A different subscription than the stored one replaces it only when the stored one is empty or `canceled`. A second live subscription for the same customer (someone paying with the user's email, or an old unpaid form paid late) changes nothing, nor does its cancellation; it is logged at error level as `second_subscription`, as is an `unknown_customer` at a Dotpane price, so a person can refund it.
- **Checkout page.** The site's `/checkout` (SITE-P17) loads Paddle.js and opens the transaction from `?txn=` inline. Paddle's own payment links use `?_ptxn=`, which Paddle.js handles itself. Paddle's *default payment link* must be set to `https://dotpane.com/checkout`, or creating a transaction fails with `transaction_default_checkout_url_not_set`.
- **Webhook signature.** `Paddle-Signature: ts=<unix>;h1=<hex>`; `h1` is HMAC-SHA256 of `"<ts>:<raw body>"` keyed with the destination's secret. The api verifies the exact bytes received (Nest `rawBody`), accepts any `h1` during a secret rotation, compares in constant time, and rejects a `ts` more than 300 s from now (`BILLING.webhookToleranceSeconds`).
- **Ordering.** An event is applied only if its `occurred_at` is not older than the stored `event_at`, and a different subscription replaces the stored one only when that one has ended (LR-18, below). A repeated delivery is therefore harmless. Events other than `subscription.*` and `adjustment.*` are acknowledged (200) and ignored.
- **Refunds and chargebacks (LR-19).** At Paddle a refund or a chargeback is an adjustment and leaves the subscription active. On `adjustment.created` or `adjustment.updated` that is `approved` and takes the whole payment back (any `chargeback`; a `refund` that is `full` or lists only `full` and `tax` items) for a stored subscription, the api cancels that subscription at Paddle at once; Paddle's `subscription.canceled` then ends the plan, and the referrals job stops counting the invitee. Pending, rejected and partial refunds, credits and chargeback warnings change nothing. A Paddle failure answers 503 so Paddle delivers the event again. Paddle's notification setting must include both adjustment events (RAILWAY-SETUP §10).
- **A lost notification (LR-36).** Nothing compares a stored plan with Paddle by itself. `pnpm --filter api billing sync <email>` (DATABASE_URL and `PADDLE_*`; in production through `railway run --service api`) reads the customer's subscriptions from Paddle (`GET /subscriptions?customer_id=…`, newest 50) and stores each Dotpane one (a Dotpane price, or the stored subscription) with the webhook's rules, using Paddle's `updated_at` as the event time: older states never win, the stored subscription is applied first, and a second live one is reported (`second_subscription`, refunded by hand) and never replaces it. Another product's subscriptions are left alone. It prints subscription ids, statuses, plans and outcomes and writes one `billing.sync` audit row with counts.
- **Two plans (FR-12.6, OQ-87).** Pro and Max each have a monthly and a yearly price; the plan is never stored, it is read from the stored `price_id` against the configured prices. `POST /billing/plan` sends Paddle `PATCH /subscriptions/{id}` with the one item at the other plan's price for the same period, `proration_billing_mode: prorated_immediately` and `on_payment_failure: prevent_change`, then stores the subscription Paddle returns as of its `updated_at`, so Billing shows the new plan at once and an older webhook can't undo it. Paddle refuses item changes while `past_due`; the api also refuses while paused or with a cancellation scheduled.
- **Plans and limits (FR-12.7, OQ-93).** `BillingService.plan(user)` is the only answer to "which plan": one query reads the subscription's status and price and the address's `plan_grants` row; a live subscription's plan and a grant compete, the better wins, and with neither the user is on Free. `BillingService.limits(user)` turns it into limits with `limitsForPlan` (`packages/shared`): Pro is the configured `LIMIT_*`, Free the smaller of those and `FREE_LIMITS`, Max the configured ones × `MAX_FACTORS`. Canvases, instances, panes (create, import, Gallery use, MCP), secrets, the proxy's per-minute, in-flight and monthly checks, `GET /me` and `GET /usage` all use it. OQ-136: Free writes panes like every plan, so `isLocked` is true only for a Gallery copy below Max. In the proxy a call on Free that uses a secret is checked against, and counted in, the count that never starts again (`usage:{userId}:000000`, limit `FREE_ONCE.callsWithKeys`); every other call, on every plan, is one of the month's. The app reads the plan from `GET /me`. A grant with `expires_at` in the past counts as none (FR-16.8). The `plan` CLI (`apps/api/src/cli/plan.ts`) grants (always permanent, also over a grant that would end by itself), revokes and lists, and audits `plan.grant` / `plan.revoke` with the address as target; account deletion removes both.
- **Account deletion** (FR-01.5) cancels a live subscription with `effective_from: immediately` before anything is deleted; if Paddle fails, nothing is deleted (503).
- **Calls to Paddle** go from the api straight to `api.paddle.com` (or `sandbox-api.paddle.com`), not through egress, like Resend and GitHub. Bearer API key, `Paddle-Version: 1`, 10 s timeout, no redirects. Errors are logged with Paddle's status and error code only.

### 5.5 Gallery (FR-13, OQ-86)

- **Content.** `packages/gallery/panes/<slug>/` holds each pane's four files and `gallery.json` (order, summary, an optional `note` of at most 240 characters about the service it uses (OQ-98), tags, refresh, steps). The api reads every `gallery.json` and manifest once at start and parses each manifest with its own rules (public-suffix check, size limits); a pane the editor would refuse stops the start. A pane's html, css and js are read from disk only when it is used (`readGalleryCode`), so the api doesn't hold the code of all Gallery panes in memory. TC-GL-001 checks the same on every build, TC-RT-033 type-checks their JS, and TC-GL-002 keeps the eight panes the site also shows identical to the site's copies.
- **Use.** Everything is validated before anything is written: props against the manifest (`validateProps`), slots against its secrets, the canvas and every secret belonging to the user (404 otherwise, SEC-11). Props and slots need a canvas (they live on an instance). The pane and its version 1 are one transaction under the pane limit (`panes.create` with `version`); the instance is then created, its props set and its slots bound through the instances service. If any of that fails, the instance and the pane are deleted again and the error is returned.
- **Max panes (FR-13.7, OQ-88).** `gallery.json` may say `"plan": "max"` and `"extends": "<pro slug>"` (Pro is the default; TC-GL-017 checks every Max pane extends a Pro one). The api adds `extendedBy` and, per user, `available`; `use` refuses a Max pane with 403 unless `BillingService.plan` is `max`. A copy made on Max is an ordinary Gallery copy afterwards. TC-GL-016 runs every pane in happy-dom with a stand-in `dash` and its fixture from `packages/gallery/fixtures/`.
- **Locked copies (FR-13.5).** A pane with a `gallery_slug` is locked unless the user's plan is Max (`BillingService.plan`): `PUT /panes/:id/draft`, `POST /panes/:id/versions`, `GET /panes/:id/versions/:n` and `PUT /panes/:id/preview-bindings` answer 403 `FORBIDDEN`, and `GET /panes/:id` sends `draft: null`. Rename, delete, instances, props, bindings and `GET /instances/:id/runtime` work as for any pane; the runtime necessarily sends the code to the browser. `isLocked(pane, plan)` in `apps/api/src/panes/panes.service.ts` decides it; the plan is looked up only for Gallery copies. Leaving Max locks the copies again, with whatever the user changed.

### 5.6 MCP server (FR-14, OQ-90)
- **Transport.** MCP over Streamable HTTP, stateless: one JSON-RPC 2.0 message per `POST /api/v1/mcp` (reached through web's rewrite, SEC-18), answered with `application/json`; no `Mcp-Session-Id`, no event stream (`GET` is 405), batches refused. Protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`; an `MCP-Protocol-Version` header with another value is 400. Methods: `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read` (the pane guide); notifications are 202. Implemented in `apps/api/src/mcp` with our own zod schemas, not an SDK.
- **Authentication (SEC-21).** `AuthGuard` treats the route (`@BearerAuth()`) differently from every other: only `Authorization: Bearer dp_mcp_<43 base64url>` counts, looked up by SHA-256 in `access_tokens` (unexpired); the session cookie is ignored. Missing or bad token: 401 with `WWW-Authenticate: Bearer realm="dotpane"` (plus `error="invalid_token"` for a bad one); past 30 failures a minute from one IP, 429. Then the owner must be on Max (403), and the token and user under `LIMIT_MCP_CALLS_PER_MINUTE` / `LIMIT_MCP_CALLS_PER_DAY` (429). `last_used_at` is written at most once a minute.
- **Tools (SEC-22).** In `mcp-tools.ts`, each with a strict zod input (published as JSON Schema), a scope and MCP annotations. Read: `get_pane_guide`, `list_pane_templates` and `get_pane_template` (FR-14.7: `packages/gallery/templates/<id>/`, the four files plus `template.json`; nothing per user), `list_canvases`, `get_canvas`, `list_panes`, `get_pane`, `list_gallery`, `list_secrets` (name and allowed hosts only), `check_pane`. Build: `create_canvas`, `create_pane`, `update_pane`, `add_pane_to_canvas`, `set_pane_settings`, `use_gallery_pane`. `update_pane` saves the next version, but a placement with a secret bound stays on the version the secret was connected to until the user accepts the new one in the app (LR-59, OQ-114, below), and the pane's editor-preview bindings are removed, so the agent's code never runs with a key the user hasn't seen it with. They call the same services as the web routes, so validation, limits and per-user scoping (SEC-11) are the web's. A read token's `tools/list` has only the read tools and a build tool answers a tool error. Bad arguments and API errors (e.g. `LIMIT_REACHED`, `NOT_FOUND`) come back as tool results with `isError: true`, `{code, message, errors?}`; anything unexpected is logged and answered as JSON-RPC `-32603` without detail.
- **Audit.** Every `tools/call` writes `audit_log` `mcp.call` with `{tool, ok, tokenName}`, target the token; never its arguments or the token. Kept as long as the audit log (§18).
- **OAuth (FR-14.6, SEC-25, `oauth.service.ts`).** Dotpane is the authorization server for its own MCP server; the issuer is `APP_ORIGIN` and the resource `APP_ORIGIN/api/v1/mcp`. Discovery documents as in the routes above; a 401 on `/mcp` says `Bearer realm="dotpane", resource_metadata="…/.well-known/oauth-protected-resource/api/v1/mcp", scope="mcp:read mcp:build"`. Clients register themselves (RFC 7591; the spec's Client ID Metadata Documents are not offered yet: `client_id_metadata_document_supported: false`). The consent page `/oauth/authorize` is a web page (public in web's proxy; it remembers itself in `localStorage` and `/` returns to it after sign-in, same-origin `/oauth/authorize?` only). It says "Dotpane hasn't checked this app" beside the app's host, chooses read only until the person picks more (LR-61), and when the api answers with an error to send back to the app, it shows "This request can't be completed" and leaves only on "Back to <host>", since that address may be one a stranger registered (LR-60). Registration refuses a `client_name` that says Dotpane (`d[o0]tpane`, any case). One part is dropped first instead of refused: a last bracketed part that says Dotpane, because an MCP client adds the name its user gave the server (Claude Code registers as "Claude Code (dotpane)" for a server added as `dotpane`, as our docs say to), so that app is kept and shown as "Claude Code". A grant (`oauth_grants`) is one user's consent for one client: scope `read` or `build`, the resource, and an end 30 days later. Codes (`dp_oac_…`, 2 minutes, one use, PKCE S256, bound to client and redirect URI) and tokens (`dp_oat_…` access, 1 hour; `dp_ort_…` refresh, rotated) are random and stored only as SHA-256. Any failed code exchange after the code is consumed, a code used twice, a refresh token used twice or by another client ends the grant and every token of it. Revoking (RFC 7009) or disconnecting deletes the grant. `/mcp` accepts an access token only for its own resource (RFC 8707) and treats it like a personal token of the grant's scope: same Max check, limits (keyed by grant), audit and tools.
- **Guide.** `mcp-guide.ts` describes the files, the manifest, the `dash` API and the sandbox rules; TC-MCP-001 fails if a member of `dash.d.ts` is missing from it.

### 5.7 The Marketplace (FR-15, OQ-94, SEC-26)

- **Routes.** Public (`@Public()`, `rl:market:{ip}`): GET `/market/listings?q&access&page` → `[PublicListingSummary]` (LR-54: newest publish first, pages of 120 from `page` 0, at most page 200; every word of `q` in the name, summary, tags or the seller's handle or name; the app filters what it has loaded and, while more pages exist, also asks with `q` after a pause in typing), GET `/market/listings/:id` → `PublicListing`, GET `/market/sellers/:handle` → `SellerPage`; never code. Signed in: POST `/market/listings/:id/add` `{acceptLicense: true}`; POST `/market/redeem/check` `{key, listingId?}` → `{listings, kind, expiresAt}`; POST `/market/redeem` `{key, listingId?, acceptLicense: true}` → `{panes}`; POST `/market/listings/:id/report` `{reason}`; GET `/market/copies/:id/update` → `{version, latestVersion, addedHosts, addedSlots}` (LR-50: what the newer version adds to the copy, shown in the update dialog before anything changes); POST `/market/copies/:id/update` `{version?}` → `{version, paneVersion}`, 409 when `version` (the one the buyer was shown) isn't the newest any more. Ultra (403 otherwise; reads answer empty): GET/PUT `/studio/profile`, GET/POST `/studio/listings`, PATCH/DELETE `/studio/listings/:id`, POST `/studio/listings/:id/publish` `{notes}`, GET/POST `/studio/keys`, POST `/studio/keys/:id/revoke`, GET `/studio/sources` → `{listings: [{listingId, paneVersion, changed, reaches}]}` (OQ-116: each listing against the pane it is published from: the pane's newest saved version, whether its code differs from the listing's newest version, and what that version reaches; an answer of its own, and never a hash), GET `/studio/stats`. Schemas in `packages/shared/src/market.ts`; services `apps/api/src/market/`.
- **Publishing.** The listing's source pane must be the seller's, with a saved version, not a Gallery copy and not a copy of another seller's listing; its latest saved version is copied into `listing_versions` with its `contentHash` as `code_hash`, refused if another seller's version has that hash. A profile is required first, so every public listing has a seller page.
- **Keys.** `DP-XXXX-XXXX-XXXX-XXXX` from a 31-letter alphabet without look-alikes, drawn with the CSPRNG (`randomFromAlphabet`): about 2^79. Returned once by POST `/studio/keys`; stored as SHA-256 with the first group as `prefix`. A redemption locks the key row and counts the distinct other accounts against `max_accounts`.
- **Store keys.** A non-`DP-` key needs the listing; the api asks Gumroad (`POST https://api.gumroad.com/v2/licenses/verify` with `product_id`, `license_key`, `increment_uses_count=false`) or Lemon Squeezy (`POST https://api.lemonsqueezy.com/v1/licenses/validate`), straight from the api like Paddle (10 s, no redirects). Valid means: Gumroad `success` and not refunded, disputed, charged back or a subscription that ended, cancelled or failed; Lemon Squeezy `valid`, status `active` and the listing's product id. Only `sha256(canonicalJson({store, productId, key}))` is stored, unique per listing. A store that doesn't answer gives 503.
- **Copies.** `addCopy` adds the pane and its version 1 under the user lock (the plan's pane limit), with the listing, version and redemption. An update saves the listing's latest version as the copy's draft and next version; it is refused when the draft differs from the latest saved version (by content hash), or the Dotpane key was revoked or expired. Store-key copies get updates (refunds are only seen at redemption).
- **What makes a pane a copy.** `panes.listing_version` (`isMarketplaceCopy`), not `panes.listing_id`. A listing's row is deleted only with its seller's account, and `listing_id` then goes to null on every buyer's copy while the version stays. A copy is still a seller's code after that: it stays hidden on links and shares (SEC-26, SEC-29, SEC-31), can't alert (SEC-30), can't be published by its buyer, and its frame keeps to its declared hosts (SEC-32). `listing_id` is only for finding the listing: its name, its seller and its updates (OQ-112).
- **Removal and reports.** DELETE (seller) or the `market` CLI (owner) sets `status = 'removed'`: gone from the Marketplace, keys stop opening it, buyers' copies stay. Reports are kept once per reporter; `pnpm --filter api market reports` lists them.
- **Review, blocks and held copies (LR-51, OQ-114, migration 0021).** `listings.approved_version` is the version buyers see: the public reads, adding a copy and update offers use it in place of `latest_version` (`live()` in the repository), and a listing with none isn't public. Publishing still appends a version and sets `latest_version`; it waits. `market pending` lists listings whose newest version isn't approved, `market show <id> <n>` prints a version's manifest and code as JSON with every control and invisible character escaped, `market approve <id> <n>` approves `n` only if it is the newest (audit `listing.approve`). Listings live before the queue were approved by the migration. `users.selling_blocked_at` (`market block|unblock <email>`, audit `seller.block`/`seller.unblock`) closes every studio route with 403 and removes the account's listings. When the owner removes a listing (CLI `remove` or `block`, never the seller's own DELETE), its copies get `panes.held_at` and their editor-preview bindings are deleted: the instance runtime answers 409 `PANE_HELD` and the proxy refuses their calls, until the buyer's `POST /panes/:id/keep` clears it.
- **Pictures (FR-15.10, OQ-117, SEC-33, migration 0025).** A listing version has up to three pictures (`usual`, `wide`, `phone`) in `listing_pictures`. The seller sets one with PUT `/studio/listings/:id/pictures/:kind` `{data: <base64>}` → `{version, kind, width, height}` (Ultra, `rl:market:pictures:{user}` 120 an hour): only for the newest version while it waits for review (409 otherwise; a listing never published is 404), and only if `readImage` (`packages/shared/src/image.ts`) finds the bytes to be exactly one still PNG or WebP, at most 512 KB and 120 to 2,400 px a side (422 otherwise). The stored type is the one the bytes are; nothing the seller names is kept. GET `/studio/listings/:id/pictures` → `{version, pictures: [{kind, width, height}]}` and GET `/studio/listings/:id/pictures/:kind` (the bytes, `private, no-cache`) are the seller's own, of their newest version. Public: GET `/market/pictures` → `{listings: [{listingId, version, kinds}]}` and GET `/market/listings/:id/pictures/:kind[?v=]` (`rl:market:pictures:{ip}` 900 a minute) serve only a published listing's approved version; anything else is 404. Every picture goes out through `sendPicture`: `Content-Type` as stored, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Content-Disposition: inline` with a fixed file name, an ETag of the bytes' SHA-256 (304 on a match), and `Cache-Control: public, max-age=300`, or a day when `v` is the picture's version. `approveListing` deletes the pictures of earlier versions in the same transaction. The owner's desk: `market show` lists a version's pictures (kind, type, size, bytes, hash) and `market pictures <listing id> <version> <folder>` writes them to a folder, under names made from the id, the version and the kind.
- **Audit.** `listing.publish`, `listing.remove`, `listing.add` (with the accepted license), `listing.report`, `key.create`, `key.revoke`, `key.redeem`.

### 5.8 Read-only links (FR-17, OQ-103, SEC-29)

- **Table `canvas_shares`** (migration 0010): `id`, `user_id`, `canvas_id` (unique: one link per canvas), `blur`, `created_at`. Nothing secret is stored.
- **Token** (`shares/share-token.ts`): the id's 32 hex digits, then the first 22 characters of `base64url(HMAC-SHA256(AUTH_COOKIE_SECRET, "dotpane-share-v1:" + id))`. The api recomputes it to show the owner their link and checks it in constant time before any lookup. A new link is a new row (the old token names a deleted row); rotating `AUTH_COOKIE_SECRET` ends every link.
- **Owner routes** (session): `GET`, `POST` (a new link; 403 `FORBIDDEN` on Free), `PATCH {blur}` and `DELETE /v1/canvases/:id/share`. `available` says whether the plan allows links.
- **Public routes** (`@Public`, the token is the credential; CSRF still applies to the POST; OQ-116: a token that isn't the right shape is 404 `NOT_FOUND` like a missing link, on these and on `POST /v1/shares/:token/join`, before anything is looked up): `GET /v1/shares/:token` (`SharedCanvasSchema`: name, kind, columns, cell height, sections, blur, and each placement's id, pane name, version, position and `shown`), `GET /v1/shares/:token/instances/:id/runtime` (the owner's runtime for a shown placement on that canvas), `POST /v1/shares/:token/proxy {instanceId, request}`. Every failure is 404: a malformed MAC, a replaced or ended link, an owner on Free, a placement on another canvas, a Marketplace copy. Reads are limited per address (`rl:share:<ip>`, 120 a minute); calls per link (`rl:share-calls:<id>`, 240 a minute).
- **Repeat only (proxy, `share: true`).** Every GET a placement makes through the proxy for its owner adds `sha256(["replay", method, URL template, sorted templated headers])` to `share:gets:<instanceId>` once the call has passed the rate limit, quota and concurrency checks (§8.2 step 7), never before (LR-37): a Redis sorted set scored by time, trimmed to 7 days and to the newest `REPLAY_MAX_MEMBERS` (200), best effort. A viewer's call runs the same steps as the owner's (§8.2, as the owner) and, after step 6, must be a GET whose hash is in that set with a score under 7 days old, else 403 `FORBIDDEN` (Redis down: 429, fail closed); a viewer's call never adds to the set, but an allowed repeat moves its member's score to now (`ZADD XX`, LR-12, OQ-114), so the 7 days count from the last view. Its cache is exactly `SHARE_MIN_CACHE_SECONDS` (60), whatever the viewer's `cache` says (LR-39), under the owner's key, and concurrent viewers wait for one upstream call (`#flights`). LR-38: a viewer's call is answered from that cache, or from a failure the same call got within the minute (`fail:<key>`, viewers only), before anything is taken from the owner's limits; a call that must go upstream also counts against `rl:share-upstream:<ownerId>`, half the owner's calls a minute. Every cache entry stores when it was written, and a read is a miss when the entry is older than the asker's own `cache` (LR-39). Limits, quota, usage and logs are the owner's.
- **Web.** `/v/<token>` is public in web's proxy. The page loads the canvas and each shown pane's runtime with the token, and mounts frames with a `HostApi` whose `proxy` posts to the share route and whose storage lives in memory; links still go through the open-link dialog. With `blur`, the frame's boot message asks the SDK to blur `[data-dash-private]`.

### 5.9 TV mode (FR-18, OQ-104)

Web only; no api change. `/tv/<canvasId>` (session required, outside the sidebar shell) and `/v/<token>?tv=1` (a read-only link) render `TvShell` around `TvBoard`. `fitCanvas` (`features/tv/fit.ts`) lays panes out as on the canvas and scales the board to fill the screen, down or up, centred (OQ-116, screen 8): a board by `min(4, width ratio, height ratio)`; a dashboard by `min(max(1, width / 960), height ratio)`, its cells widening or narrowing by the inverse of the scale so it still fills the width (enlarged, it is laid out no narrower than 960 px). Frames get their unscaled size (`frameSize`), so panes draw as usual and the browser scales them. `TvShell` holds a Screen Wake Lock while visible (asked again on `visibilitychange`), offers the Fullscreen API, hides its controls (a dark pill at the bottom centre, with a Night background kept in localStorage) and the pointer after 3 s idle, shows a corner note while `navigator.onLine` is false, and reloads the page every 6 hours and on `online`, each time only once `/api/healthz` answers (otherwise it asks again a minute later), and the owner's TV page shows a load error inside the shell and retries it every minute (LR-79). A stopped pane remounts after 60 s (`useAutoReload`).

### 5.10 Alerts from panes (FR-19, OQ-105, SEC-30)

- **Frame → host.** RPC `alert` with `AlertParamsSchema` (title one line ≤ 80, body ≤ 300 without control characters but line breaks, key ≤ 64). `FrameHost` answers `{sent: false}` from the preview (and logs it), `FORBIDDEN` if the `HostApi` has no `alert` (a read-only link's), and otherwise passes it on, at most `ALERTS.perMinutePerFrame` (5) a minute per frame.
- **App.** `createHostApi`'s `alert` posts `POST /v1/alerts {instanceId, title, body?, key?}` (session, CSRF) and, if it was sent, shows a `Notification` when allowed and the window isn't focused.
- **Api (`AlertsService`).** The placement must be the user's (404) and not a Marketplace copy (403). Then `rl:alert:{instanceId}` (10 an hour, 429 past it), then, with a key, `SET alert:key:{instanceId}:{sha256(key)} NX EX 1800` (a repeat answers `{sent: false}`; without Redis, 429). The alert is stored (`alerts`: user, placement, canvas, the pane's and canvas's names at the time, title, body; migration 0011) and the answer is `{sent: true}`. `GET /v1/alerts` lists the latest 50. The cleanup job deletes alerts after 90 days; account deletion removes them and their Redis keys.
- **No email or message from Dotpane** (owner, 2026-11-19). For one release the api keeps what the version before had, so the old api and tabs opened before a deploy keep working while it switches over (OQ-105): the columns `alerts.emailed` and `users.alerts_by_email` stay, unused; responses still carry `emailed` and `email`, always false (the web app ignores them and the pane gets only `sent`); and `PATCH /v1/alerts/settings` answers the list and changes nothing. All of it goes in the release after. A pane reaches the user's own channel with `dash.fetch` and a secret slot (template `notify`: ntfy topic in the path, Slack `Bearer` and Discord `Bot` tokens in a header). A secret in a URL path is percent-encoded whole (§8.2 step 9), so webhook addresses whose secret part has `/` (Slack and Discord incoming webhooks) don't fit a placeholder; their bot tokens do.
- **New alerts (OQ-116, screen 18, migration 0026).** GET `/alerts/seen` → `{seenAt, newCount, pictures: [{alertId, gallerySlug}]}`: when the user last opened their alerts (`users.alerts_seen_at`), how many came since, and for the latest 50 the Gallery pane each came from where its placement still exists. POST `/alerts/seen` answers the same, as things stood, and sets `alerts_seen_at` to the database's `now()`, the clock that stamps `alerts.created_at`. The web app posts it when Settings → Alerts opens.

### 5.11 Sharing with people (FR-20, OQ-107, SEC-31)

- **Tables** (migration 0012, additive): `share_groups` (owner, name unique per owner), `share_group_members` (group, lowercased address), `people_shares` (one per canvas: `keys` `owner`|`viewer`, `blur`), `people_share_groups` and `people_share_emails` (its audience), `share_viewers` (one per signed-in viewer of a people share or of a link on viewers' own keys: `approved_hosts`, `opened_at`, `left_at`), `share_viewer_keys` (viewer, slot, the viewer's own secret). `canvas_shares` gains `keys` (default `owner`); a new link keeps the old one's choice.
- **Owner routes** (session): `GET/POST /v1/groups`, `PATCH/DELETE /v1/groups/:id`, `GET /v1/groups/canvases` (OQ-116: the canvases each of the owner's groups sees, `{groups: [{groupId, canvases: [{id, name}]}]}`; an answer of its own, so the groups answer keeps its shape); `GET/PUT/DELETE /v1/canvases/:id/people {keys, blur, groupIds, emails}`; `GET/PUT /v1/canvases/:id/share/keys {keys}`. Making or changing needs Max (403 `FORBIDDEN` below), within `SHARING`'s limits (409 `LIMIT_REACHED`); deleting works on any plan. The owner's own address is refused. Removing someone from a share deletes their viewer row and keys for it.
- **Email.** Each address a write newly reaches (`PUT …/people`, or a group change for every share using it) gets `canvasSharedEmail` with `APP_ORIGIN/s/<shareId>`, queued and sent one at a time 600 ms apart, at most `SHARING.emailsPerDay` (200) per owner a day (`rl:share-mail:{ownerId}`). Best effort; the viewer finds the share at sign-in anyway. LR-41: the subject is always "A canvas was shared with you on Dotpane"; the canvas's name appears in the body, quoted, with control characters and line breaks removed and cut to 80 characters; the email ends with how to stop further invitations (write to support@).
- **Who may open it.** A people share opens for a signed-in user whose address its emails or its groups' members name, who isn't its owner and hasn't left; a link share (keys `viewer`) for a user who joined it with its token (`POST /v1/shares/:token/join`, session). Anything else is 404. `maySignUp` lets an address any people share names make an account while sign-up is invite-only.
- **Viewer routes** (session): `GET /v1/shared/needs` (OQ-116: for each share in the list, whether it waits for the viewer's keys: on viewers' own keys, not paused, with a slot without a key of theirs or a host they haven't approved; an answer of its own; reading it opens nothing), `GET /v1/shared` (each share: kind, canvas name, the owner's address for people shares and null for links, keys, new, paused), `GET /v1/shared/:id` (`ViewerCanvasSchema`: `SharedCanvasSchema` as for links; on viewers' own keys also each slot with its hosts, panes and the viewer's secret id, every host in the shown panes' `network`, the hosts not yet approved, and `keysReady`), `GET /v1/shared/:id/instances/:instanceId/runtime` (the owner's runtime with `boundSlots` replaced by the viewer's), `POST /v1/shared/:id/proxy`, `PUT /v1/shared/:id/keys {keys, hosts}` (secrets must be the viewer's, slots the canvas's), `POST /v1/shared/:id/leave`. The public `GET /v1/shares/:token/keys` says whose keys a working link uses; the other public link routes answer 404 for a link on viewers' own keys.
- **Paused.** The owner's plan is read on every request: a people share needs Max or Ultra, a link Pro or up. Paused, the canvas answer has `paused: true` and no canvas, and runtime and proxy are 404.
- **Calls on the owner's keys** run `ProxyService.proxy(owner, …, {share: true})` exactly as a link's (§5.8), with `rl:share-calls:{shareId}` (240 a minute); an exhausted quota says it is the owner's.
- **Calls on the viewer's own keys** run `ProxyService.proxy(viewer, …, {borrowed: {ownerId, keys, approvedHosts}})`: steps 1–2 take the owner's placement and effective manifest with the slots bound to the viewer's chosen secrets; the method must be GET or HEAD and every host in the manifest's `network` must be in the viewer's approved hosts, else 403 `FORBIDDEN` before step 3. LR-40: before that, every host any pane of the canvas can reach must be approved (panes pass data to each other, so the canvas counts, not only the pane asking), and the same check guards the pane's runtime route, so a frame is never given a host the viewer didn't see. Everything after is the viewer's: their secrets (step 6 looks them up by the viewer's id, so another user's secret id is not bound), DEK, limits, quota, cache key, usage and logs. A borrowed call never records a call for links to repeat. In the browser the viewer's frame still connects directly only to its manifest's hosts (SEC-27), which the viewer approved.
- **Web.** Share dialog tabs Picture, People and Link; Settings → People and groups at `/account/groups`; the sidebar's Shared with you and `/shared`; a shared canvas at `/s/<id>` (and `?tv=1`), with a HostApi like a link's whose proxy posts to `/v1/shared/:id/proxy`, and the Add your keys panel on viewers' own keys. `/v/<token>` asks `…/keys` first; on viewers' own keys it joins (signed in) and goes to `/s/<id>`, or asks the visitor to sign in.

### 5.12 The public canvas (FR-21, OQ-145, SEC-35)

One promotion pane for each account on a canvas anyone can open, every one on a wall in an order drawn each day (OQ-160). `apps/api/src/wall`, `packages/shared/src/wall.ts` (sizes, categories, the draw, the DTOs), `packages/db/src/repositories/wall.ts`, the `wall` CLI.

- **Data.** `wall_panes`, one row an account. The plain columns are what the owner is editing. `pending` is the version sent and waiting (a `WallSnapshot`: name, by, tagline, link, categories, html, css, js); `live` is the one approved. Public reads go through one predicate: `live` is set, `removed_at` is null and the owner is not switched off (LR-01). `size_plan` is the owner's plan when they last sent, refreshed at each draw.
- **The owner (session).** GET `/wall/mine` → `{plan, size, drawnToday, entry | null}` (`WallMineSchema`: `drawnToday` is how many panes are on the wall (every public pane, OQ-160), counted as the public route counts them, for the side menu's line (FR-21.14); the menu reads this route, once in five minutes, and never the public ones, which are limited per address; then the details, `state` draft / pending / public / rejected / removed, `isPublic`, `onWallToday` (in today's first rows: the first page of the order), `note`, `sentAt`, `publicSince`). PUT `/wall/mine` `{paneId, name, by, tagline, link, categories}` saves the draft (404 for a pane that is not the user's). POST `/wall/mine/send` freezes the pane's latest saved version into `pending`: 409 `VALIDATION_FAILED` when there is no entry, the pane is gone, it is a Gallery or Marketplace copy, it has no saved version, or its manifest names a host or a key; `rl:wall:send:{userId}` 10 a day. POST `/wall/mine/withdraw` clears `pending`. DELETE `/wall/mine` removes the entry.
- **Anyone (no session, `@Public`).** GET `/wall` → today's first rows (`WallTodaySchema`: `day`, `nextDrawAt`, `panes` the first page of the order, `placements` and `rows` for those of them that fit 12 × 6 cells (`packWall`), for the site's window and the picture, `total`, `counts` by category). GET `/wall/panes?category=&q=&page=` → a page of 24 cards in the day's order (`order by md5(id || day)`), `q` matched in the name, who it is by and the line, with `%` and `_` as plain characters. GET `/wall/panes/:id` → one card. GET `/wall/panes/:id/code` → `{html, css, js}` of `live`. POST `/wall/panes/:id/report` `{reason}` → 204. A card is `{id, name, by, tagline, link, categories, w, h, onWall}` (`onWall`: in today's first rows): never the owner's id or address, never the source pane's id, never code. Limits per address: `rl:wall:{ip}` 120 reads a minute, `rl:wall:code:{ip}` 240, `rl:wall:report:{ip}` 5 an hour.
- **The order and the wall (OQ-160).** The day's order is `md5(id || day)`, the list's, the same for everyone all day; a pane approved during the day is in it at once. The first read of a day also reads every public pane's size from its owner's plan and keeps a row in `wall_draws` (insert, on conflict do nothing: two first visitors read once; `placements` is empty). `packWall(items, cols, maxRows?)` in `packages/shared` places panes in order at the first free place reading left to right, top to bottom; a pane wider than `cols` is drawn at `cols` with its shape kept and takes the rows its scaled height needs; with `maxRows`, a pane that does not fit is left out and the next is tried. `wallInvites(placements, cols, rows)` gives the free 2 × 2 places.
- **Gallery panes on a young wall (OQ-161).** `apps/api/src/wall/wall-gallery.ts`: `WALL_GALLERY`, 18 Gallery slugs; at start each must exist, be for every plan, not a teaching example, and declare no hosts and no keys (`wallGalleryRefusal`), or the api doesn't start. GET `/wall/gallery` (public, `rl:wall:{ip}`) → `{day, panes: [{slug, name, summary, w, h, props}]}` (`WallGallerySchema`; `w`, `h` the Gallery size, `props` the manifest's defaults) in the day's order `sha256(slug || day)`; GET `/wall/gallery/:slug/code` (public, `rl:wall:code:{ip}`) → `{html, css, js}` for a listed slug, 404 for any other; nothing is counted. While the wall invites (fewer than 20 public panes, every page read), the web reads the list and `fillWall(placements, cols, minRows, extras, grow)` gives the first free 2 × 2 place (within the wall, at least `WALL.inviteRows` tall) to the invitation, then places each Gallery pane in order at the first place it fits: the first `grow` (`WALL.youngWallPanes` 12 minus the public panes) anywhere, below the wall if need be, the rest only within the rows the wall then has; one wider than `cols` is drawn at `cols`; one that fits nowhere is left out. Every 2 × 2 place still free is another invitation (a drawing; only the first is a link). It returns the wall's rows. Until the list is read, or if it fails, every free place invites. A Gallery pane runs in `WallPane` as a public pane does (no hosts, `links="never"`, the wall's transport, storage in the tab, SEC-35), with instance id `gallery:<slug>` and its default props; its bar says "From the Gallery" and links to `/gallery/<slug>`.
- **The desk.** `node apps/api/dist/cli/wall.js pending | show <id> [folder] | approve <id> | reject <id> <note> | remove <id> <note> | reports | redraw`. `show` prints the version as JSON with control characters escaped (as `market show`) and, with a folder, writes one HTML page that runs the pane in a `sandbox="allow-scripts"` frame under `default-src 'none'`. `approve` moves `pending` to `live` and clears a take-down; `reject` clears `pending` and keeps `live`; `remove` sets `removed_at`. Each writes `wall.approve`, `wall.reject` or `wall.remove` to the audit log. `redraw` deletes today's row of `wall_draws`, so the next read takes the plans' sizes again.
- **Web.** `/wall` is public (`PUBLIC_PAGES`); `/wall/mine` needs a session and is "Public canvas" in the side menu. A pane runs in the same sandboxed frame as every pane (§6), mounted with no hosts (so `connect-src 'none'` and pictures from `data:` and `blob:` only, SEC-32's `declared`), `links="never"` (its `dash.openLink` is answered false with no dialog), and a transport whose `proxy` always rejects with `FORBIDDEN`, has no `alert`, and keeps `dash.storage` in the tab's memory. It is drawn at its own size in px (`wallPx`) and scaled with CSS. The wall reads the order from GET `/wall/panes` a page at a time (the next when its foot comes within 600 px of the screen), takes as many columns as its width holds (2 to 24), and packs them with `packWall`; a pane's frame is mounted when it comes within 400 px of the screen and removed when it goes further than 1200 px away, except the panes of the first rows, which stay once started (the picture is made from them). Its code is fetched once a page view. Cards in the list mount their frame only when they come on screen. The picture (FR-21.9) is composed on a canvas from each frame's own snapshot (FR-16.2's `FrameHost.snapshot`); a pane out of focus is drawn very small and stretched back, which blurs it in every browser.
- **Counts (FR-21.10).** `wall_stats (wall_pane_id, day, views, opens, clicks)`, one row a pane a UTC day (migration 0028). Each answer of the code route adds one to `views` (a count that fails does not fail the answer). POST `/wall/panes/:id/hit` `{kind: 'open' | 'click'}` → 204, no session, `rl:wall:hit:{ip}` 60 a minute, 404 for a pane that is not public; the web app sends `open` when a pane's dialog opens and `click` when its link is followed. GET `/wall/mine` carries `stats: {today, week}`, each `{shown, opened, clicks}`, the week being the last seven days with today. No address, visitor or time of day is kept.
- **Emails (FR-21.11).** `wallDecisionEmail` (`apps/api/src/mail/mailer.ts`): approved, sent back, taken down. The subject is Dotpane's words only; the pane's name and the operator's note are in the body, the name cleaned as LR-41 has it, both escaped in the HTML part. The `wall` command sends it where the api's settings are in its environment (as with `railway run --service api`); with no mailer, or one that fails, the decision is made all the same and the desk says the owner was not emailed.
- **Search engines (FR-21.12).** `/wall` sets `robots: index, follow` and its canonical address (`APP_ORIGIN/wall`, so `/wall?pane=…` is not listed apart); every other page of the app keeps the root layout's `noindex`. The link to an owner's site carries `rel="noopener noreferrer nofollow ugc"`.
- **The wall window (FR-21.13, OQ-147).** `/wall/window` is today's wall alone, for the public site to show inside its landing page: the header line (how many panes were drawn, when the next draw is), today's first rows at the places `placements` gives them, scaled to the frame's width (under 640 px, the phone's first two rows), and links. It exists only where `SITE_ORIGIN` is set on web (404 otherwise) and is the one page of the app sent with `frame-ancestors {SITE_ORIGIN}` (SEC-17). It is `noindex` with `/wall` as its canonical address, reads no cookie, calls only GET `/wall` and the panes' code, and has no button, form or input: every pane is mounted as on the public canvas but not interactive, under a link to `/wall?pane=<id>` with `target="_top"`, beside "See the whole wall". Its frames ask usercontent for the site above the app (`frameUrlFor(…, 'site')` → `?pic=net&in=site`, §6.2). It posts one message to the page around it, to `SITE_ORIGIN` only and only when it is inside another page: `{type: 'dotpane:wall-window', show, height}`. `show` is true once the api counts at least `WALL_WINDOW_MIN_PANES` public panes (20 unless set), today's wall has a pane, and one of its frames has started; until then it renders nothing and asks for no pane's code, so nothing is counted as shown (FR-21.10). The site's part is `docs/SITE.md` §5.
- **An owner who is away (FR-21.15, OQ-154).** `users.last_seen_at` (migration 0029; a default of now, so an account from before counts as seen on the day of the release) is set with each new session and each time a session is extended, which `SessionService` does at most once a day. The one predicate of the public reads now also asks that the owner was seen at or after `wallActiveSince(day)`: the first moment of the day, less `WALL.inactiveDays` (90). It is asked with the day and not the time, so the answer is the same all day and a day's wall keeps its panes. The draw's candidates, the list, a card, the code, counts, hits and reports all use it. Nothing is written when a pane starts to wait, and nothing has to be undone when its owner returns: a new session moves `last_seen_at`, and the pane is public on the next read (on the wall from the next draw). An agent's token (MCP) does not count as being seen; the owner's own page is unaffected, since opening it is being seen.
- **Not built:** more than one pane an account; a redirect from `dotpane.com/wall`.

### 5.13 A pane's extended view (FR-23, OQ-157)

A pane whose manifest names `size.extended` (§7) can be opened larger on a dashboard. It is a way of looking at a placed pane: the layout, the pane's version and what it may reach are untouched.

- **Data.** `canvases.extended_opens` (`hover`, `button`, `off`; a canvas starts on `hover`) and `instances.extended_off` (migration 0030). Read and set through the view routes (§5.2), never through the canvas's or the instance's own answers.
- **Who is told.** The owner (session), a read-only link's viewer (the token) and a viewer a canvas is shared with (their session, while the share runs) get the same answer: how extended views open and the ids of the placements they are off for. Those ids are already in the canvas's answer; nothing else is said.
- **Web.** `features/canvas/extended.tsx` (`useExtended`), used by a pane's card on a dashboard (`PaneCard`) and on a shared canvas (`SharedPaneCard`). The card leaves its cell box and grows, in place, to `extended` cells at the canvas's cell size, held to the part of the canvas on screen (the element marked `data-extended-bounds`): right and down from its own corner where that fits, left or up where it does not. The frame is the same element, so the pane keeps running; `FrameHost.resize` tells it its new size with `extended: true`, and its own size again when it closes. Timings are `EXTENDED` in `packages/shared`: 400 ms of rest before it opens, 250 ms of grace before it closes.
- **What opens it.** Only the user's pointer or key on the app's own card and buttons (SEC-06, SEC-09 unchanged): the frame protocol has no message by which a pane opens, pins or moves itself, and `extended` travels host → frame only. The buttons (corner, pin, close, six dots) are the app's, drawn over the frame.
- **Where there is none.** Edit mode, TV mode, a board, a pane that is not running, one with a newer version waiting, and a canvas or placement whose setting is off.

### 5.14 The operator desk (FR-24, SEC-36, OQ-158)

The public canvas's and the Marketplace's review in a page (`/desk`), for operators only. `apps/api/src/desk`, `packages/shared/src/desk.ts`, `packages/crypto/src/totp.ts`, `apps/web/src/features/desk`. No new table: the desk reads and decides through the functions the `wall` and `market` commands use, and the commands stay.

- **The list.** `OPERATORS` (§14) is parsed at start into address → secret (`parseOperators`); with none, every desk route answers 404. It is never stored and no route writes it. `operator new <address> <file>` makes a secret (160 bits, base32) and writes it, the `otpauth://` line and the pair for `OPERATORS` to a file only its owner reads; it prints none of them.
- **Getting in.** Every route needs a session, as any route that is not public. Then: an address that is not on the list gets 404 (`notFound()`, the answer for anything that isn't there). `GET /desk` tells an operator whether the desk is open in this session. `POST /desk/unlock {code}` checks a one-time code (RFC 6238: HMAC-SHA1, 30 s, 6 digits, one step either side; every candidate compared in constant time). Tries are counted before the code is read, five in 15 minutes for each operator (`rl:desk:<userId>`); a step that opened the desk is remembered for two minutes (`desk:step:<userId>:<step>`), so a code works once. A right code sets `desk:unlock:<sessionId>` in Redis for 30 minutes: the desk is open for that session only, and a sign-out ends it with the session. `POST /desk/lock` removes it. Every other route answers 404 unless that key is there.
- **What is written down.** `desk.unlock` and `desk.refused` in the audit log, with the operator and the address the request came from; each decision under the action the command writes (`wall.approve`, `wall.reject`, `wall.remove`, `listing.approve`, `listing.remove`, `seller.block`), with the operator as its user and `by: 'desk'`. An unlock is also emailed to the operator (`deskOpenedEmail`), without the code.
- **Routes** (under `/desk`, shapes in `packages/shared/src/desk.ts`): `wall`, `wall/:id`, `wall/:id/approve`, `wall/:id/reject {note}`, `wall/:id/remove {note}`, `wall/redraw`; `market`, `market/:id/versions/:number` (with the approved version to compare, and the version's pictures as base64), `market/:id/approve {version}`, `market/:id/remove`, `market/:id/block`; `reports`; `log`. An owner's or a seller's address is sent masked.
- **The page.** `app/desk/page.tsx` asks the api, with the request's own cookie, whether the session is an operator's, and gives anyone else the app's missing page with its 404 before any of the desk is sent; it is `noindex` and linked from nowhere. `DeskView` shows the unlock form or the desk. A version runs in the frame every pane runs in, through the public canvas's refusing transport and with no hosts (`WallPane` with the code given), so it can call nothing: a Marketplace pane is seen as it is with no key. Code is shown as text, each hidden character written out (`showHidden`), and compared with the earlier version line by line in the browser (`lineDiff`).
- **What an unauthenticated caller learns.** A call to `/v1/desk` without a session is refused with 401, as every route that needs one is, while a route that does not exist answers 404: so the api does show that the route is there. It shows nothing else, and the page shows nothing at all (the app sends anyone not signed in to sign in, whatever the address).

## 6. Pane runtime

### 6.1 The iframe (created by `FrameHost`)

```html
<iframe
  src="{USERCONTENT_ORIGIN}/runtime/v1/frame.html"
  sandbox="allow-scripts"
  allow=""
  referrerpolicy="no-referrer"
  loading="lazy"
  title="{pane name}">
</iframe>
```

- `sandbox` is **exactly** `allow-scripts` (SEC-06). Never `allow-same-origin`, `allow-top-navigation*`, `allow-popups`, `allow-forms`, `allow-modals`, `allow-downloads`.
- The frame therefore has an opaque origin (`null`): no cookies, no localStorage, no access to the parent or other frames.

### 6.2 usercontent responses (SEC-07)

For `frame.html` and `sdk.js`:

```
Content-Security-Policy:
  default-src 'none';
  script-src {USERCONTENT_ORIGIN} 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net;
  style-src 'unsafe-inline' https://fonts.googleapis.com;
  font-src https://fonts.gstatic.com data:;
  img-src data: blob: https:;
  media-src data: blob:;
  connect-src 'none';
  frame-src 'none'; worker-src 'none'; child-src 'none';
  form-action 'none'; base-uri 'none'; object-src 'none';
  frame-ancestors {APP_ORIGIN}
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cross-Origin-Resource-Policy: cross-origin
Cache-Control: public, max-age=31536000, immutable   (paths are versioned: /runtime/v1/)
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()
```

- `'unsafe-inline'` and `'unsafe-eval'` are acceptable here only because the frame is the untrusted zone: it holds no secret and no privilege, and its network is none or only its pane's declared hosts.
- **Direct calls (SEC-27, OQ-95).** `frame.html?net=<host>,<host>` (the pane's manifest `network`, added by the web app with `frameUrlFor`) gets `connect-src https://<host> …` instead of `'none'`; nothing else in the headers changes, and `sdk.js` refuses it (400, like any query on `sdk.js`). usercontent checks every entry with the manifest's own host rules (no IPs, no internal or reserved names, at most one leading `*.` label not covering a public suffix, at most 20) and answers 400 for anything else, including a repeated `net`. A pane that navigates its frame to another `net` gets no code (the host stops a frame on its second load, OQ-07). In the frame, the SDK sends a `dash.fetch` straight with the browser's own `fetch` (taken before pane code runs: `credentials: 'omit'`, `mode: 'cors'`, `referrerPolicy: 'no-referrer'`, 10 s, ≤ 2 MB) only for a GET with no `{{secrets.…}}` in the URL or headers to a matching https host; otherwise, or when that fails or answers 429, through the proxy. A CSP wildcard host also matches deeper subdomains than the manifest's one label: still the declared registrable domain.
- **Pictures (SEC-32, OQ-111).** `frame.html?pic=net` gets `img-src data: blob: https://<host> …` with the hosts of `net`, or `img-src data: blob:` when there are none, instead of `img-src data: blob: https:`. `pic` takes only the value `net`, once; anything else is 400, and so is any other query parameter on `frame.html` (LR-55). The api decides which frames (`picturesFor` in `packages/shared`): `declared` for a pane whose code someone else wrote, which is a Marketplace copy (`panes.listing_version` is set; it stays set when the listing's row goes) or a pane that came from a file or from an AI agent (`panes.imported`, set on import, by an agent's `create_pane` and `update_pane` (LR-62), and never cleared, so an export and a second import don't undo it), and for every pane on a canvas shared on the viewer's own keys (§5.11). `any` for the user's own panes and for Gallery copies. The web app asks with `?frame=1` (§5.2) and hands the answer to `frameUrlFor`; it has no default, so each place that mounts a frame (a canvas, the editor's preview, a shared canvas) passes what the api said. Without `?frame=1` the api answers the shape from before, so the web app of an earlier release keeps working, on the open policy it always had (OQ-106).
- **The runtime's id holds its header rules (LR-55).** The id in `/runtime/v1/<id>/` is SHA-256 over `frame.html`, `sdk.js` and, from version 2, `header-rules:<RUNTIME_HEADER_RULES>` (`packages/shared`), 16 hex digits. Answers are kept by browsers for a year, so a change to the header rules (as SEC-32's `pic`) must give new addresses: a browser that asked for `frame.html?…&pic=net` while the old server still answered would otherwise keep the open rule for that pane for a year. Bump `RUNTIME_HEADER_RULES` with every change to what usercontent sends for a runtime file. A kept previous build (`pnpm runtime:keep-live`) stores the rules it was served under in `previous-runtime/header-rules`; without the file it is 1, the id of the files alone. Unknown query parameters are refused, so no future rule can meet an address an older server already answered.
- **Scripts for someone else's code (LR-13, OQ-114, header rules 3).** The same `pic=net` frames also get `script-src {USERCONTENT_ORIGIN} 'unsafe-eval'`: no `'unsafe-inline'` and no jsDelivr. Then no inline script, event handler attribute or `javascript:` URL runs in the frame, nor in any child frame it makes: an `srcdoc` or `about:blank` child inherits the policy and, under `sandbox="allow-scripts"`, has its own opaque origin, so the frame can't reach into its realm either. The SDK (`packages/sdk/src/runtime/strict.ts`) reads `pic=net` from its own URL, deletes `RTCPeerConnection` (and its prefixed names) before any pane code runs, refuses to start in a nested frame (any pane, so `sdk.js` loaded into a child runs nothing; the one frame two deep that does start is a public-canvas frame the app placed in its wall window under the public site, see "Under the public site" below), and runs the pane's JS through indirect `eval` as the body of an async function in strict mode: top-level `await` works, `import`/`export` don't. That closes WebRTC, the one route §19 found no policy for, for these frames; the user's own panes and Gallery copies keep the open rule. The Chart template loads Chart.js from usercontent's fixed `/vendor/chart.js@4.6.1/chart.umd.min.js` (`CHART_JS_PATH`), so it works in either kind of frame. A build keeps the header rules it was served under (`previous-runtime/header-rules`), so the build before this one still gets its open `script-src` and its inline-script SDK keeps working until those tabs reload. Measured in Chromium, Firefox and WebKit by TC-HP-018.
- Why not every pane: `img-src https:` was accepted "because every pane is written by its own user". That stopped being true with the Marketplace (FR-15) and with canvases on viewers' own keys (FR-20.5). It stays for the user's own code and for Dotpane's: 61 of the 836 Gallery panes show pictures from hosts their manifests don't list (flags, posters, avatars, a photo frame with the user's own addresses), and holding them to `network` would break them. Tightening those too needs each such pane to declare its picture hosts first.
- **Under the public site (OQ-147).** `frame.html?pic=net&in=site`, with no `net`, gets `frame-ancestors {APP_ORIGIN} {SITE_ORIGIN}` instead of `frame-ancestors {APP_ORIGIN}`; nothing else in the headers changes. A browser holds every page above a frame to `frame-ancestors`, not only the nearest, so without it no pane would run in the app's wall window while the site shows that page inside its own (§5.12). It is answered only for the public canvas's kind of frame: no hosts (`connect-src 'none'`), pictures from `data:` and `blob:` only, the strict scripts of header rules 3 (so never for a kept build served under older rules). The runtime's own guard follows (`isNested` in `packages/sdk/src/runtime/strict.ts`): `sdk.js` starts in a frame that is directly under the top page, as before, or in one with exactly one page between it and the top when its own address is an http(s) one with `pic=net&in=site`. A pane's own child frame is never that: a pane's policy lets it frame no address (`frame-src 'none'`), only `about:` documents, and under the site a pane's child is one page further down. Such a frame is strict, so WebRTC is gone before any code runs in it (LR-13). The runtime's files change with this, so its id does (the release keeps the build before it, OQ-106). `in` takes only the value `site`, once; with hosts, without `pic=net`, on `sdk.js`, or where `SITE_ORIGIN` is not set, the answer is 400 and not kept, so no browser holds for a year an answer that leaves the site out. Every address the app used before is answered as before, with or without a site named, so `RUNTIME_HEADER_RULES` stays 3: since LR-55 an older server refused `in`, and none ever answered it. In production `SITE_ORIGIN` must be https and a different registrable domain from `USERCONTENT_ORIGIN`.
- Production boot guard: usercontent refuses to start if `USERCONTENT_ORIGIN` shares a registrable domain (eTLD+1, via `tldts`) with `APP_ORIGIN` (SEC-08).
- **The build before (OQ-106).** usercontent also serves the runtime production web named before this release, kept byte for byte in `apps/usercontent/previous-runtime/` (`pnpm runtime:keep-live`), with the same headers. Its id is recomputed from the two files at boot. Every other id is 404. web names its runtime at build time, and a deploy switches usercontent over minutes before web, while tabs opened earlier keep the old web app until they reload. Without the kept build, panes would fail to load for both. `pnpm deploy:prod` refuses to change the runtime unless usercontent keeps the one live web names, or `--drop-old-runtime` is passed, for a security fix in the SDK that must not stay served.

### 6.3 Boot sequence

1. `FrameHost.mount` creates the iframe and a `MessageChannel`.
2. On iframe `load`, the host posts `{type: 'dp:init', protocol: 1}` with `port2` transferred, using `targetOrigin: '*'` (opaque origin). **Only the port and non-secret data are ever sent this way.**
3. `sdk.js` (loaded by `frame.html`) accepts the **first** `dp:init` message whose `event.source === window.parent`, takes the port, and ignores all later `message` events on `window`.
4. The host sends `boot` over the port: `{html, css, js, props, theme, size: {cols, rows, width, height, extended?}, visible, limits: {minRefreshSeconds}}`. The limits come from `GET /me`.
5. The runtime injects CSS into a `<style>`, sets the HTML into `#pane-root`, applies theme CSS variables on `:root`, then runs the JS as `<script type="module">` (text content). It then replies `ready`.
6. Uncaught errors and unhandled rejections are sent as `error` messages; the host shows the error overlay (FR-06.4).
7. **Forms (OQ-97).** Without `allow-forms` (SEC-06) browsers stop a form's submission before they fire `submit`, so a pane's submit listener would never run. Before the pane's code runs, the runtime takes over that step: after a submit button's click (Enter in a field becomes that click), Enter in a form with one field and no submit button, or `form.requestSubmit()`, it runs the form's constraint checks (unless `novalidate`/`formnovalidate`) and dispatches a cancelable `submit` with its `submitter`, unless the browser fired one itself. Nothing navigates: the sandbox and `form-action 'none'` still block the submission.

The host validates that every incoming port message matches the `FrameMessage` schema (SEC-09), and drops and logs anything else. LR-56: a frame whose messages the host refuses more than 100 times in a minute (`FRAME.refusalsPerMinute`) is stopped like one that navigates away, and the app shows "This pane stopped: the pane kept sending messages the app refused" with Reload.

### 6.4 Frame RPC protocol (`packages/shared/src/frame-protocol.ts`)

Requests from the frame carry `{id: number, method, params}`; the host replies `{id, ok: true, result}` or `{id, ok: false, error: {code, message}}`.

| Method (frame → host) | Params | Host behaviour |
| --- | --- | --- |
| `fetch` | `{url, method, headers: [string,string][], body?: string, bodyEncoding?: 'text'\|'base64', cache?: number}` | Validates the shape, enforces ≤ 10 in flight and ≤ 60/min per frame, then calls `POST /api/v1/proxy` with `{context: {type:'instance', instanceId}}` or `{context: {type:'preview', paneId}}`. |
| `storage.get` / `storage.set` / `storage.remove` / `storage.keys` | `{key, value?}` | Calls the storage API. Preview mode uses an in-memory store that is discarded. At most 10 calls per frame are in flight; up to 200 more wait their turn, and past that a call is `RATE_LIMITED` (OQ-74, LR-88). LR-88: after a `get` of a key fails, `set` and `remove` of that key answer `STORAGE_NOT_LOADED` without calling the api until a `get` of it succeeds; after `keys()` fails, the same holds for every key not read since, until `keys()` succeeds. A failed read or save fires the host's `storage` event, and the app shows it on the pane (a pane's log is not shown on a canvas). The web host sends a storage call refused with `Retry-After` ≤ 5 s again, three times at most, as for `fetch` (LR-87). |
| `emit` | `{event: string (≤64), payload: JSON (≤16 KB)}` | Delivered to every other frame on the same canvas that subscribed. |
| `subscribe` / `unsubscribe` | `{event}` | |
| `log` | `{level: 'log'\|'warn'\|'error', args: JSON[]}` (≤ 16 KB) | Sent to the editor console; dropped on the canvas unless dev tools are open. |
| `openLink` | `{url}`: an absolute `https:` URL with a host and no credentials, ≤ 2048 characters (`LinkUrlSchema`) | FR-06.5, SEC-24. Refused (`FORBIDDEN`) unless the app's page has transient user activation (a click or key press in the pane activates it) and something listens for the host's `link` event; one request at a time and ≤ 10 a minute per frame (`RATE_LIMITED`). The web app's `PaneFrame` shows "Open this link?" with the pane's name, the host and the full URL; **Open** is an `<a target="_blank" rel="noopener noreferrer">` in the app's own page. Replies `{opened: boolean}`. |

| Event (host → frame) | Payload |
| --- | --- |
| `boot` | see 6.3 |
| `props` | new props object |
| `resize` | `{cols, rows, width, height, extended?}`. `extended: true` only while the app shows the pane in its extended view (FR-23.4); a pane can't ask for it |
| `visibility` | `{visible: boolean}` (tab hidden or pane out of viewport → false) |
| `event` | `{event, payload}` from another pane |
| `theme` | theme tokens |
| `snapshot` | `{id, scale: 1–3, hidePrivate: boolean}`: FR-16.2, OQ-100. The frame answers once with `{type: 'snapshot', id, ok: true, image: Blob}` (a PNG of its viewport at `scale`, with `data-dash-private` elements blanked and blurred when `hidePrivate`) or `{type: 'snapshot', id, ok: false}`. `FrameHost.snapshot()` keeps one request per frame, waits 5 s (`FRAME.snapshotTimeoutMs`), accepts only the reply to its own id, an `image/png` Blob of at most `FRAME.snapshotMaxBytes` (8 MB) whose header says at most 4096 × 4096 pixels; anything else rejects and the app draws the pane as a named card. |

**Zoom gestures on a board (OQ-96).** With `zoomGestures: true` in its boot message (set only for panes on a board), the runtime stops a Ctrl/⌘ + wheel event the pane didn't handle (`defaultPrevented`) and Safari's `gesturestart`/`gesturechange` at the document, and sends `{type: 'zoom', deltaY (±1000), deltaMode (0 or 1), x, y}` (a pinch's scale becomes `deltaY = -ln(ratio) / 0.0025`, the board's own factor). `FrameHost` takes it only if it enabled `zoomGestures`, at most `FRAME.zoomPerSecond` (120) a second, and only while the iframe is `:hover`ed, so a pane can't zoom the board by itself; it then dispatches a Ctrl + wheel event on the iframe at the matching page point, which bubbles to the board's own zoom handler. The sandbox (SEC-06) and the frame's CSP are unchanged.

Message size limit: 2.5 MB host → frame (proxy responses), 300 KB frame → host. A snapshot's Blob is not counted in the 300 KB (it is checked against its own cap). Larger messages are dropped with an error to the frame.

### 6.5 SDK surface (`window.dash`)

```ts
interface Dash {
  readonly props: Readonly<Record<string, unknown>>;
  onProps(cb: (props: Record<string, unknown>) => void): () => void;
  fetch(url: string, init?: {
    method?: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'HEAD';
    headers?: Record<string, string>;
    body?: string | ArrayBuffer;
    cache?: number;            // seconds, GET only, 0-3600
  }): Promise<DashResponse>;
  storage: {
    get<T = unknown>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
    keys(): Promise<string[]>;
  };
  refresh(seconds: number, fn: () => unknown | Promise<unknown>): () => void;   // returns stop()
  onResize(cb: (s: {cols: number; rows: number; width: number; height: number; extended?: boolean}) => void): () => void;
  on(event: string, cb: (payload: unknown) => void): () => void;
  emit(event: string, payload?: unknown): void;
  readonly theme: Readonly<Record<string, string>>;
  log(...args: unknown[]): void;
}
interface DashResponse {
  readonly ok: boolean; readonly status: number; readonly statusText: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly fromCache: boolean;
  text(): Promise<string>; json<T = unknown>(): Promise<T>; arrayBuffer(): Promise<ArrayBuffer>;
}
```

- `dash.fetch` rejects with `DashError {code, message}` (codes from `ErrorCode`) for proxy-level failures; upstream HTTP errors resolve normally with `ok: false`.
- `dash.refresh` clamps `seconds` to `≥ MIN_REFRESH_SECONDS` (default 15; a pacing aid in the frame, not a server limit: the proxy enforces calls a minute, in flight and a month, OQ-114), skips overlapping runs, pauses on `visibility:false`, runs once on becoming visible if a run was missed.
- Theme tokens are exposed as CSS variables in the frame: `--dash-bg`, `--dash-surface`, `--dash-text`, `--dash-muted`, `--dash-border`, `--dash-accent`, `--dash-radius`, `--dash-font`. They are the app's own tokens as the page has them when the frame is mounted, light or dark (FR-22), and `FrameHost.setTheme` sends them again whenever `<html data-theme>` changes (`watchDark` in `apps/web/src/lib/theme.ts`), so a running pane follows the switch.
- `packages/sdk` also emits `dash.d.ts`, which the editor loads into Monaco for autocomplete.

## 7. Manifest (`ManifestSchema`)

```json
{
  "name": "GitHub PR Board",
  "description": "Open pull requests for my repos",
  "size": { "default": [4, 6], "min": [3, 4], "max": [8, 12] },
  "props": {
    "repos": { "type": "string[]", "label": "Repositories", "default": ["owner/repo"] },
    "refreshSeconds": { "type": "number", "label": "Refresh every (s)", "default": 60, "min": 15, "max": 3600 },
    "showDrafts": { "type": "boolean", "label": "Show drafts", "default": false },
    "sort": { "type": "select", "label": "Sort", "options": ["newest", "oldest"], "default": "newest" }
  },
  "secrets": {
    "GITHUB_TOKEN": { "label": "GitHub token", "hosts": ["api.github.com"], "required": true }
  },
  "network": ["api.github.com"]
}
```

Rules:
- `size` values are integers; `min ≤ default ≤ max`; `max.w ≤ 24`; `max.h ≤ 40`.
- `size.extended` (optional, FR-23.1): the size of the pane's extended view, in cells: at least `default` each way and larger one way, at most 24 × 40. It is not held to `max`, which is how far a user may stretch the pane on the grid. Left out, the pane has no extended view.
- `card` (optional, OQ-116): `false` means the app draws nothing behind the pane on a canvas (no white card, round corners or shadow), so the pane's own background and corners are all there is. Left out or `true`, the pane sits on the card. The schema never fills it in, so an api answer for a pane that doesn't use it is unchanged. It only changes what the host page draws around the frame: the sandbox, the frame's document and the SDK are the same either way.
- Prop types: `string`, `number`, `boolean`, `select`, `string[]`. Max 30 props.
- Secret slot names follow the secret name pattern; max 10 slots; every slot host must also appear in `network`.
- `network` entries: lowercase hostnames, optionally one leading `*.` wildcard label (`*.example.com` matches `a.example.com`, not `example.com` or `a.b.example.com`). No IPs, no ports, no paths, no `*` alone. Max 20 entries. Hosts ending in `.internal`, `.local`, `.localhost`, `.railway.internal`, `.test`, `.example`, `.invalid` are rejected.

## 8. Proxy (api, `POST /api/v1/proxy`)

### 8.1 Request

```json
{
  "context": { "type": "instance", "instanceId": "…" },
  "request": {
    "method": "GET",
    "url": "https://api.github.com/repos/{{secrets.OWNER}}/x/pulls?per_page=20",
    "headers": [["authorization", "Bearer {{secrets.GITHUB_TOKEN}}"], ["accept", "application/json"]],
    "body": null, "bodyEncoding": "text",
    "cache": 30
  }
}
```

`context` may instead be `{type: 'preview', paneId}`. This uses the pane's draft manifest (if valid) and its preview bindings.

### 8.2 Algorithm

Implementation details (status codes, what is logged and counted, cache contents): OQ-67.

1. **Authenticate** the session. **Load the context**, scoped to the user: instance → canvas → user (or the pane for preview). Not found → 404.
2. **Effective manifest:** the version the instance follows, or the draft for preview (invalid draft manifest → `VALIDATION_FAILED`).
3. **Parse the URL** with `net-guard.parseAllowedUrl`, with each placeholder temporarily replaced by a unique inert token (so braces are not percent-encoded and positions are known): scheme `https`, no userinfo, port empty or 443, hostname not an IP literal, punycode-normalised, length ≤ 2048. Fail → `PROXY_URL_INVALID`.
4. **Host check:** the hostname must match `manifest.network`. Fail → `PROXY_HOST_NOT_ALLOWED`. LR-64 (OQ-114): for a pane whose code someone else wrote (`picturesFor` = `declared`: a Marketplace copy or `panes.imported`), any method but GET and HEAD also needs the host in `panes.write_hosts` (the user's switches, `GET|PUT /panes/:id/write-hosts`, hosts from the latest version's `network` only), else 403 `FORBIDDEN`.
5. **Headers:** strip hop-by-hop and forbidden headers (`host`, `connection`, `content-length`, `transfer-encoding`, `cookie`, `proxy-*`, `forwarded`, `x-forwarded-*`, `x-real-ip`, `x-dotpane-*`). Max 30 headers, 8 KB total.
6. **Placeholders:** find `PLACEHOLDER_RE = /\{\{\s*secrets\.([A-Z][A-Z0-9_]{0,63})\s*\}\}/g` in the URL (path and query), header values, and the body when `bodyEncoding === 'text'`. For each referenced slot:
   - the slot exists in `manifest.secrets`, else `PROXY_SECRET_UNKNOWN_SLOT`;
   - the slot is bound (instance or preview bindings), else `PROXY_SECRET_NOT_BOUND`;
   - the request host matches the slot's `hosts` **and** the vault secret's `allowedHosts`, else `PROXY_SECRET_HOST_MISMATCH`;
   - LR-64 (OQ-114): the slot is in at most one header value, and in the URL or a text body only when the vault secret's `placement` is `anywhere` (default `header`; migration 0022 set `anywhere` for secrets already bound), else 403 `PROXY_SECRET_PLACEMENT`. A manifest slot's optional `in: "url" | "body"` is only a hint for the app's binding form; the Gallery's render test checks every Gallery slot sent outside a header carries it.
   **Basic credentials (FR-07.9, OQ-101):** `BASIC_PLACEHOLDER_RE = /\{\{\s*basic:([A-Z][A-Z0-9_]{0,63}):([A-Z][A-Z0-9_]{0,63})\s*\}\}/g` in a header value references both slots, and each goes through the three checks above. Anything starting `{{basic:` in the URL or a text body is refused (`VALIDATION_FAILED`); a malformed one in a header value is `PROXY_SECRET_UNKNOWN_SLOT`, like a malformed secret placeholder.
   **Google service-account tokens (FR-07.10, OQ-142, SEC-34):** `GOOGLE_PLACEHOLDER_RE = /\{\{\s*google:([A-Z][A-Z0-9_]{0,63}):([a-z][a-z0-9._-]{0,63})\s*\}\}/g` in a header value references its slot, which goes through the checks above like any other. The scope must be one of `GOOGLE_SCOPES` (`packages/shared/src/placeholders.ts`; OQ-143: `webmasters.readonly`, `playdeveloperreporting`, `devstorage.read_only`, `analytics.readonly`, `spreadsheets.readonly`, `documents.readonly`, `drive.readonly`, `calendar.readonly`, `forms.responses.readonly`, `bigquery.readonly`, `monitoring.read`, `logging.read`, `compute.readonly`; each only reads, and `cloud-platform.read-only` and `androidpublisher` are left out on purpose), else 400 `VALIDATION_FAILED` naming the list. The request's host must be a `googleapis.com` API host (`isGoogleApiHost`: one label before `googleapis.com`), else 403 `PROXY_SECRET_HOST_MISMATCH`, whatever hosts the pane and the secret allow. Anything starting `{{google:` in the URL or a text body is refused (`VALIDATION_FAILED`); a malformed one in a header value is `PROXY_SECRET_UNKNOWN_SLOT`.
   Placeholders in a binary body are not substituted. A placeholder in the URL's scheme, userinfo, host or port is rejected with `PROXY_URL_INVALID`, because substituting there would change the destination after the checks. Header **names** cannot contain placeholders.
7. **Rate limits and quota** (Redis, §13). Fail → `RATE_LIMITED` (with `Retry-After`) or `QUOTA_EXCEEDED`.
8. **Cache lookup** (GET with `cache > 0` only). Key = `sha256(userId | method | templated URL | sorted templated headers)`. Templated means placeholders, not values, so the key contains no secrets. On a hit, return the cached response (already scrubbed) with `fromCache: true`.
9. **Decrypt** the referenced secrets (§10). Substitute them; URL substitutions are percent-encoded for their position. A Basic placeholder becomes `base64(user + ":" + password)`, in the same single pass over the header value (a secret's value is never read as a placeholder); a user value containing `:` is refused (RFC 7617), and the message names the slot, never the value. The size limits (headers 64 KB, the body the plan's request size) are decided before any value goes in, with each placeholder counted as the longest a secret may be (`LIMIT_SECRET_VALUE_BYTES`, 8 KB; a Basic one as the base64 of two and a colon): whether a request fits never depends on a key's length, so pane code can't learn it by growing its body until a call fails (LR-49).
   **Google tokens (FR-07.10, SEC-34, `apps/api/src/proxy/google-token.ts`).** After decrypting, a slot whose value is a Google key file (`looksLikeGoogleKeyFile`: it names `"type": "service_account"` and a `"private_key"`) is refused if a `{{secrets.…}}` or `{{basic:…}}` placeholder would put it in (400 `VALIDATION_FAILED`): the file is never sent as it is. For each `{{google:SLOT:scope}}` the api parses the file (`parseGoogleServiceAccount` in `packages/crypto`: `type: service_account`, a `client_email`, an RSA `private_key`; else 400 `VALIDATION_FAILED`, naming the slot), signs an RFC 7523 request with it (`signJwtRs256`, RS256; `iss` the account, `scope` the full scope URL, `aud` Google's token address, one hour), and posts it **through egress** to `https://oauth2.googleapis.com/token` with `allowedHosts = ['oauth2.googleapis.com']`. The address is fixed in the code; the file's own `token_uri` is never read. The placeholder becomes the `access_token`. A token is kept in the api process's memory only (never Redis or the database), keyed by secret id, the secret's `updated_at` and the scope, until five minutes before it ends (55 minutes at most), at most 5,000 at once; calls waiting for the same token share one request. Google's refusal is 502 `PROXY_UPSTREAM_ERROR` "Google did not accept the key file for SLOT (reason)", where the reason is Google's own short code (`invalid_grant`) or the status, never its free text; it is remembered for a minute, so a refused key isn't offered again on every call. A call that fails here never reached the API, so it is logged but is not one of the month's (LR-49). For the size limits a Google placeholder counts like a secret (8 KB). The token is scrubbed in step 11 with the secrets.
10. **Sign and call egress** (§9) with `allowedHosts = manifest.network` for the egress-side re-check, `timeoutMs`, and `maxResponseBytes`.
11. **Scrub** the response (SEC-04): replace every injected secret value in the response body (text types) and header values with `[redacted]`. Each `user:password` a Basic placeholder built, and its base64, are scrubbed the same way. Match the raw value, its percent-encoded form and its base64 form. Values shorter than 8 characters are not scrubbed (too many false positives) and are flagged in the UI as weak.
12. **Cache store** (if requested and the status is 200) with the scrubbed response, TTL = `cache`. Only if its stored JSON is at most `CACHE_MAX_BYTES` (256 KB; a control byte takes six characters there), and while the account has stored under `CACHE_BYTES_PER_HOUR` (32 MB) this hour (`cache-bytes:{userId}:{hour}`); otherwise the answer is returned and not kept (LR-44).
13. **Log** to `proxy_logs` (templated URL only), increment usage counters (LR-49: only for a call handed to egress that reached the API; one refused before it was sent, or by egress before connecting — `EGRESS_UNAVAILABLE`, `PROXY_URL_INVALID`, `PROXY_HOST_NOT_ALLOWED`, `PROXY_BLOCKED_ADDRESS`, `PROXY_DNS_FAILED`, `PROXY_REQUEST_TOO_LARGE` — is logged but isn't one of the month's calls), update `secrets.last_used_at` (debounced to once a minute per secret).
14. **Respond** to the browser:

```json
{ "status": 200, "statusText": "OK", "headers": [["content-type","application/json"]],
  "body": "…", "bodyEncoding": "text", "fromCache": false, "durationMs": 182 }
```

Text bodies (content type `text/*`, `application/json`, `application/*+json`, `application/xml`, `application/javascript`) are returned as UTF-8 text; everything else as base64.

Response headers returned to the pane (allowlist): `content-type`, `content-language`, `cache-control`, `etag`, `last-modified`, `expires`, `link`, `location`, `retry-after`, `x-ratelimit-*`, `ratelimit-*`, `x-total-count`.

### 8.3 Shared answers (SEC-28, FR-07.8, OQ-95)

A request is *shareable* when it is a GET with no secret bound and no `Authorization`, `Cookie` or `Proxy-Authorization` header (`isShareable`). Its cache key is `cache:public:sha256(method, URL template, sorted headers)`, with no user in it, so only a byte-identical request ever gets its answer. For a shareable request, after the user's own limits (step 7):

1. A cached answer (`cache > 0`) is returned as a cache hit.
2. If the same shareable request is already on its way upstream in this api, it waits for that one (`#flights`) and is answered as a cache hit; if that one fails, it asks itself.
3. It counts against its host's budget (`rl:host:{host}`, all users). Past the budget, or if Redis can't answer it, the last good answer (`stale:` key), else 429 `RATE_LIMITED` with `Retry-After: 10`.
4. If egress fails with `PROXY_TIMEOUT`, `PROXY_UPSTREAM_ERROR`, `PROXY_DNS_FAILED` or `EGRESS_UNAVAILABLE`, or the API answers 429 or 5xx, the last good answer if there is one; a request's own error (a bad URL, a host not allowed) is never hidden.
5. A 200 with `cache > 0` is stored for `cache` seconds and, if ≤ 256 KB, as the last good answer for an hour.

A request with a secret keeps the user's own cache (`cache:proxy:{userId}:…`) and none of the above.

## 9. Egress (separate Railway project)

### 9.1 Contract

`POST /v1/fetch` with headers:
- `x-dotpane-ts`: unix epoch milliseconds
- `x-dotpane-nonce`: 32 hex chars (16 random bytes)
- `x-dotpane-sig`: hex `HMAC-SHA256(EGRESS_SHARED_SECRET, ts + "." + nonce + "." + sha256hex(rawBody))`
- `x-request-id`

Body (`EgressRequestSchema`):

```json
{ "requestId": "…", "method": "GET", "url": "https://api.github.com/…",
  "headers": [["authorization","Bearer ghp_…"]], "body": null,
  "allowedHosts": ["api.github.com"], "timeoutMs": 10000, "maxResponseBytes": 2097152 }
```

Response (`EgressResponseSchema`): `{status, statusText, headers, body (base64), durationMs, resolvedAddress}` or an error `{code, message}` with HTTP 4xx/5xx.

### 9.2 Verification order (reject at the first failure)

1. Content-Length ≤ 512 KB.
2. `|now − ts| ≤ 30 s`.
3. Signature valid against `EGRESS_SHARED_SECRET` or `EGRESS_SHARED_SECRET_PREVIOUS` (rotation), using a timing-safe compare.
4. Nonce not seen in the last 60 s (in-memory LRU, 50k entries; egress runs as a single replica in Phase 1).
5. Body matches the schema.

Unsigned or invalid requests → 401 with no detail, and the reason is logged.

### 9.3 Fetching (SEC-01, SEC-02)

1. Re-run `net-guard.parseAllowedUrl` and `isHostAllowed(url.host, allowedHosts)`. Egress is the authoritative check and does not trust the api.
2. Resolve **all** A and AAAA records with a `dns.promises.Resolver` (`resolve4` and `resolve6` at once, one try, 2 s), with a 2 s DNS timeout. Not `dns.lookup`: it runs getaddrinfo on libuv's shared thread pool, and a few names whose server never answers held every thread, so everyone else's calls failed (LR-43). The image sets `UV_THREADPOOL_SIZE=64` as a second line.
3. Reject if **any** address is not public (`net-guard.classifyIp`), including IPv4-mapped/compatible IPv6, NAT64 (`64:ff9b::/96`) and 6to4 (`2002::/16`) with an embedded private IPv4. Blocked ranges are listed in §11.
4. Connect **only** to the vetted address: undici `Agent` with a `connect.lookup` that returns the pre-resolved address. TLS SNI and the `Host` header remain the hostname, and certificate verification stays on. This removes the DNS-rebinding window.
5. `redirect: 'manual'`: 3xx responses are returned as-is.
6. Stream the response with a byte counter; abort at `maxResponseBytes` → `PROXY_RESPONSE_TOO_LARGE`. Total timeout = `timeoutMs` → `PROXY_TIMEOUT`.
7. Decompress gzip/br/deflate with the size limit applied **after** decompression (zip-bomb protection).
8. Outbound `User-Agent: Dotpane-Proxy/1 (+https://dotpane.com/proxy)` unless the request set one.
9. Log `{requestId, host, status, durationMs, bytes, resolvedAddress}`. Never log headers, query strings or bodies (SEC-05).

Test-only escape hatch: `EGRESS_TEST_ALLOW_HOSTS=host=address:port,…` (OQ-15) lets integration and E2E tests reach `mock-upstream` on a private address, and `EGRESS_TEST_CA_FILE` adds the test CA. They are accepted **only** when `NODE_ENV=test`; egress refuses to boot with either set in any other mode (SEC-10). Implementation details: OQ-66.

## 10. Secrets and crypto

### 10.1 Envelope encryption

- Each user has one **data key (DEK)**: 32 random bytes generated when the first secret is created.
- The DEK is wrapped by the KMS: `KeyProvider.wrap(dek) → string`, stored in `users.wrapped_dek` with `users.kms_key_id`.
- Each secret value is encrypted with AES-256-GCM: random 12-byte IV, 16-byte tag, **AAD = `dotpane:secret:v1:{userId}:{secretId}`** so ciphertext cannot be moved between rows or users.
- `hint` is computed at write time (FR-08.2). The plaintext is discarded immediately after encrypting.
- Unwrapped DEKs are cached in api memory in an LRU (max 1,000 entries, TTL 5 min) to avoid one KMS call per proxy request. The cache is cleared on secret update for that user and on account deletion.
- Account deletion: delete the user row (cascade). With `wrapped_dek` gone, any leftover ciphertext (backups) is unreadable without the KMS key **and** the DEK.

### 10.2 KeyProvider

```ts
interface KeyProvider {
  readonly keyId: string;
  wrap(plaintext: Buffer): Promise<string>;
  unwrap(wrapped: string, keyId: string): Promise<Buffer>;
  health(): Promise<boolean>;
}
```

- `InfisicalKeyProvider` (production and staging):
  - Authenticates with a machine identity (Universal Auth): `POST {INFISICAL_URL}/api/v1/auth/universal-auth/login` with `INFISICAL_CLIENT_ID` / `INFISICAL_CLIENT_SECRET`. Caches the access token until 60 s before expiry.
  - `wrap`: `POST {INFISICAL_URL}/api/v1/kms/keys/{INFISICAL_KMS_KEY_ID}/encrypt` with `{plaintext: base64}` → `ciphertext`.
  - `unwrap`: `POST …/decrypt` with `{ciphertext}` → `plaintext` (base64).
  - 3 s timeout, 2 retries with jitter on 5xx and network errors, circuit breaker (open for 10 s after 5 consecutive failures) → `KMS_UNAVAILABLE`.
- `LocalDevKeyProvider` (dev and test only): AES-256-GCM with `LOCAL_KEK` (64 hex chars). The api refuses to boot with it when `NODE_ENV=production` (SEC-10).
- **T-05 spike:** confirm that self-hosted Infisical's KMS encrypt/decrypt works without an enterprise licence. If it does not, stop and report. The fallback is an `OpenBaoTransitKeyProvider` behind the same interface.

### 10.3 Key rotation
- KMS key rotation in Infisical keeps old versions, so existing wrapped DEKs still decrypt.
- `pnpm --filter api secrets:rewrap` re-wraps every DEK with the current key (batched, idempotent). LR-66: each new wrapped value is unwrapped again and compared with the DEK before it replaces the old one (a mismatch is a failure for that user, who keeps the old value), and every run writes one `secrets.rewrap` audit row with its counts and the key id. Rotation procedure and safety: OQ-65.

## 11. Security invariants

Each one needs at least one automated test (see `docs/TESTING.md`).

| ID | Invariant |
| --- | --- |
| SEC-01 | No outbound request is made to a non-public address. Blocked IPv4: `0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.88.99.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4, 255.255.255.255/32`. Blocked IPv6: `::/128, ::1/128, ::ffff:0:0/96 (check embedded v4), ::/96 (compat), 64:ff9b::/96 and 64:ff9b:1::/48 (check embedded v4), 100::/64, 2001::/32 (Teredo), 2001:db8::/32, 2002::/16 (check embedded v4), fc00::/7, fe80::/10, fec0::/10, ff00::/8`. Implementation rule: an address is public only if ipaddr.js classifies it as `unicast`; for IPv4-mapped, NAT64 and 6to4 addresses the embedded IPv4 must also be `unicast`. The lists above are the minimum test matrix. Hostnames ending `.internal`, `.local`, `.localhost`, `.railway.internal`, plus `localhost`, are rejected before DNS. |
| SEC-02 | DNS is resolved once and the connection goes to that vetted address (no rebinding). Redirects are never followed. |
| SEC-03 | Secret values are never returned by any API, never sent to the browser, never written to logs, errors, audit meta or caches in plaintext. |
| SEC-04 | Responses passed back to panes are scrubbed of injected secret values (raw, percent-encoded, base64), and of each Basic credential built from them (`user:password` and its base64, FR-07.9). |
| SEC-05 | Egress never logs request headers, query strings or bodies. The api logs URLs only in templated form. |
| SEC-06 | Pane iframes have `sandbox="allow-scripts"` exactly, and are served only from the usercontent origin. |
| SEC-07 | usercontent responses carry the CSP and headers in §6.2. `connect-src` is `'none'`, except on a `frame.html` whose `net` names valid hosts (SEC-27). `img-src` is `data: blob: https:`, except on a `frame.html` asked for `pic=net` (SEC-32). `frame-ancestors` is the app's origin alone, except on a `frame.html` with no hosts and `pic=net` asked for `in=site` where `SITE_ORIGIN` is set, which also names that origin (owner, OQ-147). |
| SEC-08 | In production, the usercontent origin is a different registrable domain from the app origin (boot guard). |
| SEC-09 | Every message from a frame is schema-validated, size-limited and rate-limited by the host before any action. Frames cannot call endpoints other than through the RPC methods in §6.4. |
| SEC-10 | Dev/test-only switches (`LocalDevKeyProvider`, `EGRESS_TEST_ALLOW_HOSTS`, the dev mailbox route) make the service refuse to boot in production. |
| SEC-11 | Every data access is scoped to the session user. Resources of another user return 404. |
| SEC-12 | Sessions: 256-bit random tokens, only the SHA-256 stored, HttpOnly + Secure + SameSite=Lax cookie, rotated on login, deleted on logout; magic links single-use, 15 min, hashed at rest. |
| SEC-13 | State-changing requests require the CSRF conditions in §5.1. Three exceptions: Paddle's webhook requires a valid, fresh Paddle signature instead (§5.4); the MCP route requires a bearer access token and no `Origin` (SEC-21, SEC-23); OAuth's register, token and revoke routes never read the cookie and authenticate by code, verifier or refresh token (SEC-25). |
| SEC-14 | Egress accepts only correctly signed, fresh, non-replayed requests. |
| SEC-15 | A secret is injected only when slot bound + host in manifest slot hosts + host in secret `allowedHosts` + host in manifest `network`; for a `{{basic:USER:PASSWORD}}` placeholder, both slots (FR-07.9); for a `{{google:SLOT:scope}}` one, its slot (FR-07.10, with SEC-34 on top). |
| SEC-16 | Secret ciphertext is bound to its user and row by AAD; tampering or moving it fails decryption. |
| SEC-17 | The web app sends a strict CSP: `default-src 'self'; script-src 'self' 'nonce-…'; frame-src {USERCONTENT_ORIGIN}; connect-src 'self'; worker-src 'self' blob:; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` in production (Monaco runs self-hosted with blob workers), plus HSTS, nosniff, `Referrer-Policy: strict-origin-when-cross-origin`. Development may relax `connect-src` for hot reload only. One exception, by the owner's decision (OQ-147): where `SITE_ORIGIN` is set, the wall window (`/wall/window`) is sent with `frame-ancestors {SITE_ORIGIN}` in place of `'none'`, and nothing else in its policy differs; that page offers nothing that acts on an account. |
| SEC-18 | The api is not reachable from the public internet (no public domain); only web reaches it, through the rewrite on the private network. |
| SEC-19 | Rate limits and quotas apply per user on auth, proxy and storage endpoints, per user and per client IP on every other route, per API host on shared proxy calls, and per store on key checks (§13). |
| SEC-27 | A pane's frame connects directly only to the https hosts of its own manifest `network`, validated by usercontent with the manifest's host rules; a call with a `{{secrets.…}}`, `{{basic:…}}` or `{{google:…}}` placeholder is never made by the browser, it always goes through the proxy (SEC-15 unchanged). |
| SEC-28 | The proxy shares an answer between users only for a GET with no secret bound and no `Authorization`, `Cookie` or `Proxy-Authorization` header, under a key of the method, URL template and every header (no user in it), and gives a shared or last good answer only to a byte-identical request. |
| SEC-29 | A read-only link reveals only what its owner's canvas shows: the layout, pane names and the code and props of placements that aren't Marketplace copies; never the owner's identity, secret ids or values, bindings, storage or another canvas. Its token is unguessable (132-bit HMAC, checked in constant time) and stops working when replaced, ended, or its owner leaves Pro. A viewer's call goes through the proxy only as a byte-identical repeat (method, URL template, headers) of a GET the owner's own placement made, never records one, and is cached at least a minute. |
| SEC-31 | A canvas shared with people opens only for signed-in users its audience names (or who joined its link on viewers' own keys), read-only, revealing what a read-only link does plus its owner's address (people shares only). On the owner's keys a viewer's call is a link viewer's (SEC-29). On a viewer's own keys a call runs as the viewer, with only that viewer's own secrets bound to the owner's placement, GET or HEAD only, and only while every host the pane can reach is one the viewer approved; it never uses or reveals the owner's secrets and never records a call for others to repeat. Owner routes are the owner's alone (SEC-11). |
| SEC-30 | An alert from a pane is plain text within fixed lengths, comes only from the owner's own placement that isn't a Marketplace copy, never from a read-only link, is kept for that owner alone, and makes Dotpane send no email or message; per-placement and per-key limits apply. |
| SEC-32 | A pane whose code someone else wrote loads pictures only from `data:`, `blob:` and the https hosts of its manifest `network`: a Marketplace copy (also when its listing is gone), a pane that came from a file (also after it is edited, or exported and imported again), and every pane on a canvas shared on the viewer's own keys. The api decides which panes those are and says so only on `?frame=1`; the web app puts `pic=net` on the frame's URL; usercontent sets the frame's `img-src` from it and accepts no other value. No request for a picture reaches another host by any route a page has: an image, a CSS background, an SVG image, a poster, an image input or a preload. The user's own panes and Gallery copies keep `img-src https:`. WebRTC, which no browser's policy can block yet (§19), is closed for the same frames by a `script-src` without `'unsafe-inline'` and the SDK's strict mode (LR-13, §6.2). |
| SEC-33 | A file a user uploads for other people to see (a Marketplace listing's pictures) is kept only if its own bytes are exactly one still PNG or WebP within the size limits: its type is read from the bytes, never taken from the uploader, and other formats, animation, trailing bytes and damaged files are refused. It is served only as that image type, with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox` and `Cross-Origin-Resource-Policy: same-origin`, and never before the owner approved the version it belongs to. |
| SEC-34 | A Google service account's key file stored as a secret never leaves the api: a `{{secrets.…}}` or `{{basic:…}}` placeholder that would send it is refused, and the only thing made from it is a signed request sent to Google's own token address, which is fixed in the code and never read from the file. The token it buys is asked only for a scope on Dotpane's list, each of which only reads; it is injected only in a header, only under SEC-15, and only to a `googleapis.com` API host; it is kept only in the api's memory, for under an hour; and it is scrubbed from responses like a secret (SEC-04) and written to no log, cache or database (SEC-03, SEC-05). |
| SEC-35 | On the public canvas (FR-21), anyone sees only the exact version of a pane that the operator approved: never a draft, a version waiting or sent back, a pane taken down, or a switched-off account's. Only its owner's own code can be sent, and only with a manifest that names no host and no key. What goes out with it is what its owner wrote beside it: never the owner's id or address, and never the counts kept for the owner, which hold no visitor's address or identity. The pane runs in the sandboxed frame with no hosts, so it can connect nowhere and load pictures from nowhere else, and the page around it refuses its calls, its alerts and its links; the only way out is the page's own link to the approved https address, opened with no opener. The routes open to everyone are limited per address. The wall window (OQ-147) shows the same approved versions the same way, under the public site: its panes take no clicks, and it has links to the public canvas and nothing else. |
| SEC-36 | The operator desk (FR-24) answers only a session whose address is on the operator list, which is the api's own setting and never a stored row, and which has shown a one-time code from that operator's authenticator app within the last 30 minutes. A code is taken once; at most five are tried in 15 minutes. To anyone else every desk route, and the desk's page, answer as one that does not exist. The secret a code is made from is never sent, logged or shown, and every unlock, refused code and decision is written to the audit log with who made it. |
| SEC-21 | MCP access tokens: 256-bit random, only the SHA-256 stored, shown once, expiring (30 or 90 days), revocable, scoped read or build, valid only while the owner is on Max. The MCP route accepts nothing else; the session cookie is never a credential there, and a token is never a credential anywhere else. Failed checks are rate limited per IP; calls per token and per user. |
| SEC-22 | No MCP tool returns a secret value or anything derived from it (hint, length), creates or changes a secret or its allowed hosts, binds a secret, reads pane storage or deletes anything. Every tool runs as the token's owner with the web routes' validation and scoping. |
| SEC-23 | The MCP route refuses any request carrying an `Origin` header (a web page, or DNS rebinding) and any POST that isn't JSON, before authentication. |
| SEC-24 | A pane can't open a window or navigate the page (SEC-06). It can only ask, with `openLink`: an https link, after the user clicked or typed in it, one at a time, at most 10 a minute; the app opens it only from its own dialog, where the user sees the pane and the link and chooses Open, and the new tab has no opener. |
| SEC-25 | OAuth for agents: public clients only, PKCE S256 required, codes single-use and short-lived, exact redirect URIs only (never a redirect to an unregistered one), tokens random and stored as SHA-256, access tokens short-lived and accepted only for the MCP server's own resource, refresh tokens rotated; reuse of a code or refresh token ends the grant; allowing needs the user's session, consent and Max; the public OAuth endpoints never read the session cookie. |
| SEC-26 | The Marketplace: public reads never return a pane's code; a pane's code reaches only buyers' own panes, where it runs like any pane (SEC-06, SEC-08); a listing shows the hosts and secrets it reaches before anyone adds it; keys are random (≈ 2^79), shown once and stored as SHA-256, and every check or redemption is rate limited per user and IP; a store's key is trusted only on the store's own answer for that product and is never stored; buy and store links are https and shown in full before the user leaves Dotpane; every Seller studio read and write is scoped to the seller (SEC-11). |
| SEC-20 | Dependencies: no known high or critical vulnerabilities in production dependencies at release (`pnpm audit --prod`), and no secrets committed (gitleaks). |

## 12. Authentication

- **Magic link:** token = 32 random bytes (base64url). Store `sha256(token)`. The email goes via Resend in production; locally, Mailpit captures it. It has a plain-text part with the bare link on its own line and an HTML part in the app's look (`apps/api/src/mail/layout.ts`: tables and inline styles only, no images, fonts or other remote content, every value escaped). The emailed link is the app's page `/sign-in/link#<token>` (LR-74): the token is in the fragment, which no server receives, so it stays out of logs and Referer headers. The page does nothing by itself: it peeks to show "This link signs you in as <address>" (and, when the browser is signed in to another account, that this signs it out), removes the token from the address bar, and signs in only when the person presses the button, with `POST /auth/magic-link/verify` and the app's headers. So a mail scanner, a `HEAD`, a redirect or a link on another site can neither use the link up nor move a browser into someone else's account. Verify: hash, find unused and unexpired, mark used in the same transaction, create a session, set the cookie; the page then loads `/`. An email the provider refuses is tried three times, 1 s and 2 s apart, then logged at error level.
- **Sign-in code (OQ-115, migration 0024).** Each magic link also gets a 6-digit code (`randomFromAlphabet`, digits), stored only as `magic_links.code_hash` = HMAC-SHA256 under `AUTH_COOKIE_SECRET` of `dotpane-sign-in-code-v1:<email>:<code>` (a plain hash of a million values would fall at once). The email shows it under the button, never in the subject or the preview line. `POST /auth/magic-link/code {email, code, invite?}` (CSRF headers as for verify) first counts the try, right or wrong, against `rl:magic-code:<sha256(email)>` (5 per 15 minutes) and `rl:magic-code-ip:<ip>` (30), then marks used, in one statement, the address's unused, unexpired link with that code; from there it is the link's path (`#signIn`: account, invite check, session, audit `login` with `method: magic_code`, referral unless `invite: false`). A wrong, expired or used code and an address with no link all answer 400 `MAGIC_LINK_INVALID`. Rotating `AUTH_COOKIE_SECRET` ends the codes in flight; their links still work.
- **GitHub:** Authorization Code + PKCE with our own small client (`apps/api/src/auth/github/oauth-client.ts`; `arctic` was used until it was deprecated, SECURITY-REVIEW §2.7). Scopes `read:user user:email`. Use the primary verified email; if no user exists, require an invite (or `SIGNUP_MODE=open`). Link `github_id` on first use.
- **Invite links (FR-16.7, OQ-100).** web's `/i/<code>` (public, no page) sets `dp_ref=<code>` (HttpOnly, Secure, SameSite=Lax, Path=/, host-only, 30 days) for a code matching `^[a-z0-9]{8}$` and answers 303 to `/sign-in`. LR-36 (OQ-114): for an address with no account, `POST /auth/magic-link/peek` also returns `invitedBy`, the code owner's masked address (`a•••@example.com`), and the link page shows it with a "Not invited by them" box; ticked, `verify` is sent `invite: false` and the cookie is ignored. When either sign-in method *creates* an account (after the invite check above has passed), the api records a `referrals` row for the code's owner, unless the code is unknown or the account's own, or the person declined it; an existing account is never recorded, and a bad code or a failure here never fails the sign-in. The cookie is never a credential and never lets anyone in: with `SIGNUP_MODE=invite` only addresses on the invite list can sign up (TC-RF-008).
- **Session creation** always issues a new token (prevents fixation). Sliding expiry: if `last_seen_at` is older than 1 day, extend `expires_at` by 30 days.
- **Invites:** `apps/api/src/cli/invite.ts`, run with `railway run` against production.

## 13. Rate limits, quotas and caching (Redis)

| Key | Algorithm | Default |
| --- | --- | --- |
| `rl:proxy:{userId}` | sliding window (sorted set) | the plan's: 10 / 60 / 120 / 240 per 60 s (Free / Pro / Max / Ultra) |
| `inflight:slots:{userId}` | sorted set of call ids scored by deadline (timeout + 30 s); one script drops the expired, adds, counts; release removes its id | the plan's: 3 / 10 / 20 / 40 concurrent. A call lost to a crash frees its slot at its own deadline, however often the user asks meanwhile (LR-45) |
| `usage:{userId}:000000` | INCR, TTL 10 years | OQ-136: Free's calls made with a key, counted once (`FREE_ONCE.callsWithKeys`, 10,000). Kept like a month's count under a month that never comes (`USAGE_ONCE`), so the hourly rollup saves it in `usage_monthly` (month 1970-01-01) and puts it back after a lost Redis, as LR-49 does for the months. `GET /usage/once` reads it |
| `usage:{userId}:{yyyymm}` | INCR, TTL 40 days | the plan's monthly quota: 3,000 / 100,000 / 300,000 / 600,000 calls (on Free, only calls without a key: OQ-136); a cache hit (own, shared, coalesced or last good) counts in `usage-hits:{userId}:{yyyymm}` instead (FR-12.7) |
| `rl:storage:{instanceId}` | sliding window | 60 writes per 60 s |
| `share:gets:{instanceId}` | sorted set by time, TTL 7 days, at most 200 members | hashes of the GETs the owner's placement made that passed the limits; a read-only link's viewer may repeat only these, and a repeat renews the member's time (FR-17.3, SEC-29, LR-37, LR-12). Deleted with the account |
| `rl:alert:{instanceId}` / `alert:key:{instanceId}:{sha256}` | sliding window / string, TTL 30 min | 10 alerts an hour per placement; a key's repeat window (FR-19) |
| `rl:share:{ip}` / `rl:share-calls:{shareId}` | sliding window | 120 read-only link reads per minute per IP / 240 viewer calls per minute per link or people share on the owner's keys (FR-17, FR-20) |
| `rl:share-mail:{ownerId}` | fixed window, 1 day | 200 invitation emails a day per owner (FR-20.7). Deleted with the account |
| `mail:invite:{sha256(owner:address)}`, `mail:invite-to:{sha256(address)}`, `rl:share-mail-all` | strings with TTL 30 days / 1 day; fixed window, 1 day | LR-41: one invitation per owner and address in 30 days, one a day to an address from anyone, 2,000 a day in total. Without Redis none is sent |
| `rl:magic-ip:{ip}`, then `rl:magic:{email}` | fixed window | 5 per hour each. The asker's address is checked first and the email counts only when that passes, so refused requests never use up another person's links (LR-75); the email key ignores a `+tag` (LR-77) |
| `rl:magic-new` | fixed window | `LIMIT_SIGNUP_EMAILS_PER_DAY` (500) sign-in emails a day in total to addresses without an account; past it no email goes out and an error is logged. Accounts are never held back (LR-77) |
| `rl:billing:{userId}` | fixed window | 20 checkout or portal sessions per hour |
| `mcp:auth-fail:{ip}` | fixed window | 30 failed MCP token checks per minute, then 429 |
| `mcp:token:{tokenId}` / `mcp:user:{userId}` | fixed window | 60 MCP calls per minute per token / 2,000 per day per user |
| `rl:market:{ip}` | sliding window | 120 public Marketplace reads per minute per IP (FR-15.2) |
| `rl:wall:{ip}` / `rl:wall:code:{ip}` | sliding window | 120 reads of the public canvas and its list per minute per IP / 240 reads of panes' code (FR-21, SEC-35) |
| `rl:wall:send:{userId}` / `rl:wall:report:{ip}` | fixed window | 10 versions sent for review per day per user / 5 reports per hour per IP (FR-21.3, FR-21.8) |
| `rl:wall:hit:{ip}` | sliding window | 60 opens and clicks counted per minute per IP (FR-21.10) |
| `rl:redeem:{userId}` / `rl:redeem-ip:{ip}` | sliding window | 20 key checks or redemptions per hour per user / 60 per IP; every attempt counts (SEC-26) |
| `cache:proxy:{userId}:{sha256}` | string, TTL = cache seconds | stored JSON ≤ 256 KB (LR-44); key material in OQ-06, OQ-67 |
| `cache-hit-bytes:{userId}:{day}` | counter, TTL 2 days | bytes of cached answers the account received today; past 2 GB, cache hits answer 429 until the next UTC day (LR-46). Fails open |
| `cache-bytes:{userId}:{hour}` | counter, TTL 2 hours | bytes of answers the account cached this hour; past 32 MB nothing more is kept (LR-44) |
| `cache:public:{sha256}` / `stale:cache:public:{sha256}` | string, TTL = cache seconds / 1 hour | SEC-28: a shared answer (method, URL template, headers; no user), and the last good one (≤ 256 KB), both counted to the account whose call stored them |
| `rl:host:{host}` | sliding window | 600 shared proxy calls per minute per API host, across every user (`LIMIT_PROXY_PER_HOST_PER_MINUTE`); past it, the last good answer or 429 |
| `rl:store:{store}` | sliding window | 50 key checks per minute per store, across every user (`LIMIT_STORE_CHECKS_PER_MINUTE`); past it, 503 |
| `rl:api:{userId}` / `rl:api-ip:{ip}` / `rl:api-own:{userId}` | sliding window | 300 requests per minute per user / 1,200 per client IP on every route but health (`LIMIT_API_PER_MINUTE`, `LIMIT_API_PER_MINUTE_PER_IP`). The proxy and pane storage, which have tighter per-plan limits of their own, count per IP too and under `rl:api-own` at four times the per-user number, checked in the guard before any other work (LR-37); without Redis these let requests through and log it |
| `oauth:register:{ip}` / `oauth:token:{ip}` / `oauth:consent:{userId}` | fixed window | 20 client registrations an hour per IP; 120 token requests a minute per IP; 30 consent decisions a minute per user (SEC-25) |

Hourly, `usage-rollup` copies Redis counters into `usage_monthly`. If Redis is unavailable, the proxy fails closed (`RATE_LIMITED` with `Retry-After: 5`) rather than unlimited.

## 14. Configuration

Each service validates its env with zod at boot and exits non-zero on failure. `.env.example` per app lists every variable.

| Variable | Services | Notes |
| --- | --- | --- |
| `NODE_ENV` | all | `development` / `test` / `production` |
| `DEPLOY_ENV` | api | `local` / `ci` / `dev` / `staging` / `production`; required when `NODE_ENV=production`. SEC-10 guards key on it (OQ-48, OQ-63) |
| `PORT` | api, egress, usercontent, web | default `4000` (api), `4200` (egress), `4100` (usercontent), `3000` (web) |
| `APP_ORIGIN` | web, api, usercontent | `https://app.dotpane.com` |
| `USERCONTENT_ORIGIN` | web, api, usercontent | `https://dotpane-usercontent.com`. In production usercontent refuses to boot unless it is a different registrable domain from `APP_ORIGIN` (SEC-08, OQ-68) |
| `API_INTERNAL_URL` | web | `http://api.railway.internal:4000`. An origin (no path); read when the server starts, not at build time (OQ-69) |
| `SITE_ORIGIN` | web, usercontent | Optional. `https://dotpane.com`: the public site, which may show the wall window inside its landing page (OQ-147). Unset, no page of the app can be framed and no pane frame has anything but the app above it (SEC-07, SEC-17). Set on both or neither: with web alone the window's frames are refused and the site keeps its demo. https in production; never the app's or usercontent's own origin |
| `WALL_WINDOW_MIN_PANES` | web | Optional, 1 to 10000, default 20: with fewer public panes the wall window stays empty and the site keeps its demo (OQ-147) |
| `DATABASE_URL` | api, jobs | |
| `DATABASE_URL` (pool) | api | LR-67: the api's pool waits at most 5 s for a connection, a statement may run 20 s, a lock wait 10 s, a transaction may sit idle 30 s, with TCP keep-alive; any of these answers 503 `SERVICE_BUSY` with `Retry-After: 5`. Migrations wait at most 10 s for a lock. `/readyz` touches Postgres and Redis, for an uptime monitor. |
| `REDIS_URL` | api, jobs | Commands time out after 2 s in the api (5 s in the jobs), the connection after 5 s, so a stuck Redis fails closed instead of holding requests (LR-47). |
| `EGRESS_URL` | api | public HTTPS URL of egress; the api refuses to start with anything but `https:` when `DEPLOY_ENV=production` (LR-49) |
| `EGRESS_SHARED_SECRET`, `EGRESS_SHARED_SECRET_PREVIOUS` | api, egress | ≥ 32 random bytes, hex. Sealed variable. |
| `KMS_PROVIDER` | api | `infisical` / `local` |
| `INFISICAL_URL`, `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`, `INFISICAL_KMS_KEY_ID` | api | Client secret sealed. |
| `LOCAL_KEK` | api (dev/test) | 64 hex chars; boot guard |
| `AUTH_COOKIE_SECRET` | api | ≥ 32 random bytes, hex. Signs the GitHub OAuth state cookie (OQ-09). Sealed variable. |
| `TRUSTED_PROXY_HOPS` | api | Proxies that append to `X-Forwarded-For` in front of the api; the client IP is that many entries from the right, and only when the peer is on the private network (OQ-08). Default `0` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | api | |
| `RESEND_API_KEY`, `EMAIL_FROM` | api | |
| `SMTP_URL` | api (dev/test/staging) | Mailpit. Refused when `DEPLOY_ENV=production` (OQ-48) |
| `SIGNUP_MODE` | api | `invite` / `open` |
| `OPERATORS` | api | SEC-36: `address:SECRET` pairs, comma separated; the secret is the base32 text of that operator's authenticator app (`operator new`). Unset: there is no desk. A list that can't be read stops the api from starting |
| `PADDLE_ENV`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_MONTHLY`, `PADDLE_PRICE_YEARLY`, `PADDLE_PRICE_MAX_MONTHLY`, `PADDLE_PRICE_MAX_YEARLY`, `PADDLE_PRICE_ULTRA_MONTHLY`, `PADDLE_PRICE_ULTRA_YEARLY` | api | Payments (FR-12, OQ-83, OQ-87, OQ-94). All nine or none, and the six prices all different; none means Billing offers nothing to buy. `PADDLE_ENV` is `sandbox` or `production`; prices are `pri_…` ids. The key and the webhook secret are sealed variables. The referrals job (§18) reads the same nine. |
| `PADDLE_CHECKOUT_URL` | api (optional) | Default `https://dotpane.com/checkout` |
| `LIMIT_*` | api | Override any default in PRD §5, e.g. `LIMIT_PROXY_PER_MINUTE=60`. They are Pro's limits; Free and Max follow them (FR-12.7). MCP: `LIMIT_MCP_TOKENS`, `LIMIT_MCP_CALLS_PER_MINUTE`, `LIMIT_MCP_CALLS_PER_DAY` |
| `MIN_REFRESH_SECONDS` | api (returned by `GET /me`, passed to frames in `boot`) | 15 |
| `EGRESS_TEST_ALLOW_HOSTS` | egress (test only) | `host=address:port,…` (OQ-15); boot guard |
| `EGRESS_TEST_CA_FILE` | egress (test only) | PEM file of extra trusted CAs (OQ-15, OQ-66); boot guard |
| `JOB_TIMEOUT_MS` | jobs, the api's referrals job (optional) | Hard timeout per run, default and maximum 600000 (10 min, §18); tests lower it (TC-JOB-004) |
| `CLEANUP_BATCH_SIZE` | jobs (optional) | Rows per delete statement in cleanup, default 1000 |
| `SENTRY_DSN` | all (optional) | |
| `LOG_LEVEL` | all | `info` |

## 15. Local development

`docker-compose.yml` services: `postgres`, `redis`, `mailpit`, `mock-upstream`, and a profile `kms` with `infisical` + `infisical-postgres` + `infisical-redis` for the KMS contract tests. `pnpm dev` starts the compose dependencies and the five apps with Turborepo.

Locally the usercontent origin is `http://localhost:4100` and the app is `http://localhost:3000`. These are different origins, and the frame is opaque anyway. The same-site boot guard only applies in production.

`tooling/mock-upstream` is a Fastify server with routes for tests: `/json`, `/echo` (echoes headers, query, body), `/slow?ms=`, `/big?bytes=`, `/gzip-bomb`, `/redirect?to=`, `/status/:code`, `/leak` (echoes the Authorization header in the body, to test scrubbing).

## 16. Deployment (Railway)

### 16.1 Projects and environments
- Project **dotpane**: services `web`, `api`, `usercontent`, `jobs-cleanup` (cron `0 3 * * *`), `jobs-rollup` (cron `5 * * * *`), `jobs-referrals` (cron `30 4 * * *`, the api's image, §18), `postgres`, `redis`, `infisical`, `infisical-postgres`, `infisical-redis`. One environment, `production` (the owner's decision; a temporary `drill-…` copy only for the restore drill, §16.4).
- Project **dotpane-egress**: service `egress` (1 replica). Environment `production`. Same region as dotpane.
- Domains: `app.dotpane.com` → web; usercontent → its own domain (to be purchased; see §19); egress → Railway-generated domain; api → **no public domain**. `dotpane.com` is the public site, in its own Railway project (`docs/SITE.md`, `docs/RAILWAY-SETUP.md` §9).

### 16.2 Build
- One multi-stage `Dockerfile` per app (`apps/<app>/Dockerfile`) using `turbo prune --docker`, Node 24 slim, non-root user, `HEALTHCHECK` none (Railway health checks use `/healthz`). Railway picks each service's file from the `RAILWAY_DOCKERFILE_PATH` variable (OQ-75).
- The web image also holds the Gallery's pictures (OQ-116, screen 12): its Dockerfile copies `apps/site/public/gallery/` (made by the site's `gallery:sync` from the panes' own code) to `apps/web/public/pane-pictures/`, and the app serves them at `/pane-pictures/<slug>.webp`, same origin, so the CSP's `img-src 'self'` covers them. `next dev` links the folder instead (`apps/web/scripts/pictures.ts`). The release counts that folder as web's (`SERVICE_EXTRAS` in `scripts/lib/deploy-plan.ts`): new pictures redeploy web, and web's upload keeps the folder though the rest of `apps/site` is left out.
- api pre-deploy command: `node packages/db/dist/bin/migrate.js` (forward-only migrations).
- **Every migration leaves the release before it working (LR-70).** A deploy migrates first and replaces the api afterwards, and a rollback puts the old api back on the new schema; Drizzle names every column of a table it reads. So a column or table is removed in two releases: first the code stops using it (and its schema entry goes, with an empty hand-written migration so the snapshot matches); only in a later release, once that one is live, a hand-written migration drops it. Renames are an add, a copy and a later drop. A new `NOT NULL` column gets a default.

### 16.3 Pipeline (no deploy without green gates)
- Railway auto-deploy from GitHub is **disabled**, and GitHub Actions are off (OQ-80). A release is `pnpm deploy:prod -- --yes` on the owner's machine, when the owner asks (`docs/RAILWAY-SETUP.md` §8): the gates G1–G7 on a fresh local stack (see `docs/TESTING.md` §6), then `railway up --detach` of each changed service in waves (egress, api with its migration, usercontent, then web and the jobs), each uploading only what its image is built from, then the production smoke (G9). There is no staging (G8).
- If a deployment or the smoke fails, every service that run deployed goes back to its recorded deployment, and the rolled-back production is smoke-tested again. A completed release is tagged `release-<date>-<commit>`.

### 16.4 Backups
- Turn on Railway volume backups for `postgres` and `infisical-postgres`: daily (kept 6 days) and weekly (kept 27 days), Railway's fixed retention (OQ-75).
- Keep offline copies of Infisical `ENCRYPTION_KEY` and `AUTH_SECRET` (printed or in a password manager). Losing them makes every secret unrecoverable.
- Restore drill before launch, then monthly: restore into a temporary `drill-…` environment copied from production, with its Paddle variables and scheduled jobs removed and its origins pointed at itself, and run the smoke suite (RAILWAY-SETUP §11, LR-83).

## 17. Observability

- pino JSON logs with redaction paths: `req.headers.authorization`, `req.headers.cookie`, `*.value`, `*.secret`, `*.password`, `*.token`, `request.headers`, `request.body`, `res.headers["set-cookie"]`. A log-capture test asserts that a known test secret never appears (SEC-03).
- Request logs carry the path without the query string, and a read-only link's path as `/v1/shares/:token/…` (LR-28). Errors are logged with their type, code and stack; a database error only with its type and code, since its message and fields hold the failed query's values (LR-65). Railway keeps its own request log (addresses and paths), which the Privacy Policy's "technical logs, including your IP address" covers.
- `x-request-id` flows web → api → egress.
- Sentry is optional (`SENTRY_DSN`) with `beforeSend` stripping request data and breadcrumbs that could hold secrets.
- `/readyz` checks Postgres, Redis, KMS health and egress `/healthz`.

## 18. Jobs

`apps/jobs` exposes `pnpm start:cleanup` and `pnpm start:rollup`. Each runs once and exits (Railway cron requirement), with a 10-minute hard timeout.
- `cleanup`: delete `proxy_logs` older than 30 days (batched), sessions past `expires_at`, magic links older than 1 day, `audit_log` older than 365 days, alerts older than 90 days, and (LR-63) agents' grants, codes and tokens past `expires_at` (a grant's codes and tokens go with it) and registered apps older than 30 days with no grant. Each table stops at its own share of the run (LR-69: 40% for `proxy_logs`, 6% for each other step) and what is left waits for the next day, so one large table never keeps the others from being cleaned.
- `usage-rollup`: upsert `usage_monthly` from Redis counters for the current and previous month. A row is never lowered (LR-49): counters only grow within a month, so a lower one means Redis lost it. Before copying, a counter found lower than its row first gets the row's count added (atomically, so calls made since the loss still count on top), so losing Redis costs at most the last hour's calls, not everyone's month.
- `referrals` (FR-16.7, FR-16.8, OQ-100), daily. It lives in the api (`apps/api/src/referrals/referrals-job.ts`, bin `apps/api/dist/bin/referrals.js`, locally `pnpm --filter @dotpane/api referrals`) because it moves Paddle payments with the api's Paddle client and price configuration; it reads only `NODE_ENV`, `DATABASE_URL`, `LOG_LEVEL`, `JOB_TIMEOUT_MS` and `PADDLE_*` (all or none; without them a subscriber's month waits). Same contract as the others: runs once, 10-minute timeout, exit 0 / 1 failed / 2 timed out, logs counts and ids only (never an address or a key). Every step is safe to rerun:
  1. Each referral not yet counted: the invitee's `billing` row `active` at one of the six configured prices → `paid_since ??= now`, and `paid_since ≤ now − 30 days` → `qualified_at = now` (for good). Anything else (no subscription, trialing, past_due, paused, canceled, a price that isn't ours) → `paid_since = null`: the month must be unbroken.
  2. Per inviter, under a lock on the user row: months owed = ⌊counted / 3⌋ − months already made, where counted is the larger of the referrals counting now and `users.referrals_counted` (LR-36: one added in the same statement that makes a referral count, so an invitee who later deletes their account still counts; the Invite page shows the same number), at most 12 made in any 365 days (the rest wait for a later run).
  3. Each waiting month, oldest first, under its row lock: a subscription `active` or `trialing` with no cancellation set → Paddle `GET /subscriptions/{id}`, then `bill_from` (its `next_billed_at`) and `bill_to` (one calendar month later) saved and committed, then, under a new lock, `GET` again and `PATCH` with `next_billed_at = bill_to` and `proration_billing_mode: do_not_bill` → `how = billing_date`. LR-35: on a retry, Paddle already at `bill_to` with a billing period that started before `bill_from` means the move went through and only its answer was lost: marked applied, no second `PATCH`; Paddle at any date other than `bill_from` or `bill_to` (the subscriber was billed meanwhile) is read and saved again, then moved; no live subscription and no permanent grant → `plan_grants` Pro with `expires_at = max(now, a running grant's end) + 30 days`, a running better grant keeping its plan → `how = grant`. `past_due`, a cancellation set, or a permanent grant without a subscription → it waits. A Paddle refusal or a database error on one month is logged and the run goes on.

## 19. Risks and open questions

| Item | Plan |
| --- | --- |
| Infisical KMS licensing for self-hosted | Verify in T-05; fallback `OpenBaoTransitKeyProvider`. |
| Usercontent domain not purchased yet | Pick and buy before T-19 (e.g. `dotpane-usercontent.com`). |
| `img-src https:` in frames is a way for pane code to send data out | Closed on 2026-11-20 for code that isn't the user's own or Dotpane's (SEC-32, OQ-111). Still open for the user's own panes and Gallery copies; closing it there needs the 61 Gallery panes that show pictures from other hosts to declare them. |
| WebRTC in frames is a way for pane code to send data out | Measured on 2026-11-20 in a local lab (Chromium 158, Firefox 159, WebKit 27.2; a sandboxed frame under the §6.2 CSP): `RTCPeerConnection` sends packets to any STUN or TURN server in all three, whatever the CSP says. `webrtc 'block'` is in the CSP3 draft but Chromium and WebKit report it as an unrecognised directive and Firefox ignores it. Removing the constructors in the frame doesn't hold: an `srcdoc` child frame runs script in a new realm that has them (all three; `frame-src 'none'` doesn't stop `srcdoc`), and in Chromium a `javascript:` child does too. WebKit also opens a connection for `<link rel=preconnect>` to any host, CSP or not, which leaks through DNS names. With SEC-32's policy nothing else got out: no fetch, beacon, WebSocket, EventSource, form, ping, navigation, script, style, font or picture reached an undeclared host in any of the three. A way to close WebRTC for other people's panes today: give those frames a `script-src` without `'unsafe-inline'` and without jsDelivr, make the SDK refuse to start in a nested frame, and remove the constructors; then no child realm can run script. It costs those panes inline event handlers and CDN libraries, so it is the owner's decision (OQ-111). Otherwise: wait for `webrtc 'block'`, or for Chrome's Connection-Allowlist (in origin trial in 2026). **Closed for other people's panes on 2026-11-23 (owner, OQ-114, LR-13)** as above (§6.2, TC-HP-018); still open for the user's own panes and Gallery copies, which keep inline scripts and the CDN. |
| Single egress replica (nonce cache in memory) | Fine for Phase 1. Move the nonce cache to Redis in the egress project if scaling out. |
| APIs that need IP allowlisting | Out of scope; Railway egress IPs are shared. |
