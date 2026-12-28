---
title: 'What makes up an API bill, and where to read it'
description: 'The parts of a usage-based API bill, four real price lists read from their own pages, where each shows your usage, and a sum you can do with your own numbers.'
date: 2026-12-14
summary: Units, meters, free allowances and minimums, where each provider shows your usage, and a sum with your own numbers.
tag: Guide
related:
  - /blog/free-dashboard-tools-compared
  - /blog/poll-api-javascript
  - /docs/limits
  - /docs/dash-fetch
  - /blog/one-page-report-from-api
---

A usage-based API bill looks like one number, but it is a sum of several: how much you used of each thing the provider counts, times the price of each, minus what is free, plus any fixed fee. Once you can name those parts, you can read any provider's bill and check it against its usage page.

This post takes four APIs people pay for, reads their prices and usage pages from their own docs (on 14 December 2026), and ends with a sum you fill in yourself. Prices change: check the page before you rely on a number. We make Dotpane; where it fits, and what it doesn't do, is at the end. Nothing here is tax or financial advice.

## The parts of an API bill

1. **The unit.** What the provider counts: requests or events, tokens, messages, compute time. One API can count several.
2. **The meters.** Each counted thing is its own line, with its own price. Input and output tokens are usually two meters, not one.
3. **The price per unit,** often printed per 1,000 or per million units.
4. **The free allowance,** if any: per month, per day, or per meter.
5. **A minimum or fixed fee,** charged even in a quiet month.
6. **Tiers and discounts:** a lower price past a volume, or for a slower mode.
7. **Extras:** fees from third parties, or for features used inside a call.
8. **Currency and tax,** as shown on the invoice.

## Four APIs, from their own pages

| API | What it counts | Price, as printed | Free allowance | Fixed fee |
| --- | --- | --- | --- | --- |
| Google Maps Platform (Geocoding) | Billable events, per SKU | $5.00 per 1,000 (10,001 to 100,000) | 10,000 a month for this SKU | None stated |
| Claude API (Claude Sonnet 5.5) | Input and output tokens, separately | $2 per million in, $10 per million out | None | None; credits bought from $5 |
| Twilio SMS (US long code) | 160-character segments, plus carrier fees | $0.0083 per segment, in or out | None stated | $1.15 a month per leased long code number |
| Cloudflare Workers (Paid) | Requests and CPU milliseconds | $0.30 per extra million requests, $0.02 per extra million CPU ms | 10 million requests and 30 million CPU ms a month | $5 a month minimum |

Read on 14 December 2026 from the pages linked below.

