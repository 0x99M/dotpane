---
title: 'Ready-made dashboard panes: a tour of the Dotpane Gallery'
description: 'More than 400 ready-made panes, each with a Max version: how a Gallery pane works, the cost rules every pane follows, and how to move your own panes.'
date: 2026-11-16
updated: 2026-11-27
summary: More than 400 ready-made panes, each with a Max version. How they work, what they cost, and a few pairs side by side.
tag: Guide
related:
  - /docs/gallery
  - /docs/import-export
  - /blog/ai-agent-build-dashboard-mcp
  - /blog/homepage-dashy-homarr-glance-compared
---

Most dashboards start with the same handful of things: is the deploy green, how much money came in, what is assigned to me, what is the weather. Writing each of those as a pane is a good exercise once. After that you want them ready-made.

That is what the [Gallery](/gallery) is. It is a part of the Dotpane app with more than 400 panes written by us, each with an extended Max version, for the services people check most. This post explains how a Gallery pane works, the rules every one of them follows about cost, and what the Pro and Max versions of a few look like side by side.

## How a Gallery pane works

Open **Gallery** in the sidebar and search by name, description or tag. **Works without a key** shows only the panes that need no key, **Uses a key I have** the ones you can run with what you already added, and searching “max” finds the Max versions.

Each pane has a page that says what it needs before you add it:

- **Needs**: which key it needs, by its service’s name, and whether you already have one. Where you choose the key, its label says what it must allow, such as “GitHub token with Actions read access”.
- **Calls**: the only hosts it can reach, written as “api.github.com and nothing else”. This is the pane’s manifest, and Dotpane’s proxy refuses any other host.
- **Updates**: how often it asks for new data.
- **Size** and **Settings**: its default size on the grid, and what you can set, such as a repository or a city.
- **How it works**: the steps, in plain words. For the GitHub Actions pane: ask GitHub for the 15 newest runs, mark each passed, failed, running, queued or cancelled, show the workflow, branch, start time and duration.

**Use this pane**, on the pane’s page, copies it into **My panes** under a name you choose. On the same page you can place it on a canvas, fill in its settings and pick the keys it needs; a key you already have for its service is chosen for you. The copy is yours: a later change to the Gallery never changes it, and it counts towards your plan's panes. On a canvas, the **Add pane** dialog searches the Gallery too: a pane without keys goes on with one click.

On Pro you use a Gallery pane as it is. On Max you can also open its code in the editor and change it.

## The cost rules

A Gallery pane must never cost you or Dotpane money you didn’t expect. Every one follows one of three rules:

1. **No network at all.** 138 of them run entirely in your browser: tools, games, trackers, calculators. They call no API, so they need no key and reach no host.
2. **Your own key, for a fixed host.** The pane calls one provider’s API with your key, injected by Dotpane’s proxy. If the provider charges, it charges you, on your own account, at your own plan’s rates. Dotpane never puts a key of its own in a pane.
3. **A free public API with no key, that allows commercial use.** For example the US Geological Survey’s earthquake feed. These panes refresh every 10 minutes or slower, and ask Dotpane’s proxy to keep each answer, so many people using the same pane don’t add up to a flood of calls to someone’s free service.

Whichever rule a pane follows, its calls count against your plan’s API calls like any pane’s: 100,000 a month on Pro and 300,000 on Max, and on Free 10,000 calls with your keys, once.

## Pro and Max, side by side

Every Gallery pane comes as a pair. The Pro pane is for every plan. The Max pane extends it: more history and charts, several items at once (several repositories, services or cities), and actions that use your own key, such as re-running a workflow or rebooting a server. Every user sees the Max panes, marked Max; only a Max user can add one.

A few pairs:

<div class="table">
<table>
<thead><tr><th scope="col">Pro</th><th scope="col">Max</th></tr></thead>
<tbody>
<tr><th scope="row">Workflow runs: the 15 newest GitHub Actions runs of a repository, with status and duration. Every 5 minutes.</th><td>Actions health: 50 runs grouped by workflow, each with its success rate, median duration and a bar per run, and a Re-run button for failed runs. Re-running needs a token that can write Actions.</td></tr>
<tr><th scope="row">Earthquakes: recent earthquakes from the USGS, newest first, with magnitude, place and depth. No key, every 10 minutes.</th><td>Earthquake map: the week’s earthquakes as dots on a world map, filters by size and time, and a “near you” mode that lists quakes within a radius of a place you set.</td></tr>
<tr><th scope="row">Hetzner servers: the servers of a Hetzner Cloud project, with state, location, type, address and monthly price.</th><td>Hetzner monitor: CPU and network charts for a server, its traffic against the monthly allowance, and reboot, shut down and power buttons. Each asks for a second click, and the token needs write access.</td></tr>
<tr><th scope="row">Stripe subscriptions: MRR and ARR, active, trialing and past-due subscriptions, and the newest ones.</th><td>Stripe subscription trends: the MRR trend, new against churned per month, MRR by plan, trials ending soon and subscriptions at risk.</td></tr>
<tr><th scope="row">Weather: current conditions and today’s high and low for a city, from OpenWeatherMap with your free key.</th><td>Weather planner: five days for several places, with a temperature and rain-chance chart and a row per day.</td></tr>
<tr><th scope="row">Sudoku: a new 9×9 puzzle with a single solution, made in the pane, with a check button. No network.</th><td>Sudoku studio: four levels, pencil marks, hints, undo, a timer, and your best times kept in the pane’s storage.</td></tr>
</tbody>
</table>
</div>

