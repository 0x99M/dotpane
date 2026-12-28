---
title: 'Smashing dashboard alternatives, now that Dashing is archived'
description: 'Smashing last shipped in 2022. Grafana, Glance, Geckoboard and Dotpane compared from their own docs, and where Mozaik, Tipboard and Freeboard stand.'
date: 2026-12-21
updated: 2026-12-28
summary: Where Smashing stands, four alternatives from their own docs, and which one fits a TV dashboard you code yourself.
tag: Guide
related:
  - /blog/dashboard-on-office-tv
  - /blog/homepage-dashy-homarr-glance-compared
  - /blog/free-dashboard-tools-compared
  - /docs/tv-mode
---

Smashing is the community fork of Shopify’s Dashing: a Ruby framework for dashboards on office TVs, with widgets you write in HTML, SCSS and CoffeeScript and jobs that fetch the data. It is still on RubyGems, but its last release was in December 2022 and its last commit in March 2023. If you are choosing a tool now, the right alternative depends on what you liked about it. For widgets in your own code, look at Glance or Dotpane. For metrics and graphs from data sources, Grafana. For no code at all, Geckoboard. Mozaik, Tipboard and Freeboard, the open-source dashboards often named next to Smashing, are no longer maintained either.

This post compares them from their own READMEs and docs, read on 21 December 2026. The older dashboards and Grafana’s playlists were added on 28 December 2026, with dates read from their repositories that day. We make one of the tools, Dotpane. Its limits are stated with the others.

## Where Smashing and Dashing stand

