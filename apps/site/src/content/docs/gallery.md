---
title: 'The Gallery: more than 400 ready-made panes — Dotpane Docs'
description: 'Ready-made panes by Dotpane: add one to a canvas in a step, what each pane page tells you, Max panes, what a Gallery pane can cost you, and how to find one.'
date: 2026-11-16
updated: 2026-11-24
heading: The Gallery
group: Start
order: 4
related:
  - /docs/keys
  - /docs/import-export
  - /pricing
---

The Gallery is a set of ready-made panes written by Dotpane. It is inside the app: open **Gallery** in the sidebar. There are more than 400 panes for every plan, and each one has an extended Max version. You can also look through all of them on this site, in the [Gallery](/gallery), before you sign in.

A Gallery pane is an ordinary pane. It runs in the same sandbox, calls only the hosts its manifest lists, through the same proxy, with only the keys you choose for it. You don’t have to write any code to use one.

## Use a pane

Choose a pane to open its page. Beside what the pane does, the page has the little there is to fill in:

1. **Name.** The name the pane gets in **My panes**. It starts as the Gallery pane’s name.
2. **Put it on.** Pick one of your canvases, or **Only My panes, no canvas yet**.
3. **Settings and keys.** With a canvas picked, the page also shows the pane’s settings and the keys it needs, so the pane is placed ready to run. A key you already have for its service is chosen for you, and **Paste a new key…** saves one without leaving the page. Without a canvas, you choose them later, when you add it to one.

Choose **Use this pane**. Dotpane copies the pane into **My panes** as version 1 and, if you picked a canvas, places it there in the first free spot. If the pane can’t be placed, nothing is kept.

You can also start from a canvas. Its **Add pane** dialog searches your own panes and the Gallery together: pick a Gallery pane, fill in what it needs on the right, and choose **Add to canvas**.

## Your copy on Pro and on Max

The Gallery doesn’t show a pane’s code. What you can do with your copy depends on your plan:

- **On Pro**, the copy is locked. You can place it, choose its settings and keys, rename it and delete it. **My panes** says which canvases it is on, but the editor doesn’t open its code.
- **On Max**, the copy opens in the editor like any pane you wrote. You can read its code, change it and save new versions.

If you leave Max, your copies lock again, with any changes you made. They keep running on your canvases.

A copy runs in your browser like every pane, so its code does reach your browser. The lock is about editing in Dotpane; it doesn’t hide the code from someone who looks for it.

## Max panes

Each Gallery pane has an extended version for the Max plan. Max versions add things like:

- more history, with charts;
- several items at once, such as several repositories, services or cities;
- actions with your own key, such as re-running a failed workflow, moving a card, starting a timer, closing an issue or rebooting a server.

Everyone sees Max panes in the Gallery, marked **Max**. Only a Max user can add one; on Pro the button reads **Get Max to use it** and opens **Plan and billing** in Settings, where you switch plans. A Max pane’s page links to the pane it extends, and a pane’s page links to its Max version.

A Max pane you added keeps running if you leave Max. It is locked, like any other copy on Pro. Plans and prices are on the [pricing page](/pricing).

## What a pane’s page tells you

A pane’s page opens with a picture of it. Before you use it, the page tells you:

| Row          | What it says                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------- |
| Needs        | The key it needs, by its service’s name, and whether you already have one; or **No key**.          |
| Calls        | The only hosts it can call, or **Nothing outside Dotpane** for a pane that makes no calls.          |
| Updates      | How often it fetches new data, or **Never calls out**.                                            |
| Size         | Its size on the grid.                                                                             |
| Settings     | The settings you can change on the canvas, when it has any.                                       |
| How it works | What it does, step by step: what it asks for, how often, and what it does with the answer.        |

The hosts are the pane’s manifest `network`, so the pane can’t call anything else. If it needs a key, the [Keys](/docs/keys) page shows how to add one and choose the hosts it may go to.

## What a Gallery pane can cost you

Every Gallery pane is one of three kinds, so none of them runs up a bill you didn’t expect:

1. **No network at all.** The pane runs entirely in your browser and makes no calls. 276 of the 836 panes, counting both versions, are like this.
2. **Your own key, for a fixed host.** The pane calls one service with your key. The service bills you as it always would, on your own account with it. Dotpane adds no charge.
3. **A free public API that needs no key** and allows commercial use. These panes refresh every 10 minutes or slower and use the proxy’s cache, so they ask the API as little as they can.

Calls a pane makes count towards your account’s API calls, like the calls of any pane. The [limits](/docs/limits) page has the numbers.

## Services outside Dotpane

Most Gallery panes show data from a service Dotpane doesn’t run. Each pane’s page says which kind it is under **How it works**:

