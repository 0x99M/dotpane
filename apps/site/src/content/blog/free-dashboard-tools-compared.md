---
title: 'Free plans of dashboard tools, compared from their own pages'
description: 'Which dashboard tools have a free plan and which only a 14-day trial, read from each vendor’s own pricing page, and a sum for what a paid plan would cost you.'
date: 2026-12-07
updated: 2026-12-08
summary: Free plan, free trial or free to run yourself, tool by tool, and how to work out what you would pay.
tag: Guide
related:
  - /blog/ready-made-dashboard-panes
  - /blog/read-status-page-as-json
  - /blog/what-makes-up-an-api-bill
  - /pricing
  - /changelog
---

"Free dashboard software" covers three different offers: a free plan you can keep, a free trial that ends, and software that is free to run on your own server. Pricing pages put all three behind a "Start free" button, so this post reads each vendor's own pricing page and sorts them out. Every fact below links to the page it comes from, read on 7 December 2026. Prices change: check the page before you decide.

We make one of the tools, Dotpane. It is in the table with the same kind of facts as the others, and its limits are stated at the end.

## How to read a pricing page in five minutes

The method works for any tool, including ones not in this post.

1. **Plan or trial.** Look for "free forever", "always free" or a $0 plan. "Free for 14 days" is a trial, and the page usually says what stops when it ends.
2. **What the free plan caps.** Users, dashboards, data sources, how often data refreshes, how long history is kept, and whether you can share. Sharing is often the line between free and paid.
3. **Per user or flat.** "$14 user/month" grows with your team; "$120 per month" doesn't, until you pass the users or dashboards it includes.
4. **Billed yearly or monthly.** The big number is often the monthly price of a yearly plan. Find the month-to-month price next to it, if there is one.
5. **Currency and tax.** Some pages say prices are in US dollars and exclude VAT. If yours doesn't say, ask before you pay.

## The tools, from their own pages

| Tool | Free option | What the free option limits | Cheapest paid, as printed |
| --- | --- | --- | --- |
| Data Studio (Google; formerly Looker Studio) | Free to use | No limits printed on the page | Data Studio Pro, $9 per user per project per month |
| Grafana Cloud | Free tier, "always free" | 10k metrics series, 50 GB logs, 14-day retention, 3 active users | Pro, from $19 a month plus usage |
| Microsoft Power BI | Free account | Can't publish reports to share | Pro, $14 per user per month, paid yearly |
| Metabase | Free to run yourself (Open Source) | You run the server | Starter (cloud), $100 a month, 5 users included |
| Databox | 14-day trial, no free plan | Trial of the Business plan | Business, $399 a month billed yearly |
| Geckoboard | 14-day trial, no free plan | Trial | Essentials, from $79 a month billed yearly |
| Klipfolio (Klips) | 14-day trial, no free plan | Trial | Base, $120 a month billed yearly |
| Dotpane (ours) | Free plan, no card | 1 canvas, 6 panes, 10,000 calls with a key once | Pro, $9 a month |

Sources and details, tool by tool:

**Data Studio.** Google's page now uses the name Data Studio, and the old Looker Studio address leads there. It says Data Studio "is available at no charge for creators and report viewers". It lists Data Studio Pro at $9 per user per project per month, with a price that "varies depending on the length of the customer's subscription" ([Google Cloud](https://cloud.google.com/data-studio), read 7 December 2026). Pro can be tried for 30 days ([about Pro](https://docs.cloud.google.com/data-studio/about-pro), read 7 December 2026). Good for reports on data already in Google products and spreadsheets.

