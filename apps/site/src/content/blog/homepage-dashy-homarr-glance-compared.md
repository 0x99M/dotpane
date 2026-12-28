---
title: 'Homepage vs Dashy vs Homarr vs Glance: which one to pick'
description: 'Four self-hosted dashboards, from their own docs: how each is set up, where its API calls run, where your keys end up, and what each one is good for.'
date: 2026-12-14
summary: Setup, where the API calls run and where the keys end up, tool by tool, and how to choose.
tag: Guide
related:
  - /blog/cors-error-fetch
  - /blog/hide-api-key-frontend-javascript
  - /blog/free-dashboard-tools-compared
  - /gallery
---

Homepage, Dashy, Homarr and Glance are the four names that come up together when people choose a start page or dashboard to run on their own server. All four are free and open source, and all four show links and live data from other services. They differ in how you set them up, and in a detail that matters more than it looks: whether a widget's API call is made by your server or by the visitor's browser.

This post compares them from their own READMEs and docs, read on 14 December 2026. We make Dotpane, a hosted tool for a related job. It is at the end with what it doesn't do, and it is not a self-hosted option.

## The four, side by side

| | Homepage | Dashy | Homarr | Glance |
| --- | --- | --- | --- | --- |
| License | GPL-3.0 | MIT | Apache-2.0 | AGPL-3.0 |
| Set up with | YAML files, or Docker labels | A YAML file, also editable in the page | Drag and drop in the page, no YAML | YAML files |
| Integrations it names | "Over 100" | Widgets for many services | "80+" | Feeds, weather, Docker, server stats and more |
| Your own API | Custom API widget | Not checked for this post | Not named in its README | `custom-api` widget with your own HTML |
| Where API calls run | Its server ("proxied") | The browser, or its server with `useProxy` | Not stated in its README | Its server |
| Sign-in | Optional OIDC or password | OIDC (e.g. Keycloak) or basic auth | OIDC or LDAP | Username and password |

Sources for each row are in the sections below. Check them again before you rely on a detail: these projects change often.

## Homepage