- **A pane that uses your key** uses your own account with that service. The service’s plan, limits, charges and terms apply to you, and its calls count against your allowance there as well as against your Dotpane calls. Some APIs are only on a paid plan of the service; when that is the case, the pane’s page says so under **Good to know**.
- **A pane with no key** uses a free public service. Its data, limits and terms are its own. Everyone who uses it through Dotpane shares it, so if it slows down, limits Dotpane or stops answering, the pane shows the last answer it had or stops working.

Services change: an API is retired, a free plan shrinks, a limit tightens. When that happens to a Gallery pane, we update the pane or remove it from the Gallery. A copy you already added keeps the code it had, so it may stop working until you replace it. Your Dotpane plan covers Dotpane only, not what another service charges. The [Terms](/terms) cover this in **Services outside Dotpane**.

## Find a pane

- **Search.** One field matches names, descriptions and tags, so a service’s name finds its panes.
- **Everything**, **Works without a key** and **Uses a key I have** narrow the list. A pane that works without a key runs as soon as you add it.
- **Topics** are the most used tags, one choice away; **More topics…** shows the rest.
- **Max.** Searching for “max” finds the Max panes.

## Services the panes connect to

Gallery panes connect to more than 200 services. Some of them, by group:

- **Developer:** GitHub, GitLab, Bitbucket, Codeberg, CircleCI, Buildkite, Codecov, Snyk, SonarCloud, Vercel, Netlify, Sentry, npm, PyPI, RubyGems, crates.io, NuGet, Homebrew, pub.dev, jsDelivr, Docker Hub, Hugging Face, Stack Overflow, WakaTime.
- **Ops and cloud:** Cloudflare, Railway, Fly.io, Render, Supabase, Neon, DigitalOcean, Hetzner, Vultr, Linode, Heroku, Koyeb, Northflank, Turso, bunny.net, ngrok, Terraform Cloud, Bitrise, Codemagic, Datadog, New Relic, Honeycomb, Axiom, Rollbar, BugSnag, PostHog, Checkly, Hyperping, Opsgenie, Statuspage, PagerDuty, incident.io, Better Stack, UptimeRobot, Healthchecks.io, and the status pages of about 20 services.
- **Business:** Stripe, Paddle, Lemon Squeezy, Gumroad, Polar, RevenueCat, HubSpot, Pipedrive, Intercom, Front, Attio, Copper, Square, Typeform, Tally, Jotform, PandaDoc, Baremetrics, Plain, Invoice Ninja, Calendly, Cal.com, Kit, Buttondown, beehiiv, MailerLite, SendGrid, Postmark, Resend, Brevo, Loops, Customer.io, Slack, Discord, Telegram, Open Collective, Plausible.
- **Productivity:** Notion, Linear, Todoist, Airtable, Trello, Asana, ClickUp, Coda, monday.com, Shortcut, Harvest, Clockify, Wrike, Smartsheet, Baserow, NocoDB, RescueTime, Everhour, Motion, Amazing Marvin, Plane, ZenHub, Raindrop.io, Readwise, Fastmail, Habitica, Google Calendar (through its ICS link).
- **Money:** Finnhub, CoinGecko, Etherscan, Helius, mempool.space, Manifold, gold-api.com, FRED, the US Bureau of Labor Statistics, Eurostat, YNAB, Lunch Money, Wise, Mercury, US Treasury data.
- **Media and learning:** Last.fm, Steam, YouTube, TMDB, Trakt, Discogs, Hardcover, itch.io, Bluesky, WaniKani, ListenBrainz, Unsplash, Chess.com, Lichess, Wordnik, DeepL, Wiktionary, TVmaze, RAWG, Open Trivia DB, The Met, the Art Institute of Chicago, the Cleveland Museum of Art, the Rijksmuseum, football-data.org, balldontlie, API-Sports, TheSportsDB, PandaScore.
- **World:** OpenWeather, the US National Weather Service, OpenAQ, USGS, NASA, NOAA, the US EPA, NSIDC, the US Drought Monitor, Electricity Maps, Google Pollen, Open Charge Map, Tankerkönig, TfL, MBTA, BART, CTA, WMATA, NS, Deutsche Bahn, Swiss public transport, Digitransit, Trafiklab, Transport for NSW, GBIF, World Bank, ENTSO-E, UK Carbon Intensity, Wikipedia, Hacker News, arXiv, OpenAlex, PubMed, Europe PMC, Crossref, USDA FoodData Central, The New York Times, Product Hunt.

And panes that need no service at all:

- **Tools:** QR codes, JSON, YAML, SQL, JWTs, IDs, diffs, subnets, file permissions, semver, regular expressions, cron expressions, colour contrast, gradients, hashes.
- **Home:** meals, shopping, habits, plants, chores, debts, car upkeep, pets, a baby log, warranties, the pantry, envelopes, savings goals, fitness timers and logs.
- **Games:** sudoku, a mines grid, four in a row, solitaire, checkers, reversi, gomoku, mancala, nonograms, sea battle, the Game of Life.

If you are on Max and want a pane that is close to one in the Gallery, use it and change the copy. You can also [export it](/docs/import-export) to keep a file of your version.