**Grafana Cloud.** The free tier is "always free" with no card, limited each month to 10k active metrics series, 50 GB of logs, 50 GB of traces and 3 active users of Grafana, with 14 days of retention. Pro starts at a $19 platform fee a month plus what you use, for example from $6.50 per 1k metrics series ([Grafana pricing](https://grafana.com/pricing/), read 7 December 2026). Good for metrics and logs from systems you run.

**Microsoft Power BI.** A free account includes creating reports with Power BI Desktop, a free download, but publishing to share is not included: the page says "Upgrade to Pro or Premium to share reports". Pro is $14.00 per user per month, paid yearly, and Microsoft notes regional prices may differ ([Power BI pricing](https://www.microsoft.com/en-us/power-platform/products/power-bi/pricing), read 7 December 2026). Good for building reports for yourself.

**Metabase.** The Open Source edition costs nothing and you host it yourself. In the cloud, Starter is $100 a month or $1,080 a year with the first 5 users included, then $6 per user a month; cloud plans have a 14-day free trial ([Metabase pricing](https://www.metabase.com/pricing/), read 7 December 2026). Good for questions about a database you already have, if someone can run a server.

**Databox.** No free plan: "Every account starts with a 14-day trial of the Business plan instead", with no card needed; when it ends without payment, data stops syncing. Business is $399 a month billed yearly or $499 billed monthly, flat for up to 10 users ([Databox pricing](https://databox.com/pricing), read 7 December 2026).

**Geckoboard.** No free plan; a 14-day free trial. Essentials is from $79 a month billed yearly, prices in US dollars without VAT ([Geckoboard pricing](https://www.geckoboard.com/pricing/), read 7 December 2026).

**Klipfolio Klips.** No free plan; 14 days free with no card. Base is $120 a month billed yearly or $140 billed monthly, with unlimited users and 3 dashboards ([Klipfolio pricing](https://www.klipfolio.com/pricing), read 7 December 2026).

**Dotpane.** The Free plan has no card and no end date. It has one canvas with up to six panes, two keys of your own, and a refresh every five minutes or slower. You get 10,000 API calls with your keys, once; panes that need no key keep running after that. Pro is $9 a month, or $90 a year ([Dotpane pricing](/pricing), 7 December 2026).

## Free still costs something

A free plan or self-hosted tool moves the cost from a bill to your time:

- **Setting it up:** connecting data, building the first dashboard, learning the tool.
- **Keeping it running:** fixing a broken connection, updating a server you host, rebuilding a chart when an API changes.
- **Hitting a limit:** a free tier that fits today may not fit in six months, and moving later has its own cost.

None of that makes a free plan a bad choice. It makes the comparison a sum with two sides.

## Your own sum

Fill in your numbers. **Estimate. Your numbers will differ.**

**A paid plan, per year**

- Price per month, as printed: ______
- × 12 (or use the yearly price, if you would pay yearly): ______
- × number of people, only if the price is per user: ______
- = **cost per year: ______**

**A free option, per year**

- Hours to set it up: ______
- \+ hours a month to keep it running × 12: ______
- = hours a year: ______
- × your hourly rate, or what that time is worth to you: ______
- \+ server costs, if you host it yourself: ______
- = **cost per year: ______**

A worked example, with **made-up numbers**: a per-user plan at $10 a month for 3 people is 10 × 12 × 3 = $360 a year. A free option that takes 8 hours to set up and 1 hour a month to keep running is 8 + 12 = 20 hours a year. Whether 20 hours of your time is worth more or less than $360 is your call, and it may change once the dashboard exists. These numbers are invented to show the arithmetic, and are not from any tool above.

## Which kind of free fits

- **Reports on data in Google products:** Data Studio.
- **Metrics and logs from servers you run:** Grafana Cloud's free tier.
- **Reports for yourself, not shared:** Power BI's free account.
- **Questions about your own database, with someone to run a server:** Metabase Open Source.
- **A team that wants a finished product and will pay:** the trials of Databox, Geckoboard or Klipfolio, to compare before paying.
- **API data on one page, with code you write or paste:** Dotpane's Free plan.

## What Dotpane doesn't do

Dotpane is a canvas of panes: small HTML, CSS and JavaScript components that call APIs. You write or paste a pane's code, or add a ready-made one from the [Gallery](/gallery). It is not a no-code tool and not a BI tool: there is no query builder, it doesn't connect to a database directly, and charts are what a pane draws. A pane runs in the browser, so it can [alert you](/docs/dash-alert) only while its canvas is open somewhere. On Free, panes refresh every five minutes at most, and calls with a key stop after 10,000 in total. If you need a drag-and-drop report builder, scheduled email reports or SQL, the tools above are built for that.