**Google Maps Platform.** Each service is priced “on a cost per billable event”, and usage “is calculated on a monthly basis”. Each SKU has its own free cap each month: 10,000 for most Essentials SKUs, 5,000 for most Pro SKUs and 1,000 for most Enterprise SKUs. Dynamic Maps is $7.00 per 1,000 events and Geocoding $5.00 per 1,000, from 10,001 to 100,000. Volume tiers count usage across all projects on one billing account ([Maps pricing](https://developers.google.com/maps/billing-and-pricing/pricing)).

**Claude API.** Prices are per million tokens, in US dollars. For Claude Sonnet 5.5: $2 per million input tokens, $10 per million output tokens, $2.50 to write to the 5-minute prompt cache and $0.10 per million for cache hits. The Batch API takes 50% off input and output. Web search, a tool used inside a call, is $10 per 1,000 searches on top of tokens, and a search that fails with an error is not billed. There is no free tier: credits are bought from $5 ([Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing)).

**Twilio SMS.** “The base rate to send or receive standard outbound or inbound SMS segments in the US is $0.0083 per 160-character segment.” Carrier fees are added per message, depending on the carrier: for example $0.0035 for AT&T and $0.0045 for an outbound message on T-Mobile. A leased long code number is $1.15 a month, and the page says US A2P 10DLC numbers are “subject to registration onboarding fees”, without the amounts. It mentions volume discounts without listing them ([Twilio US SMS pricing](https://www.twilio.com/en-us/sms/pricing/us)).

**Cloudflare Workers.** The Paid plan has “a minimum charge of $5 USD per month for an account”, with 10 million requests and 30 million CPU milliseconds included each month. Past those, it is $0.30 per additional million requests and $0.02 per additional million CPU milliseconds. Requests to static assets are free. The Free plan allows 100,000 requests a day ([Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)).

Four APIs, four different units. That is why “how many calls do we make?” is rarely enough on its own to predict a bill.

## Where each one shows your usage

- **Google Maps Platform:** the Billing reports page in the Google Cloud console. Its cost table breaks costs down by service ID, SKU ID and project number, and downloads as a CSV. A day there starts at midnight US Pacific Time, not UTC ([Understand your bill](https://developers.google.com/maps/billing-and-pricing/understand-bill)).
- **Claude API:** the Usage and Cost pages of the Claude Console. The same data comes from the Usage and Cost API with an Admin API key: usage can be filtered by API key, workspace and model, and costs come in cents, by day. Usage usually appears within about 30 minutes, and the most recent day of costs can be incomplete ([Usage and Cost API](https://platform.claude.com/docs/en/manage-claude/usage-cost-api)).
- **Twilio:** the Usage Records API, with `ThisMonth` and `LastMonth` lists that return one record per usage category, each with a count, a usage amount and a price. Twilio's docs warn that the records' prices summed may not equal the `TotalPrice` record, and point to a separate article on matching them with billing ([Usage Records](https://www.twilio.com/docs/usage/api/usage-record)).
- **Cloudflare Workers:** Workers & Pages in the dashboard, then the Worker: its metrics show requests and CPU time per execution ([Workers metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/)).

A usage page is not the invoice. Credits, tiers, taxes and the provider's own day boundaries can make the two differ. When they disagree, the invoice is what you pay.

## How to read your own, step by step

This works for any API, including ones not in this post.

1. **List what you pay for.** Look at last month's receipts and card statements for every API with usage-based pricing.
2. **For each, write down the meters.** From its pricing page: what it counts, the price per unit, the unit size (per 1,000? per million?), the free allowance and any minimum fee. Note the date you read it.
3. **Read last month's usage per meter** on its usage page, not just the total.
4. **Do the sum below** and compare it with the invoice. If they are far apart, look for a meter you missed: carrier fees, a monthly number fee, cache writes, a second SKU, a tool used inside calls.
5. **Find what drives the biggest meter.** Most usage pages can split by key, project or workspace. A single key, job or page often accounts for most of it.
6. **Decide what to watch.** One number per provider, read once a week, is often enough to notice a change before the invoice does.

## Your own sum

Fill in one block per meter. **Estimate. Your numbers will differ.**

**One meter**

- Units used last month: ______
- − free units for this meter: ______
- = billable units: ______
- ÷ the price's unit size (1, 1,000 or 1,000,000): ______
- × the price, as printed: ______
- = **this meter's cost: ______**

**The bill**

- Sum of every meter: ______
- \+ minimum or fixed fee, if the meters come to less: ______
- = **your estimate: ______**, next to the invoice: ______

**The time it takes to check**

- Minutes a month spent reading usage pages and invoices: ______
- ÷ 60 × 12 = hours a year: ______
- × your hourly rate, or what that time is worth to you: ______

A worked example, with **made-up numbers** that come from no provider above: an API charges $4 per 1,000 requests, with 5,000 free a month. Last month the app made 12,500 requests. That is (12,500 − 5,000) ÷ 1,000 × 4 = $30. A second meter on the same API, 2 million units at $0.50 per million, adds $1, for $31 before any tax on the invoice.

## Where Dotpane fits

Dotpane, which we make, is a web app for dashboards made of panes: small HTML, CSS and JavaScript components that you write or paste, or add ready-made from the [Gallery](/gallery). Two things in it relate to an API bill.

**Dotpane counts its own calls.** A pane's calls go towards your plan's calls a month: on Free, 10,000 calls with a key, once; then 100,000, 300,000 or 600,000 a month on Pro, Max and Ultra. A call counts when it goes out to the API, even if the API then fails. The Usage page shows how many calls you have made this month and how many the cache answered ([limits](/docs/limits)). With the `cache` option, a repeated `GET` can be answered from Dotpane's cache for up to an hour, and such an answer doesn't go out to the API at all ([dash.fetch](/docs/dash-fetch)). For an API that charges per request, that can help keep a dashboard's own calls down.

**A pane can show a usage number you choose.** If a provider has a usage API, such as Twilio's Usage Records or Claude's cost report, a pane you write can call it with your key and show this month's figure next to your other panes. Dotpane adds the key on its servers, so the browser never sees it. There is no ready-made Gallery pane for these, and we haven't run one against a real account, so check the field names against the provider's docs. One caution: Claude's cost report needs an Admin API key or another credential with admin rights over the organization, which can do much more than read costs. Think twice before storing a key like that anywhere, Dotpane included.

What it doesn't do:

- **It doesn't read your invoices** or know your prices. A pane shows what a usage API returns; the sum above is still yours to do.
- **No budgets.** It doesn't set or enforce spending limits at any provider. A pane can [alert you](/docs/dash-alert), but only while its canvas is open somewhere.
- **It needs code** for anything the Gallery doesn't have.

If you want cost tracking across many providers without writing panes, tools built for it exist: Claude's docs, for example, list integrations with CloudZero, Datadog, Grafana Cloud, Harness, Honeycomb and Vantage ([Usage and Cost API](https://platform.claude.com/docs/en/manage-claude/usage-cost-api)). Each provider's own usage page, read with the steps above, costs nothing.