A Max pane’s page lists its hosts like any other, and a few reach more than their Pro pane: the Hacker News pane adds Algolia’s Hacker News search, for example. Where a Max pane can act, the label of its key says which permission the key needs, such as “GitHub token with Actions read and write access”. You decide whether to give a key that permission.

If you leave Max, a Max pane you already added keeps running, and so do your Gallery copies. Their code locks again until you come back.

## What the panes connect to

More than 200 services, among them:

- **Developer:** GitHub, GitLab, CircleCI, Buildkite, Codecov, Vercel, Netlify, Sentry, npm, PyPI, Docker Hub, Hugging Face.
- **Ops and cloud:** Cloudflare, Railway, Fly.io, Render, Supabase, Neon, DigitalOcean, Hetzner, Datadog, PagerDuty, UptimeRobot, and the status pages of about 20 services.
- **Business:** Stripe, Paddle, Lemon Squeezy, Gumroad, RevenueCat, HubSpot, Pipedrive, Intercom, Calendly, Cal.com, Plausible.
- **Productivity:** Notion, Linear, Todoist, Airtable, Trello, Asana, ClickUp, Harvest, Clockify, Readwise, Google Calendar (through its ICS link).
- **Money:** Finnhub, CoinGecko, Etherscan, mempool.space, FRED, YNAB, Lunch Money, Wise.
- **Media and learning:** Last.fm, Steam, YouTube, TMDB, Trakt, Discogs, Bluesky, WaniKani, Chess.com, Lichess.
- **World:** OpenWeather, the US National Weather Service, OpenAQ, USGS, NASA, NOAA, TfL, the World Bank, Wikipedia, Hacker News, arXiv.

And the browser-only panes: tools such as QR codes, JSON, regular expressions, cron expressions, colour contrast and hashes; home panes for meals, shopping, habits, plants and chores; and games, including sudoku, four in a row and the Game of Life.

## Moving your own panes: export and import

The Gallery is one-way: Dotpane’s panes into your account. On Max you can also move your own panes, between accounts or to another Max user, as a file.

**My panes → Export panes…** (in the “more” menu at the top): choose some panes, or all of them, and one JSON file downloads, named `<pane-name>.dotpane.json` for one pane or `dotpane-panes-<date>.dotpane.json` for several. It holds each pane’s name and its four files as the editor has them, which is the current draft. It never holds keys, which key a pane uses, settings, storage or canvases.

```json
{
  "format": "dotpane.panes",
  "version": 1,
  "exportedAt": "2026-11-16T09:30:00.000Z",
  "panes": [
    {
      "name": "Support queue",
      "gallerySlug": null,
      "html": "<p id=\"count\"></p>",
      "css": "#count { font-size: 2rem; }",
      "js": "const res = await dash.fetch(…); …",
      "manifest": "{ \"name\": \"Support queue\", \"network\": [\"api.example.com\"], … }"
    }
  ]
}
```

The files are shortened here; a real export holds them in full. Keys the format doesn’t know are refused on import.

**My panes → Import panes…**: choose a file, and before anything is added, the dialog lists each pane with the hosts it can reach. Then it adds every pane in the file or none. Each pane is checked like a draft and counts against your plan's panes. One with a valid manifest arrives as version 1, ready for a canvas; otherwise it arrives as a draft to fix.

A file holds at most 100 panes and 2 MB, and an export that would be bigger is refused, so every file Dotpane writes can be imported again. A Gallery copy keeps its link to the Gallery pane, so it locks again off Max like any copy.

Import only files you trust. An imported pane runs like any pane: in the sandbox, calling only the hosts its manifest lists, through the proxy, with only the keys you choose for it. The import dialog shows those hosts so you can decide before it runs.
