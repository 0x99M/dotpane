# Dotpane — Product Requirements (Phase 1: private builder)

## 1. Goal

Let a small, invited group (the founder plus a few people) build personal dashboards from their own code. Each user writes panes in HTML/CSS/JS, places them on a dotted grid canvas, and connects them to external APIs using secrets that never reach the browser.

Phase 1 succeeds when the founder uses Dotpane daily for real dashboards, and about 20 invited users each build 3 or more working panes.

## 2. Users

- **Owner/admin**: the founder. Manages invites through a CLI script (no admin UI in Phase 1).
- **Invited user**: signs in, builds panes and canvases for themselves only. Nothing is shared between users.

## 3. Glossary

| Term | Meaning |
| --- | --- |
| Canvas | A named page with a dotted grid. A user has many canvases. |
| Pane (component) | Code written by the user: `index.html`, `style.css`, `component.js`, `manifest.json`. |
| Version | An immutable saved snapshot of a pane's code and manifest. |
| Draft | The pane's current unsaved code in the editor (autosaved). |
| Instance | A pane placed on a canvas, with its own position, size, props and secret bindings. |
| Manifest | JSON declaring the pane's name, size limits, props, secret slots and allowed network hosts. |
| Secret | A named value in the user's vault (e.g. `GITHUB_TOKEN`), encrypted at rest, bound to allowed hosts. |
| Binding | The link between an instance's secret slot and a vault secret. |
| Proxy | The server path every `dash.fetch` takes; it injects secrets and enforces rules. |

## 4. Functional requirements

### FR-01 Sign-in and accounts
- FR-01.1 Sign-in by email magic link (valid 15 minutes, single use). The same email carries a 6-digit code to type on the sign-in page instead (owner, 2026-11-23, OQ-115), for when the email is open on another device; the link and the code are one: using either uses both up.
- FR-01.2 Sign-in with GitHub OAuth (verified primary email used to match the account). The sign-in page offers it only while the api has a GitHub OAuth app configured; production runs on email links alone until the owner adds one (OQ-85).
- FR-01.3 Invite-only: only emails in the invite list can create an account. `SIGNUP_MODE=invite|open` (default `invite`).
- FR-01.4 Sessions last 30 days, sliding. Sign out ends the session immediately.
- FR-01.5 A user can delete their account. All their data is deleted and their data key is destroyed, so any remaining ciphertext is unrecoverable.
- FR-01.6 The owner adds and removes invites with `pnpm --filter api invite add <email>` / `remove` / `list`.
- FR-01.7 The operator can switch an account off and on again with a command (`account disable|enable <email>`, LR-01), and end one read-only link (`account stop-link <id>`). A switched-off account can't sign in by either method, its sessions end at once and its access tokens and OAuth grants stop at their next call, its read-only links aren't served and canvases it shared show as paused, and its listings leave the Marketplace. Nothing is deleted; its logs and audit rows are kept. A listing alone is removed with `market remove`.

### FR-02 Canvases
- FR-02.1 Create, rename, reorder and delete canvases (max 20 per user).
- FR-02.2 Each canvas has a column count (default 12, allowed 6–24) and a cell height in px (default 64, allowed 40–120).
- FR-02.3 The sidebar lists canvases with their pane counts. The last opened canvas opens after sign-in.