- **Dashing** was made at Shopify “for displaying custom dashboards on TVs around the office”. Its maintainer wrote in April 2016 that it was “no longer being actively maintained”, as Shopify had moved much of its own use to Datadog ([Dashing issue 711](https://github.com/Shopify/dashing/issues/711)). The repository is now archived. Its README still points to a maintained fork at `dashing-io/dashing`, which GitHub answers with a 404 ([Dashing README](https://github.com/Shopify/dashing)).
- **Smashing** calls itself “the spiritual successor to Dashing”, MIT-licensed, built on Sinatra ([Smashing README](https://github.com/Smashing/smashing)). Its latest version on RubyGems is 1.3.6, published 8 December 2022 ([RubyGems](https://rubygems.org/gems/smashing/versions)); the newest commit on its default branch is from 10 March 2023, and the repository is not archived.

How it works, from its wiki and code: a widget is three files, HTML, SCSS and CoffeeScript, and the widgets are “powered by batman.js” ([Smashing wiki](https://github.com/Smashing/smashing/wiki)). A job is Ruby that runs on a schedule, for example `SCHEDULER.every '2s' do … end`, and calls `send_event` with the widget’s id and its data ([sample job](https://github.com/Smashing/smashing/blob/master/templates/project/jobs/sample.rb)). Anything else can push data in with an HTTP POST to `/widgets/<id>` carrying an `auth_token` ([pushing data](https://github.com/Smashing/smashing/wiki/How-to:-post-data-to-your-dashboard-and-widgets)).

Its wiki gives three reasons people chose it over hosted tools: your own sign-in, every widget customisable with all the code in version control, and identical widgets kept in sync across dashboards. Those are the things to look for in a replacement.

## The alternatives, side by side

| | Smashing | Grafana | Glance | Geckoboard | Dotpane (ours) |
| --- | --- | --- | --- | --- | --- |
| License or kind | MIT | AGPL-3.0, or Grafana Cloud | AGPL-3.0 | Hosted product | Hosted product |
| Runs on | Your server | Your server, or theirs | Your server | Theirs | Theirs |
| Widgets written in | HTML, SCSS, CoffeeScript | Built-in panels | YAML, with Go templates for your own API | No code: connect a tool, pick metrics | HTML, CSS, JavaScript |
| Your own JSON API | A Ruby job | Infinity data source | `custom-api` widget | Its API, or a spreadsheet | `dash.fetch` from the pane |
| Push data in | Yes, HTTP POST | Not checked for this post | Not checked for this post | Yes, its API | No: panes fetch on a timer |
| For a TV | Made for it | Kiosk mode and playlists | Not checked for this post | Says it shows on TVs | TV mode |

Sources for each column are in the sections below.

**Grafana.** AGPL-3.0 on GitHub, or hosted as Grafana Cloud. It draws dashboards from data sources. For a plain REST API, the Infinity data source can “query JSON, CSV, TSV, XML, and GraphQL endpoints”, with Basic, Bearer token, API key or OAuth passthrough sign-in ([Infinity docs](https://grafana.com/docs/plugins/yesoreyeram-infinity-datasource/latest/)). For a wall screen, kiosk mode hides “the main menu and top navigation bar of a dashboard” ([Grafana: use dashboards](https://grafana.com/docs/grafana/latest/dashboards/use-dashboards/)). To rotate several dashboards on one screen, a playlist shows them “in a sequence”, each for the interval you set, and can run in kiosk mode ([Grafana: manage playlists](https://grafana.com/docs/grafana/latest/dashboards/create-manage-playlists/)). Grafana is actively developed: its latest release, v13.4.1, came out on 22 December 2026 ([Grafana releases](https://github.com/grafana/grafana/releases)). The strongest choice when your numbers are metrics over time. A widget in your own HTML is not what it is built for.

**Glance.** AGPL-3.0, self-hosted, configured in YAML. Its `custom-api` widget calls a JSON API, with headers for a key and a `cache` time, and renders it with your own HTML in a Go template. Its docs say it “requires some basic knowledge of programming, HTML, CSS, the Go template language” ([Glance configuration](https://github.com/glanceapp/glance/blob/main/docs/configuration.md#custom-api)). The closest in spirit to Smashing’s own widgets, without Ruby. Its latest release, v0.8.9, came out on 25 December 2026 ([Glance releases](https://github.com/glanceapp/glance/releases)). More on it, and on three similar self-hosted dashboards, in [Homepage vs Dashy vs Homarr vs Glance](/blog/homepage-dashy-homarr-glance-compared).

**Geckoboard.** A hosted KPI dashboard, the tool Smashing’s wiki compares itself with. It names “90+ integrations”, says most teams build their first dashboard without coding, and has “an API and spreadsheet support for sending your own metrics into a dashboard”. It lists TVs, Slack, Teams, email and mobile as places to view dashboards ([Geckoboard](https://www.geckoboard.com/)). It has no free plan: “Try Geckoboard completely free for 14 days” ([Geckoboard pricing](https://www.geckoboard.com/pricing/); more in [free plans of dashboard tools, compared](/blog/free-dashboard-tools-compared)). The choice if nobody on the team wants to write widget code.

## Mozaik, Tipboard and Freeboard: where they stand

These three come up often as Smashing alternatives. All three are open source and can still be downloaded, and none of them is maintained today. Each is fine to read for ideas. For a new screen, pick one of the tools above.

- **Mozaik** is “a tool based on nodejs / react / redux / d3” for dashboards, MIT-licensed, with themes, a grid layout and rotation between dashboards ([Mozaik README](https://github.com/plouc/mozaik)). Its newest version on npm, `@mozaik/ui` 2.0.0-rc.2, was published on 31 July 2018 ([npm](https://www.npmjs.com/package/@mozaik/ui)). The last commit to its default branch is from 28 May 2019. The docs site its README links to, `mozaik.rocks`, showed a parked-domain page when we opened it on 28 December 2026.
- **Tipboard**, from Allegro, is “a system for creating dashboards, written in JavaScript and Python”, made for large office screens and licensed under Apache 2.0 ([Tipboard README](https://github.com/allegro/tipboard)). Like Smashing it takes pushed data: you send each tile its data with `POST /api/v0.1/<api_key>/push` ([Tipboard API](https://tipboard.readthedocs.io/en/latest/api.html)). Its README now says “This project is no longer actively maintained”. The last release on PyPI is 1.4.3, from 9 July 2018 ([PyPI](https://pypi.org/project/tipboard/)), and the last commit, from 14 November 2024, edits the README.
- **Freeboard** is an MIT-licensed dashboard builder that can “run entirely in the browser as a single-page static web app without the need for a server” ([Freeboard README](https://github.com/Freeboard/freeboard)). The last commit to its default branch is from 7 March 2018. Its hosted version lived at `freeboard.io`, which on 28 December 2026 refused secure connections and showed a parked-domain page over plain HTTP. Its JSON data source falls back to a proxy at `thingproxy.freeboard.io` when the browser can’t reach an API ([its data source code](https://github.com/Freeboard/freeboard/blob/master/plugins/freeboard/freeboard.datasources.js)). That host no longer resolves, so that fallback fails today.

## The same widget, in Smashing and in Dotpane

A widget that shows the latest Node.js release, as a Smashing job and as a Dotpane pane. These are sketches to compare the shape, not run for this post.

Smashing, `jobs/node_release.rb`, feeding a Text widget with the id `node_release`:

```ruby
require 'net/http'
require 'json'

SCHEDULER.every '5m' do
  uri = URI('https://api.github.com/repos/nodejs/node/releases/latest')
  release = JSON.parse(Net::HTTP.get(uri))
  send_event('node_release', { text: release['tag_name'] })
end
```

Dotpane, the pane’s `component.js`, with `api.github.com` under `network` in its manifest, as in the [dash.refresh example](/docs/dash-refresh):

```js
dash.refresh(300, async () => {
  const res = await dash.fetch('https://api.github.com/repos/nodejs/node/releases/latest');
  if (!res.ok) return;
  const release = await res.json();
  document.querySelector('#version').textContent = release.tag_name;
});
```

The difference that matters: Smashing’s job runs on your server whether or not a screen is on, and anything can push to it. A Dotpane pane fetches only while it is on a screen, and nothing can push to it.

## How to choose

- **Your numbers are metrics over time** (requests, latency, queue length): Grafana.
- **You liked writing widgets, and you run your own server:** Glance, or keep Smashing if it still does the job and you're happy to look after an old Ruby stack.
- **Nobody wants to write code:** Geckoboard.
- **You want widgets in plain JavaScript without running a server:** Dotpane, within the limits below.

Whichever you pick, the hard part of a wall screen is the screen itself: sign-ins that expire, sleep and stale pages. [How to put a live dashboard on an office TV](/blog/dashboard-on-office-tv) covers those.

## Where Dotpane fits

Dotpane, which we make, is a hosted canvas of panes: small HTML, CSS and JavaScript components that you write or paste, or add ready-made from the [Gallery](/gallery). A pane's call with a key goes through Dotpane's servers, which add the key, so the screen never sees it ([dash.fetch](/docs/dash-fetch)). [TV mode](/docs/tv-mode) shows one canvas alone, scaled to the screen, kept awake where the browser allows, and reloaded every 6 hours.

What it doesn't do, for someone leaving Smashing:

- **It is not self-hosted,** and it can't reach your office network. A pane calls only `https://` hosts that resolve to public addresses, so an internal service or a database is out of reach ([manifest](/docs/manifest)). If your Smashing jobs read internal systems, Grafana or Glance on your own server is the better fit.
- **No push.** There is no endpoint to send numbers to a pane. Panes fetch on a timer, while the canvas is open.
- **A screen that stays on needs a read-only link,** which is on Pro and up; on Free, TV mode works from your own signed-in canvas ([TV mode](/docs/tv-mode)).
- **The Free plan is small:** one canvas, six panes, a refresh every five minutes or slower, and 10,000 calls with a key, once ([limits](/docs/limits)).
- **It needs code** for anything the Gallery doesn't have.