Homepage describes itself as "a highly customizable homepage (or startpage / application dashboard) with Docker and service API integrations" ([GitHub](https://github.com/gethomepage/homepage)). It is set up "via YAML files or through docker label discovery", and lists "over 100 service integrations".

The line that matters for keys: "All API requests to backend services are proxied, keeping your API keys hidden" ([README](https://github.com/gethomepage/homepage)). For an API it has no integration for, the [Custom API widget](https://gethomepage.dev/widgets/services/customapi/) takes a URL, a method, headers and a list of fields to show, refreshing every 10 seconds unless you set `refreshInterval`.

Sign-in is opt-in: "an optional built-in OIDC login flow or simple password login". The README also says that if Homepage is reachable from an untrusted network, it "must sit behind a reverse proxy (and/or VPN) that enforces authentication, TLS, and strictly validates Host headers".

Good for: a home server with many services that already have an integration, configured in files.

## Dashy

Dashy is "a self-hostable personal dashboard built for you", under the MIT license ([GitHub](https://github.com/Lissy93/dashy)). Its config is one YAML file, `./user-data/conf.yml`, and "the config can also be edited and saved directly through the UI". It supports single sign-on with Keycloak or any OIDC provider, and a basic sign-in with a read-only guest role.

Dashy's widgets can call APIs from the browser. The [widgets docs](https://dashy.to/docs/widgets) say "widget options are sent to the browser", and offer `useProxy: true`, which "makes the lookup happen from Dashy's server instead of your browser". The same docs suggest `useProxy` "to bypass CORS restrictions", and say some widgets can take a key from an environment variable "to avoid storing secrets in plaintext".

So with Dashy, check two things per widget: whether the API allows browser calls, and whether a key in its options would reach everyone who opens the page. If a widget shows a CORS error, [what causes a CORS error on fetch](/blog/cors-error-fetch) explains why the browser blocks it and why the server-side proxy fixes it.

Good for: a start page you want to edit in the page itself, with many themes and layouts.

## Homarr

Homarr calls itself "a modern and easy to use dashboard", under the Apache License 2.0 ([GitHub](https://github.com/homarr-labs/homarr)). It is the one without config files: "Easy and fast app management - no YAML involved", with "an extensive drag and drop grid system". The README lists "80+ integrations", sign-in through OIDC or LDAP, and "Safe encryption using BCrypt and AES-256-CBC for your valuable data".

Its [Docker install docs](https://homarr.dev/docs/getting-started/installation/docker) recommend Docker Compose and a `SECRET_ENCRYPTION_KEY` that you must keep unchanged, along with the `/appdata` folder that holds its database and configuration.

Its README doesn't say whether integrations call their services from the server or the browser; if a key is involved, check that in its docs for the integration you need.

Good for: people who would rather click and drag than edit YAML, with services it has integrations for.

## Glance

Glance is "a self-hosted dashboard that puts all your feeds in one place", under the AGPL-3.0 ([GitHub](https://github.com/glanceapp/glance)). It leans towards reading: RSS, subreddits, Hacker News, weather, YouTube uploads, plus Docker and server stats. It ships as a single binary under 20 MB, or with Docker. "Configuration is done through YAML files".

Its calls run on the server. The `custom-api` widget's URL "must be accessible from the server that Glance is running on", and it accepts headers and a template in HTML and Go's template language ([configuration docs](https://github.com/glanceapp/glance/blob/main/docs/configuration.md)). Keys can stay out of the file itself: "Inserting environment variables is supported anywhere in the config", with `${ENV_VAR}`. Each widget has a `cache` duration, and the README says "information is only fetched upon loading the page and then cached". Sign-in is a username and password set under `auth`.

Good for: one page of feeds and a few numbers you read each morning, with very little to run.

## Where the API call runs, and why it matters

A dashboard widget that shows live data makes an API call. Either your dashboard's server makes it, or the visitor's browser does.

- **From the server** (Homepage, Glance, Dashy with `useProxy`): the API key stays on your server, and CORS doesn't apply, because only browsers enforce it ([MDN: CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)).
- **From the browser** (Dashy widgets without `useProxy`): the API must allow calls from your dashboard's origin, and anything in the request, a key included, is visible to whoever opens the page ([why a key in browser code isn't hidden](/blog/hide-api-key-frontend-javascript)).

On a home network that only you can reach, the second case may be fine. Once the dashboard is reachable from outside, it matters.

## How to choose

- **You want to click, not edit files:** Homarr.
- **Many self-hosted services, configured in files, keys kept on the server:** Homepage.
- **Edit in the page, lots of looks to choose from:** Dashy, with `useProxy` on widgets that carry a key.
- **Feeds and a few custom numbers, as light as possible:** Glance.

All four can be tried in an hour with Docker on a spare machine. The quickest test is the one widget you care about most: set it up in each and see which one shows it the way you want.

## Where Dotpane fits

Dotpane, which we make, is a different kind of tool for an overlapping job: a hosted canvas of panes, small HTML, CSS and JavaScript components that you write or paste, or add ready-made from the [Gallery](/gallery). A pane's call with a key goes through Dotpane's servers, which add the key, so the browser never sees it ([how dash.fetch works](/docs/dash-fetch)).

What it doesn't do, for someone choosing between the four above:

- **It is not self-hosted.** It runs at app.dotpane.com; you can't install it on your own server.
- **It can't reach your home network.** A pane may call only hosts that resolve to a public address, over `https`, so a service on `192.168.x.x` or a `.local` name is out of reach ([manifest rules](/docs/manifest)).
- **It needs code for anything the Gallery doesn't have.** It is not a drag-and-drop tool.
- **The Free plan is small:** one canvas, six panes and 10,000 calls with a key, once ([limits](/docs/limits)).

If your dashboard is mostly about services inside your home network, one of the four above is the better fit.