### FR-03 Grid and layout
- FR-03.1 The canvas shows a dotted background aligned to the grid.
- FR-03.2 Two modes: **View** (panes are interactive, no drag handles) and **Edit** (drag to move, drag a handle to resize, select a pane to reach its settings; on a dashboard the selected pane's tools come to it and the keyboard arranges it, OQ-132).
- FR-03.3 Positions and sizes are stored in grid cells, never pixels. Panes cannot overlap. Sizes respect the manifest's `min`/`max`.
- FR-03.4 Layout changes save automatically, with optimistic concurrency. If another tab changed the layout, the user sees "Layout changed elsewhere — reload".
- FR-03.5 Below 768px wide, panes stack in one column in reading order (y, then x). Editing the layout is disabled below 768px.
- FR-03.6 Max 40 instances per canvas.
- FR-03.7 A canvas is a **Dashboard** (the column grid above, the default) or a **Board**: an endless dotted canvas. On a board a cell is 96 px wide (at 100%) and the canvas's cell height tall; positions are still whole cells, may be negative, and aren't held to the column count. Panes still can't overlap, sizes still respect the manifest's `min`/`max`, and FR-03.6 applies. A new pane goes to the free spot nearest the middle of the screen. A dashboard can become a board, keeping every position; a board becomes a dashboard only when every pane fits the columns from the top-left, and then loses its sections.
- FR-03.8 Moving around a board: drag empty space (or hold Space, or the middle button, over panes) to move; Ctrl/⌘ + scroll or pinch to zoom, from 10% to 200%; zoom buttons, 100% and **Fit all**; a map of the board; the keyboard (arrows move, + and − zoom, 0 for 100%, 1 to fit); and a **Panes** list that moves the view to any pane. The view of each board is remembered on the device.
- FR-03.9 On a board only panes on screen, or within one screen of it, run. Panes further away are unloaded, and below 45% zoom every pane shows as a light card with its name and no frame: nothing refreshes and no calls are made. Choosing a light card goes to that pane.
- FR-03.10 Sections (boards only, max 50): named, coloured areas, made, renamed, recoloured, moved, resized and deleted in Edit. Moving a section moves the panes wholly inside it. Sections are saved with the layout (FR-03.4) and group the Panes list.
- FR-03.11 Below 768px a board is for looking around: drag and pinch, or **List** for every pane in reading order (FR-03.5). Editing stays disabled.
- FR-03.12 Choosing several panes on a board (Edit): click one, Shift + click to add or remove, Shift + drag on empty space for a selection box, or the checkboxes in the Panes list. Dragging one of the chosen moves them all (never onto another pane). The chosen panes can be aligned by their tops or left edges (refused if that would overlap), given a section around them, or zoomed to. Zoomed out to light cards, Edit still moves panes (drag the card) and chooses them (press it). Escape, or a click on empty space, lets go.

### FR-04 Pane editor
- FR-04.1 Create a pane from a template: **Blank**, **Fetch JSON**, **Chart** (uses Chart.js from the allowed CDN).
- FR-04.2 Edit four files in tabs: `index.html`, `style.css`, `component.js`, `manifest.json`. Monaco editor with `dash` SDK autocomplete.
- FR-04.3 The draft autosaves 800 ms after typing stops. The editor shows "Saved" / "Saving…" / "Save failed".
- FR-04.4 Live preview runs the draft in a real sandboxed frame at a chosen size (3 presets plus custom W×H). Preview `dash.fetch` uses the draft manifest and preview bindings.
- FR-04.5 A console panel shows `dash.log` output, uncaught errors and proxy call summaries (method, host, status, ms, cache).
- FR-04.6 **Save version** validates the manifest and size limits, then creates an immutable version (v1, v2, …). Validation errors show inline, pointing at the file and field.
- FR-04.7 Instances follow the latest saved version by default (Phase 1 has no pinning UI; the data model supports it). Since 2026-11-23 (owner, OQ-114, LR-59) a placement with one of the user's keys connected runs the version the key was connected to. Saving a version in the app, or accepting a Marketplace update, moves it on; a version an AI agent saved waits until the user chooses it on the canvas ("New version"), where what it adds (hosts and key slots) is shown.
- FR-04.8 Delete a pane only when no instance uses it; otherwise show which canvases use it.
- FR-04.9 Max 100 panes per user. Code size per version: html + css + js ≤ 256 KB; manifest ≤ 16 KB.
- FR-04.10 Export and import (owner, 2026-11-16, OQ-89), on Max only: My panes exports one or more chosen panes into one JSON file (each pane's name and its four files as the editor has them; never secrets, bindings, settings or canvases; never a Marketplace copy, which would come back as the user's own pane: owner, 2026-11-23, OQ-114, LR-54), and imports such a file, showing what each pane reaches first. An import adds every pane in the file or none: each is checked like a draft, counts against the pane limit, and becomes version 1 when its manifest is valid (otherwise a draft). A file holds at most 100 panes and 2 MB; a selection that would be bigger is refused at export.

### FR-05 Instances
- FR-05.1 Add a pane to a canvas from a picker. It lands at the first free spot that fits its default size.
- FR-05.2 The settings panel (Edit mode) shows: size and position (W/H/X/Y), a props form generated from the manifest, secret slot bindings, and Remove.
- FR-05.3 Props changes apply live, without reloading the frame (sent as a `props` event).
- FR-05.4 A pane with an unbound required secret slot shows a placeholder: "Connect GITHUB_TOKEN to run this pane".

### FR-06 Pane runtime and SDK (`dash`)
- FR-06.1 Each instance runs in its own sandboxed iframe from the usercontent origin, with no direct network access.
- FR-06.2 SDK surface (Phase 1): `dash.props`, `dash.fetch`, `dash.storage`, `dash.refresh`, `dash.onResize`, `dash.on`/`dash.emit` (canvas-local events), `dash.theme`, `dash.log`, `dash.openLink` (FR-06.5). Full contract: TDD §6.
- FR-06.3 `dash.refresh(seconds, fn)` runs `fn` immediately, then every `seconds` (minimum 15). It pauses while the browser tab is hidden or the pane is scrolled out of view, and runs once on becoming visible again if a run was missed.
- FR-06.5 Links (owner, 2026-11-17, OQ-92): from a click or key press in the pane, `dash.openLink(url)` asks Dotpane to open an https link in a new tab. Dotpane shows its own dialog with the pane's name and the link, and opens it only if the user chooses Open; the pane learns whether it was opened. A pane still can't open windows or navigate itself (SEC-06, SEC-24).
- FR-06.6 Pictures in other people's panes (owner, 2026-11-20, OQ-111): a pane the user didn't write loads pictures only from the hosts in its manifest's `network`. That is a pane added from the Marketplace, a pane that came from a file (FR-04.10), and every pane on a canvas shared on the viewer's own keys (FR-20.5). The user's own panes and Gallery copies load pictures from any https address, as before.
- FR-06.4 A pane that throws shows its error in a small overlay ("This pane stopped: <message>") with a Reload button. Other panes are unaffected.

### FR-07 Proxy
- FR-07.1 Every `dash.fetch` goes through the Dotpane proxy, except a call without a secret that the browser may make directly (FR-07.7). Only `https` URLs on port 443 to hosts listed in the manifest's `network` array are allowed.
- FR-07.2 Secrets are referenced as `{{secrets.NAME}}` in the URL, header values or a text body, and injected server-side.
- FR-07.3 A secret is injected only if its slot is bound on that instance, and the request host is in both the manifest slot's `hosts` and the vault secret's `allowedHosts`.
- FR-07.4 Optional response caching per call: `dash.fetch(url, { cache: seconds })`, 0–3600, GET only, per user; shared between users for calls with no secret (FR-07.8).
- FR-07.5 Limits: timeout 10 s, response ≤ 2 MB, request body ≤ 256 KB, and the plan's calls a minute, in flight and a month per user (§5). Every limit is configurable by env.
- FR-07.6 Redirects are not followed. The 3xx response is returned to the pane.
- FR-07.7 Direct calls (owner, 2026-11-17, OQ-95): a GET with no `{{secrets.…}}` anywhere in it, to a host in the manifest's `network`, goes straight from the user's browser when the API allows browser calls (CORS), so each user reaches a public API from their own address. It isn't one of the month's calls and isn't on the Usage page. When the browser can't make it (the API doesn't allow it, a network error, an answer over 2 MB, or the user's address being limited), the same call goes through the proxy. The frame can connect to no other host.
- FR-07.8 Shared answers (owner, 2026-11-17, OQ-95): through the proxy, a GET with no secret and no `Authorization` or `Cookie` header is answered the same for every user: its cache is shared, identical calls in flight are made once, each API host has one budget for all users (600 calls a minute by default), and when that budget is used up or the API fails or limits Dotpane, the last good answer (up to an hour old) is given instead of the error. Answers given this way are cache hits, not calls.
- FR-07.9 Basic credentials (owner, 2026-11-19, OQ-101): `{{basic:USER:PASSWORD}}` in a header value is filled in with the base64 of the two bound secrets joined by a colon (HTTP Basic, RFC 7617), for APIs such as Jira Cloud. Both slots pass every FR-07.3 check, the result is redacted like a secret, and anywhere else (the URL, a body) it is refused.
- FR-07.10 Google service-account tokens (owner, 2026-11-28, OQ-142, OQ-143): Google's private APIs (Search Console, Play Console) take a token that lasts an hour, not a fixed key. The user stores a Google Cloud service account's key file as a secret; `{{google:SLOT:scope}}` in a header value is filled in on the server with such a token, bought with a request the key file signs. Only for the scopes Dotpane lists, each of which only reads (OQ-143: Search Console, Play Console's vitals, Cloud Storage with Play Console's reports, Analytics, Sheets, Docs, Drive, Calendar, Forms answers, BigQuery, Cloud Monitoring, Cloud Logging and Compute Engine), only to a `googleapis.com` API host, and with every FR-07.3 check on the slot. The key file itself is never sent anywhere; the token is redacted like a secret. The Gallery has a Search Console pane and a Play app health pane that use it, each with a Max version.

### FR-08 Secrets vault
- FR-08.1 Create, update (value and/or allowed hosts) and delete secrets. Names match `^[A-Z][A-Z0-9_]{0,63}$`, unique per user.
- FR-08.2 Values are write-only. After saving, the UI only shows a hint (first 4 + last 4 characters for values ≥ 16 chars; otherwise `••••`).
- FR-08.3 Each secret lists its allowed hosts, how many instances bind it, and when it was last used.
- FR-08.4 Deleting a bound secret requires confirmation listing the panes that will stop working; bindings are removed.
- FR-08.5 Max 50 secrets per user; value ≤ 8 KB; ≤ 10 allowed hosts per secret.
- FR-08.6 (owner, 2026-11-23, OQ-114, LR-64) A secret goes in one request header unless its owner allows the address and the body for it ("It may also go in the address or the body"); keys connected to a pane before then have it on. A pane whose code someone else wrote (a Marketplace copy, a file's, an AI agent's) calls its hosts with GET and HEAD only, unless the user lets it change things at a host in its settings. Gallery manifests mark the key slots their code sends in the URL or body (`in`), so the app offers to allow it when a key is connected.

### FR-09 Pane storage
- FR-09.1 `dash.storage.get/set/remove/keys` persist JSON per instance on the server.
- FR-09.2 Limits: value ≤ 64 KB serialized, ≤ 256 KB total per instance, ≤ 100 keys, 60 writes/min per instance.

### FR-10 Usage
- FR-10.1 A Usage page shows this month's proxy calls against the plan's limit, the share of requests answered from the cache (which aren't calls, FR-12.7), and the last 50 proxy calls (time, pane, method, host, status, duration). URLs show placeholders, never secret values.
- FR-10.2 The sidebar shows a compact usage meter.

### FR-11 Health and admin
- FR-11.1 Every service exposes `/healthz` (liveness) and `/readyz` (dependencies).
- FR-11.2 Proxy logs are kept 30 days. Expired sessions and magic links are deleted daily.

### FR-12 Payments (Paddle)
Added by the owner on 2026-11-14 ("start the integration with paddle"), ahead of the plans in `docs/SITE.md` §3. The plans and their limits are FR-12.7 (owner, 2026-11-17, OQ-93), which replaced the free trial with a Free plan.
- FR-12.1 Account has a Billing section. Until the api has its Paddle configuration it says payments aren't switched on and offers nothing to buy.
- FR-12.2 A user without a live subscription can subscribe to Dotpane Pro or Dotpane Max, monthly or yearly. The api creates the Paddle checkout for the signed-in user's own Paddle customer, and the browser goes to the checkout page on `dotpane.com` (SITE-P17). A payment is credited only to the account that started it.
- FR-12.3 Paddle's webhooks keep the subscription's status (active, trialing, past due, paused, canceled), billing period, renewal date and scheduled cancellation up to date, and Billing shows them. Only correctly signed webhooks are accepted, and an older event never overwrites a newer one. The Paddle account also sells other products, so a subscription that is neither at one of Dotpane’s prices nor already stored is ignored: it never grants a plan or replaces the customer’s Dotpane subscription.
- FR-12.4 A user with a Paddle customer can open Paddle's customer portal from Billing (payment method, invoices, cancelling).
- FR-12.5 Deleting an account first cancels its live subscription at Paddle, immediately. If that fails, the account is kept and the user is told.
- FR-12.6 Two paid plans (owner, 2026-11-15, OQ-87): Pro ($9 a month or $90 a year) and Max ($19 or $190); Max adds the code of Gallery panes (FR-13.5) and larger limits (FR-12.7). A user with an active subscription can switch between them in Billing, keeping the billing period: Paddle charges the prorated difference at once (or credits it), and if that payment fails nothing changes. Billing shows the new plan at once.
- FR-12.7 Plans and their limits (owner, 2026-11-17, OQ-93). Every account is on one of three plans: **Free** without a subscription, **Pro** or **Max** with one (FR-12.6), or Pro or Max given to an address by the owner with the plan CLI (a grant; the better of a grant and a subscription counts). The plan's limits apply on the server (§5). Free writes its own panes and adds panes from the Gallery (not Max panes), six in all, on one canvas; a Gallery copy's code stays closed, as on Pro (FR-13.5), and importing stays on Max (owner, 2026-11-27, OQ-136; until then Free made and edited no code). **Free's calls made with a key are counted once, not by the month**: 10,000 for the life of the account (OQ-136). When they are used up the proxy refuses a call with a key (429 `QUOTA_EXCEEDED`, saying so) and every other pane keeps running. A call without a key that has to go through the proxy keeps a monthly count on Free, 3,000, so those panes keep running at a bounded cost; calls made straight from the browser are counted nowhere (FR-07.7). There is no trial on any paid plan. When Pro or Max ends nothing is deleted: everything stays and keeps running within Free's limits, own panes stay their owner's to change, and nothing new can be added beyond those limits. Answers from the proxy cache (FR-07) don't count as calls on any plan. Account → Billing shows the plan and what it allows. Everyone with an account or an invite before the Free plan keeps Pro (a grant made by migration 0006). The 14-day trial is dropped.
- FR-12.8 Ultra (owner, 2026-11-17, OQ-94): $39 a month or $390 a year, the seller's plan. Everything in Max, with about twice Max's limits (§5), and the Seller studio of the Marketplace (FR-15). A live subscription can switch between Pro, Max and Ultra in Billing as in FR-12.6. Max's features (Gallery code, Max panes, pane files, AI agents) are Ultra's too.

### FR-13 Gallery
Added by the owner on 2026-11-15 ("implement the gallery feature … block the source code, it will be for the new Max plan"). The Gallery holds panes written by Dotpane only; panes from other users, publishing and paid panes stay out (§7). Decisions and what's left: OQ-86.
- FR-13.1 A signed-in user can open the Gallery from the sidebar. Each pane shows its name, what it does, whether it needs a secret, the only hosts it can call, how often it refreshes, and its tags.
- FR-13.2 One search field matches names, descriptions and tags. Typing suggests matching tags; chosen tags must all match. Popular tags and a "No setup" filter (panes without secrets) sit under the field.
- FR-13.3 "Use this pane" copies the pane into the user's panes as version 1, under a name the user picks, and can place it on one of their canvases with its settings and secrets in the same step. The copy counts as one of the user's panes. Gallery changes never change a copy. If the copy can't be placed, nothing is kept.
- FR-13.4 Each Gallery pane has a page with what it needs (secrets, hosts, refresh, size, settings) and how it works. For a pane that calls out, the page and "Use this pane" say what it depends on outside Dotpane (owner, 2026-11-17, OQ-98): with a key, the user's own account with the service, whose plan, limits, charges and terms apply; without one, a free public service that can limit, change or stop. A pane whose service has a condition worth knowing (a paid plan its API needs, a limit, terms, an end date) carries a short note.
- FR-13.5 A Gallery pane's code is not shown in the Gallery. On a copy, the editor's routes refuse the code unless the user is on Max (FR-12.6); without Max, the copy's page says where it runs and can rename and delete it, and on Max it is the normal editor. Leaving Max locks the copies again, with any changes kept. The copy runs on canvases like any pane, so its code reaches the user's browser; this gates editing, it doesn't hide the code from someone who looks.
- FR-13.6 A canvas's Add pane dialog has a Gallery tab: a pane without secrets is added in one click; one with secrets opens the "Use" form for that canvas.
- FR-13.7 Max panes (owner, 2026-11-15, OQ-88): most Gallery panes come as a pair, a Pro pane for every user and an extended Max pane (more data, history, several items, actions) that names the pane it extends. Every user sees Max panes, marked Max, but only a Max user can add one; others get a link to the plans. A copy made on Max keeps running after Max ends, locked like any copy (FR-13.5). Gallery panes call out only through the proxy, to fixed hosts, and either need no network, use the user's own key, or use a free keyless API that allows commercial use, so they add no cost to Dotpane beyond the proxy calls.

### FR-14 AI agents (MCP)
- FR-14.1 (owner, 2026-11-16, OQ-90) A Max user can connect their own AI agent (Claude Code, Cursor, VS Code or another MCP client that sends a bearer token, or one that signs in with OAuth, FR-14.6) to Dotpane's MCP server at `/api/v1/mcp` on the app's origin, and have it build canvases and panes for them. Dotpane runs no AI itself and pays for none: the agent is the user's.
- FR-14.2 Agents sign in with an access token made in Account: a name, read only or read and build, and 30 or 90 days. The token is shown once; Dotpane keeps only its hash. Up to 10 per user. A token works only while its owner is on Max, and can be revoked on any plan.
- FR-14.3 The tools: read the user's canvases, panes (their code), Gallery panes and secret names with the hosts each may be sent to; read a guide to writing panes and check pane files; with a build token, create canvases, create and update panes, place panes with their settings, change settings and add Gallery panes. No tool deletes anything, reads pane storage, or creates, changes, reveals or binds a secret: the user binds secrets in Dotpane.
- FR-14.4 Panes and canvases made by agents follow the same rules as the editor's: files are checked as Save version checks them and invalid ones change nothing, and every limit applies.
- FR-14.6 (owner, 2026-11-17, OQ-90) Agents can also connect with a sign-in instead of a pasted token (OAuth 2.1, the MCP authorization spec): the client registers itself, sends the user to Dotpane's consent page, which names the app and where it returns, lets the user choose read only or read and build, and needs Max to allow. A connection lasts 30 days at most and can be disconnected in Account at any time; it works like a token of the chosen access.
- FR-14.5 Account lists each token (name, access, first characters, expiry, last use) and the latest 50 agent calls: the tool, whether it worked, and the token.
- FR-14.7 Pane templates (owner, 2026-11-19, OQ-102): agents can list Dotpane's pane templates and read one's four files, to start a pane from: one number, a list with links, a sortable table, a line chart, an API with the user's key, Basic sign-in (FR-07.9), saved state, and notifying the user's own ntfy, Slack or Discord (FR-19.3). Each is a complete, valid pane that runs as it is and says when to use it. Read access is enough.

### FR-15 The Marketplace (owner, 2026-11-17, OQ-94)
Ultra sellers publish panes, with their source and under a license, and sell them on their own store (Gumroad, Patreon, Lemon Squeezy or any other); Dotpane takes no part in the sale and no share of it.
- FR-15.1 An Ultra user has a Seller studio: a public profile (a handle at `/u/<handle>`, a name, a bio and a "Get panes" link to their store), their listings, keys and stats. Leaving Ultra keeps what is published and its keys working, but nothing new can be published.
- FR-15.2 The Marketplace lists published panes for anyone, signed in or not: search, Free or Paid filters, each pane's page (what it does, the hosts it calls, the secrets it needs, its license, its versions and notes, its seller) and each seller's page. It never shows a pane's code.
- FR-15.3 A listing is published from a saved version of the seller's own pane, never from a Gallery copy or from another seller's pane, and never with code another seller already published. Each publish is the listing's next version, with notes; a listing can be a draft, published, or removed. A seller has at most 25 listings.
- FR-15.4 A listing is Free (added in one click) or Paid with a key, and has a license: Personal use, Commercial use, or the seller's own text. A buyer sees the license and accepts it before a pane is added. Every added pane is one of the buyer's panes, with its source, counting against their plan's limits; on Free it runs but can't be edited (FR-12.7).
- FR-15.5 Keys: the seller makes keys in batches (shown once, downloadable for their store), for one pane or a bundle of up to 10, for 1 to 100 accounts each, never expiring or expiring after a number of days (subscriptions, trials), and can revoke one (after a refund). A key is redeemed in the Marketplace and adds every pane it opens.
- FR-15.6 A paid listing can also accept the keys the seller's own store issues: the seller gives the Gumroad or Lemon Squeezy product id, and a buyer enters the store's key on the pane's page; Dotpane asks the store whether it is a live, paid, not refunded purchase of that product. One store key serves one account.
- FR-15.7 When the seller publishes a new version, the buyer's copy shows that an update is available; updating makes it the copy's next version, so earlier versions stay. It is refused while the copy has unsaved changes, and after the buyer's key was revoked or expired.
- FR-15.8 Anyone signed in can report a pane, once. The owner reads reports and can remove a listing. Since 2026-11-23 (owner, OQ-114, LR-51): a listing's first version and each update wait for the owner's approval (`market pending`, `show`, `approve`) before buyers see them; the owner can stop an account selling (`market block|unblock <email>`: its studio closes and its listings are removed); and copies of a listing the owner removed stop until each buyer chooses to keep them.
- FR-15.9 Sellers see, per listing, keys redeemed per month, copies by version, and free adds.
- FR-15.10 Pictures (owner, 2026-11-24, OQ-117): a listing has up to three pictures of its pane, at its usual size, wide, and as narrow as a phone. The seller's browser takes them when a version is published; they belong to that version, the owner sees them at review, and the Marketplace shows them once the version is approved. They change only with a new version. A listing without pictures shows its first letter.

### FR-16 Sharing and invites (owner, 2026-11-18, OQ-100)
Growth features: a user can share a picture of a canvas or a pane, and invite people for free months.
- FR-16.1 Share in a canvas's header, and a share button on each pane in View mode, open a Share dialog that makes a PNG picture of the canvas or the pane. The user chooses a shape (Wide 1600×900, Square 1080×1080, Tall 1080×1350), a background (Glow, Dots, Plain, Night), which panes it shows (a pane left out leaves its space empty), whether the canvas or pane name shows, and whether their own name shows (off by default). The picture can be copied, downloaded, or handed to the device's share menu.
- FR-16.2 The picture is made in the user's browser and stays on their device: Dotpane stores no picture and has no page for one. Each pane draws its own picture inside its frame when asked; a pane that can't (it isn't running, doesn't answer in time, or answers with something that isn't a picture) shows as a card with its name. Pictures a pane loads from other sites and that the browser won't let it copy become grey boxes.
- FR-16.3 "Blur private values" is on by default. Elements a pane marks with `data-dash-private` have their letters and digits replaced and are blurred in the picture. Gallery panes mark money, business figures, people, the user's own items and identifiers. A pane the user wrote is blurred only where it marks itself; the dialog says so.
- FR-16.4 The picture carries a small "Made with Dotpane · dotpane.com" mark. On Free it can't be turned off; Pro, Max and Ultra can turn it off.
- FR-16.5 Once a canvas has three or more panes running without errors, a one-time tip offers to make a picture; "Not now" dismisses it for good.
- FR-16.6 A link to a post carries the user's invite link (FR-16.7), so a shared picture can bring people in.
- FR-16.7 Invite friends (Account): every user has an invite link. A person who signs up through it is recorded as invited by that user; while sign-up is invite-only (FR-01.3), the link doesn't let anyone in who isn't on the invite list. For every three invited people who have each stayed subscribed to a paid plan for a month without a break, the inviter gets one free month; the invited person gets nothing. At most 12 free months a year.
- FR-16.8 A free month moves the inviter's next Paddle payment a month later, at no charge. An inviter without a subscription gets a month of Pro (a grant that ends by itself); one with a plan grant and no subscription keeps the month until they subscribe. The Invite page shows the link, how many signed up and subscribed, the months earned, and the people invited with only the first letter of each address.

### FR-17 Read-only links (owner, 2026-11-19, OQ-103)

- FR-17.1 The owner of a canvas on Pro or up can make a read-only link to it from the Share dialog, choose whether private values are blurred (on by default), copy it, make a new one (the old one stops working at once) or turn it off. A link works only while its owner is on Pro or up.
- FR-17.2 Anyone with the link sees the canvas at `app.dotpane.com/v/<token>` without signing in: its name and its panes, running and refreshing as on the owner's screen. Nothing can be changed: no editing, settings or adding; a pane's storage starts empty and isn't kept; the owner's name and email aren't shown.
- FR-17.3 A viewer's panes call out like the owner's: straight from the viewer's browser when they can (FR-07.7), and through Dotpane only to repeat a GET the owner's own placement made, with the owner's secrets put in on the server. Such a call is kept for 7 days from when it was last made or repeated (OQ-114, LR-12), so a watched link keeps working. Those answers are shared for at least a minute, count against the owner's calls, and at most 240 calls a minute per link go through.
- FR-17.4 A pane added from the Marketplace is not shown on a link (its card says so), and its code is never sent.
- FR-17.5 With blurring on, values a pane marks private (FR-16.3) are blurred in the viewer's browser. It is a courtesy, not protection: the values reach the viewer's browser, and the Share dialog says so.

### FR-18 TV mode (owner, 2026-11-19, OQ-104)

- FR-18.1 A canvas can be shown on a TV or a second screen: from the canvas header (TV mode, signed in, any plan) or from a read-only link (FR-17) with `?tv=1`, which needs no sign-in. Nothing but the canvas is on the screen: no sidebar, header or editing, and the panes are scaled down so the whole canvas fits without scrolling.
- FR-18.2 TV mode keeps the screen awake where the browser allows it, offers full screen, hides its controls and the pointer after 3 seconds without movement, and reloads itself every 6 hours and when the network comes back.
- FR-18.3 A pane that stops in TV mode is reloaded on its own after a minute.

### FR-19 Alerts from panes (owner, 2026-11-19, OQ-105)

- FR-19.1 A pane can alert its owner with `dash.alert({ title, body, key })`: plain text, a one-line title of up to 80 characters and a body of up to 300. It works while the pane runs on a canvas (including TV mode); from the editor's preview it is only written to the console, and from a read-only link or a pane added from the Marketplace it is refused.
- FR-19.2 An alert with the same `key` as one sent from the same placement in the last 30 minutes is not sent again. A placement sends at most 10 alerts an hour.
- FR-19.3 An alert is kept under Alerts in Account (the latest 50, for 90 days). Dotpane sends no email or message for it (owner, 2026-11-19): a pane that should reach a phone or a team posts to the user's own channel (ntfy, Slack, Discord or any API) with `dash.fetch` and the user's key in a secret slot, which costs Dotpane nothing but the proxy call.
- FR-19.4 If the owner allowed browser notifications for the app, an alert also shows as one when the app isn't the window in front.
- FR-19.5 Account → Alerts shows the latest alerts with the pane and canvas they came from, whether this browser shows notifications with a way to turn them on, and how a pane can reach the user's own channel.

### FR-20 Sharing with people (owner, 2026-11-20, OQ-107)

- FR-20.1 The owner of a canvas on Max or Ultra shares it read-only with people from the Share dialog's People tab: their saved groups and single addresses. They can add and remove people, change the choices below, or stop sharing.
- FR-20.2 Account → Groups: Max saves up to 5 groups of up to 25 addresses each, Ultra 20 of 100; a canvas also reaches up to 25 single addresses (Ultra 100). Changing a group changes every canvas shared with it. The owner sees whether each member has opened something they shared, never whether an address has an account.
- FR-20.3 Every share with people and every read-only link (FR-17) says whose keys its panes use: the owner's (viewers repeat the owner's own GETs, counted against the owner, as FR-17.3) or each viewer's own (viewers sign in; a link on viewers' own keys shows nothing to anyone signed out).
- FR-20.4 People find what is shared with them under Shared with you in the sidebar, on any plan, Free too, and it doesn't count toward their canvases. It is read-only: nothing can be changed, Marketplace panes aren't shown, storage starts empty and isn't kept, and alerts are refused. A share with people names its owner's address; a link never does. Signing in on a link on viewers' own keys adds it to Shared with you.
- FR-20.5 On viewers' own keys, the viewer picks one of their own secrets for each secret slot the panes need (a new secret counts toward their plan) and approves the hosts the panes can reach. The calls are theirs: their secret, their plan's calls a month and a minute, and their plan's minimum refresh. Panes may only read (GET and HEAD).
- FR-20.6 If the owner's change lets the panes reach a host the viewer hasn't approved, the viewer's keys aren't used until they review it and approve it.
- FR-20.7 Each person a share newly reaches gets one email naming the owner and the canvas, with a link to it; at most 200 a day per owner, past which people still find it when they sign in.
- FR-20.8 A viewer can leave a share: it goes from their list and their keys for it are forgotten (their secrets stay). It comes back only if the owner adds them again.
- FR-20.9 While sign-up is invite-only (FR-01.3), an address a canvas is shared with may make an account, on Free.
- FR-20.10 A share whose owner's plan no longer allows it (below Max for people, below Pro for a link) pauses: viewers see why, nothing runs and nothing is deleted, and it comes back with the plan. A message about a limit says whose plan it belongs to.
### FR-21 The public canvas (owner, 2026-11-29, OQ-145)

- FR-21.1 Every account, on every plan, has at most one pane on the public canvas. It is one of the user's own panes (written by them: not a Gallery or Marketplace copy), with a saved version whose manifest names no host and no key. The pane is HTML, CSS and JS only: it can call nothing.
- FR-21.2 Its size comes from its owner's plan, one fixed size each: Free 2 × 2 cells, Pro 4 × 2, Max 4 × 4, Ultra 6 × 4. A cell is 104 px with a 12 px gap, so a pane is drawn at the same size in px on every screen and scaled to fit. If a plan ends, the pane takes the smaller size from the next draw and stays public.
- FR-21.3 Review. The owner sends the pane's latest saved version, frozen, with what they wrote beside it (FR-21.4). Nobody else sees anything until Dotpane approves that version. A newer version waits while the approved one stays public. Dotpane can send a version back with a note, or take a public pane down with a note. The owner can take back what is waiting, and remove their pane.
- FR-21.4 Beside the code: a name, who it is by, one line about it, one https address, and one to three of eleven categories (SaaS, Developer tools, AI, Design, Portfolios, Open source, Newsletters, Games, Services, Shops, Education). A name that reads as Dotpane's own is refused.
- FR-21.5 The wall (owner, 2026-12-05, OQ-160). Every public pane is on the wall, in an order drawn each UTC day, the same for everyone all day; every pane has the same chance at the top whatever its plan. The wall is as wide as the screen: as many cells as fit, each pane at its own size (one wider than the screen is drawn at the screen's width with its shape kept), packed in the day's order; more of the order loads as it is scrolled, and only the panes on or near the screen run. A pane approved during the day takes its place in the order at once; one taken down leaves it. While fewer than 20 panes are public, the free places of a wall at least four rows tall invite a pane: the first free place says "Your pane here", then live Gallery panes that call nowhere and need no key, chosen by Dotpane, in an order drawn each day, are added until the wall holds a dozen panes (growing it if need be) and fill what is left inside it, any place still free inviting a pane too; each marked "From the Gallery" with a link to its Gallery page (owner, 2026-12-06, OQ-161); they are not public panes and are in no count, list or picture. The first rows are the first 24 panes of the order.
- FR-21.6 Under the wall, every public pane is listed, a page at a time, in the wall's order, with a search and the categories. On the wall a category fades the other panes and moves nothing; the list is filtered fully.
- FR-21.7 The operator's desk (`wall` command): what waits for review, show a version (with a page to look at it), approve, send back, take down, the reports, and read the panes' sizes from their plans again (OQ-160). Every decision is written to the audit log.
- FR-21.8 Anyone can open the public canvas, signed in or not. A pane opens into a card with its name, who it is by, its categories and line, and one link: the address its owner gave, opened in a new tab with no opener, with a line that Dotpane has not checked that site. The pane's own code cannot open a link. Anyone can report a public pane.
- FR-21.9 A picture of today's first rows (as many as fit 12 by 6 cells; OQ-160), made in the browser and never uploaded: all of them; or, for a user whose pane is in them today, with their pane sharp and the others blurred, or their pane alone.
- FR-21.10 Counts for the owner (owner, 2026-11-29, OQ-146): their page shows, for today and for the last seven days, how often their pane was shown (loaded into someone's page: the wall, the list or opened), opened, and its link followed. Counts a day only: nothing about who, from where or when in the day.
- FR-21.11 The owner is told by email when Dotpane approves a pane, sends it back, or takes it down, with Dotpane's note. A decision stands when the email cannot be sent.
- FR-21.12 Search engines may list the public canvas: it is the one page of the app that is not marked `noindex`. A pane's link to its owner's site is marked as a link a user gave (`nofollow ugc`).
- FR-21.13 The public site leads to the public canvas (OQ-147): its menu has "Public canvas", and once enough panes are public (20 unless the owner sets another number) the landing page shows today's first rows, running, in place of its demo, with a link to the whole wall. Until then, and whenever the wall can't be shown, the landing page keeps its demo.
- FR-21.15 A public pane is shown while its owner has been seen signed in within the last 90 days (owner, 2026-11-30, OQ-154). After that it waits, on neither the wall nor the list, still approved, and is shown again as soon as its owner signs in, with no new review. A plan ending never removes a pane: it takes the Free size (FR-21.2).
- FR-21.14 In the app's side menu "Public canvas" stands out from the other entries (OQ-148): a tinted row with a second line that says how many panes are on the wall, or that the user's own pane is in today's first rows or on the wall, or, with no wall yet, asks for a pane. Folded to icons, its icon carries a dot. The page it opens says what is on the wall today and has a button to it.

### FR-22 Light and dark (owner, 2026-11-30, OQ-152)

- FR-22.1 The app is light unless the user chooses Dark or "Match my device". The choice is one click away on every page and is kept in the browser it was made in.
- FR-22.2 In dark, every page of the app keeps the contrast the light one has (NFR-04), and panes that use the app's colours follow, also while they are running.

The public site has the same three choices, kept the same way, and is light without JavaScript: `docs/SITE.md`, SITE-19.

### FR-23 A pane's extended view (owner, 2026-12-02, OQ-157)

- FR-23.1 A pane may name an extended size in its manifest (`size.extended`, in cells): at least its default size each way and larger one way, within the largest size a pane may have. A pane that names none behaves as before.
- FR-23.2 On a dashboard the owner chooses how extended views open, for the whole canvas: when the pointer rests on a pane (what a canvas starts with), only from a button in the pane's corner, or not at all.
- FR-23.3 Each placed pane that has an extended view has its own switch, on until its owner turns it off.
- FR-23.4 An extended view opens in place. The pane grows over its neighbours, which fade back and do not move, towards where there is room and never past the part of the canvas on screen. It is the same running pane, resized and told so: nothing is loaded again and it gains nothing it may reach. By the pointer it opens after resting on the pane for 0.4 s and closes when the pointer leaves. The corner button opens it by a click, a tap or the keyboard; it then closes from its own button, a press outside it, or Esc. A pin keeps it open, and a pinned pane can be moved over the canvas by its six dots or the arrow keys; where it was moved to is not kept, and the canvas's layout never changes. Several can be pinned at once.
- FR-23.5 Extended views are for looking: there are none in Edit mode, in TV mode, on a board, or for a pane that is not running. Only the user opens one: a pane's code cannot open, pin or move itself.
- FR-23.6 On a read-only link and on a canvas shared with people, extended views open as the canvas's owner set them. Every plan has them.

### FR-24 The operator desk (owner, 2026-12-02, OQ-158)

For Dotpane's own operators, not for users: the reviews of FR-21.7 and of the Marketplace (LR-51) in a page, beside the commands, which stay.

- FR-24.1 Who gets in. Three things, all needed: the signed-in address is on the operator list, which is a setting of the server and never something a request can change; the usual sign-in by email link; and a one-time code from that operator's authenticator app. A right code opens the desk for that browser's session for 30 minutes; a code is taken once, and at most five are tried in 15 minutes. The operator is emailed each time the desk is opened. To everyone else the desk's page and its routes answer as ones that do not exist.
- FR-24.2 The public canvas. What waits, the oldest first. A version is shown running in the sandbox with no network, at its size on the wall, beside its code (compared with the version that is public, when there is one), what its owner wrote, and a short list of things checked. Approve; send back with a note; take a public version down with a note; read the panes' sizes from their plans again (OQ-160). The owner is emailed as in FR-21.11.
- FR-24.3 The Marketplace. The versions that wait, with the hosts each calls. A version's files and manifest, compared with the version buyers have; the hosts and keys it asks for; its pictures. Approve it (only the newest); remove the listing; stop its seller selling.
- FR-24.4 The reports visitors sent, for both, and a log of what operators did, at the desk and from the commands.
- FR-24.5 The desk decides nothing the commands do not: each decision is the command's own, and is written to the audit log with who made it. Someone else's text is always shown as text, with hidden characters written out.

Not in this build: sending a Marketplace version back with a note (sellers have no place to read one yet), and addresses shown whole (the desk shows `a•••@example.com`).

## 5. Limits (all env-configurable, defaults below)

The defaults below are Pro's. Free and Max set some of them apart (FR-12.7): Free takes the smaller of the configured limit and its own, Max multiplies the configured limit.

| Limit | Free | Pro (configured) | Max | Ultra |
| --- | --- | --- | --- | --- |
| Canvases per user | 1 | 20 | × 2.5 (50) | × 5 (100) |
| Instances per canvas | 6 | 40 | same (40) | same (40) |
| Panes per user | 6 | 100 | × 3 (300) | × 6 (600) |
| Secrets per user | 2 | 50 | × 2 (100) | × 4 (200) |
| Proxy calls a month | 3,000 without a key; with a key 10,000 once, not monthly (OQ-136) | 100,000 | × 3 (300,000) | × 6 (600,000) |
| Proxy calls a minute / in flight | 10 / 3 | 60 / 10 | × 2 (120 / 20) | × 4 (240 / 40) |
| Minimum refresh interval | 5 min | 15 s | same (15 s) | a third (5 s) |
| Marketplace listings | — | — | — | 25 |

The minimum refresh interval paces `dash.refresh` in the pane's frame (the SDK raises a shorter interval to it); it is not enforced on the server. The server enforces the calls a minute, in flight and a month (owner, 2026-11-23, OQ-114, LR-36).

Every plan has the same values for the rest:

| Limit | Default |
| --- | --- |
| Code per version (html+css+js) | 256 KB |
| Manifest size | 16 KB |
| Saved versions kept per pane | the newest 50, and any a placed pane is pinned to (LR-52) |
| Versions saved per account | 60 an hour (`LIMIT_VERSIONS_PER_HOUR`) |
| A placed pane's settings | 32 KB together, as JSON (LR-68) |
| Changes to secrets per account | 120 an hour (LR-52) |
| Cached answers per account | 256 KB each, 32 MB stored an hour, 2 GB received a day (LR-44, LR-46) |
| Alerts per account | 100 an hour, besides 10 per placed pane (LR-52) |
| Licence keys per seller | 10,000 in all, revoked ones included; the same code is never published twice in a row (LR-52) |
| Secret value size / hosts per secret | 8 KB / 10 |
| Storage per instance / per value / keys | 256 KB / 64 KB / 100 |
| Proxy timeout / max response / max request body | 10 s / 2 MB / 256 KB |
| Magic link requests | 5 per hour per email and per IP |
| MCP access tokens / calls | 10 per user / 60 a minute per token and 2,000 a day per user; 30 failed token checks a minute per IP |

## 6. Non-functional requirements

- NFR-01 Security: all `SEC-*` invariants in TDD §11 hold and are tested.
- NFR-02 Performance: the proxy adds ≤ 150 ms p95 over the upstream's own latency at 50 req/s. A canvas with 20 panes is interactive in ≤ 3 s on a mid-range laptop (cold cache, excluding upstream API time).
- NFR-03 Browsers: latest two versions of Chrome, Edge, Firefox, Safari. Desktop first; phones view-only.
- NFR-04 Accessibility: keyboard reachable, visible focus, labelled controls, axe has no serious or critical violations.
- NFR-05 Data: daily Postgres backups with a tested restore. Infisical backed up the same way.
- NFR-06 Privacy: no third-party analytics in Phase 1.

## 7. Out of scope for Phase 1

Sharing canvases as editable pages (pictures are FR-16, read-only links FR-17, read-only shares with people FR-20), payments between users (the Marketplace, FR-15, lists panes that sellers sell on their own stores; Dotpane never takes part in a sale), paid components and licence keys (plans and their limits are FR-12, added later), AI pane generation by Dotpane (a Max user's own agent can build panes through MCP, FR-14), server-side handlers, schedules/cron for users, WebSockets/push/webhooks, teams, version pinning UI, mobile layout editing, final visual design language, internationalisation.

The public site at `dotpane.com` is a separate static service with its own specification, `docs/SITE.md` (owner decision, 2026-11-11). It was out of scope here and still adds nothing to the app, except the payment path the owner added on 2026-11-14 and the plans of 2026-11-17 (FR-12). There is no free trial: the Free plan replaced it (OQ-93).
