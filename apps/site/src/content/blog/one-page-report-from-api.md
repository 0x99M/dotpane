---
title: 'A one-page client report from an API, step by step'
description: 'Pick the numbers, read them from the API with a read-only key, fill one HTML page, print it to PDF. A script we ran, the print CSS and a sum for your time.'
date: 2026-12-21
summary: The numbers, the API calls, one HTML page and a PDF, with a script we ran and a sum for the time it takes you.
tag: Guide
related:
  - /blog/hide-api-key-frontend-javascript
  - /blog/read-status-page-as-json
  - /docs/share-a-picture
  - /docs/read-only-links
---

One way to make a one-page report for a client or your own team is a short script: it reads a few numbers from the APIs the work already uses, fills one HTML page, and prints that page to PDF. The page has the period, four to six numbers, where each came from and when it was read. You need Node.js and a browser, and the same script makes next month's report.

This post walks through it with a script we ran on 21 December 2026, against GitHub's API and a public repository. Outside facts link to their own pages, read that day. We make Dotpane; where it fits, and what it doesn't do, is at the end. It is written for reports from data you are allowed to read: your team's, or a client's that they gave you access to.

## 1. Pick the numbers before the API

Start from the question the reader asks, not from what the API offers. For a month of work on a software project, that might be:

- pull requests merged, issues opened, issues closed, issues still open;
- visitors to the site, if the client uses an analytics tool with an API;
- incidents or downtime, if they have a monitor or a status page ([status pages as JSON](/blog/read-status-page-as-json)).

Four to six numbers fit one page and can be read in a minute. For each one, write down the exact definition: “merged between the 1st and the last day of the month, in UTC” is a number; “PRs this month” is an argument waiting to happen.

## 2. Check you may read and share it

Before any code:

- **Ask whose data it is,** and whether the numbers may go in a document that gets forwarded. A client's analytics belong to the client.
- **Use a read-only key** for the smallest scope that works. GitHub, for example, says a fine-grained token “can be further limited to only access specific repositories”, gives each permission a read or write level, and recommends fine-grained tokens over classic ones ([GitHub: personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)).
- **Keep the key out of the page.** The script reads it from an environment variable on your machine, and the report holds numbers only. Never put the key in an HTML page someone opens ([why the browser can't hide a key](/blog/hide-api-key-frontend-javascript)).

## 3. Read each number from its API

GitHub's search API returns a `total_count` for any search, which makes a count one call. Its limits, from its docs: “up to 30 requests per minute” with a token, 10 without, and up to 1,000 results per search, which doesn't matter for a count. A search that runs out of time sets `incomplete_results` to `true` ([GitHub: search](https://docs.github.com/en/rest/search/search)). A public repository needs no token; a private one does.

The whole script, `report.mjs`, for a current Node.js with its built-in `fetch` (we used 24.14):

```js
// node report.mjs owner/repo 2026-11
import { writeFile } from 'node:fs/promises';

const [repo, month] = process.argv.slice(2);
const [y, m] = month.split('-').map(Number);
const from = `${month}-01`;
const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // last day of the month
const range = `${from}..${to}`;

const headers = { accept: 'application/vnd.github+json' };
if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function count(q, tries = 2) {
  const url = 'https://api.github.com/search/issues?per_page=1&q=' + encodeURIComponent(q);
  const res = await fetch(url, { headers });
  if (res.status >= 500 && tries > 1) {
    await new Promise((r) => setTimeout(r, 5000)); // a busy search can fail once; wait and ask again
    return count(q, tries - 1);
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for: ${q}`);
  const body = await res.json();
  if (body.incomplete_results) console.warn('Search timed out, the count may be low:', q);
  return body.total_count;
}

const rows = [
  ['Pull requests merged', await count(`repo:${repo} is:pr is:merged merged:${range}`)],
  ['Issues opened', await count(`repo:${repo} is:issue created:${range}`)],
  ['Issues closed', await count(`repo:${repo} is:issue closed:${range}`)],
  ['Issues open now', await count(`repo:${repo} is:issue is:open`)],
];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fetched = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

const html = `<!doctype html>
<meta charset="utf-8">
<title>${esc(repo)}: ${esc(month)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { font: 11pt/1.4 system-ui, sans-serif; color: #111; }
  h1 { font-size: 18pt; margin: 0 0 4pt; }
  .meta { color: #555; margin: 0 0 14pt; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 6pt 0; border-bottom: 1px solid #ddd; }
  td:last-child { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  section { break-inside: avoid; }
  footer { margin-top: 18pt; color: #555; font-size: 9pt; }
</style>
<h1>${esc(repo)}</h1>
<p class="meta">${esc(from)} to ${esc(to)}, dates in UTC</p>
<section><table>
${rows.map(([label, n]) => `<tr><td>${esc(label)}</td><td>${n.toLocaleString('en')}</td></tr>`).join('\n')}
</table></section>
<footer>From the GitHub REST API (search), fetched ${esc(fetched)}.</footer>`;

await writeFile('report.html', html);
console.log(rows);
```

We ran it with Node 24.14 for `nodejs/node` and November 2026, without a token: four calls, four numbers, and a `report.html` that printed to one A4 page. Two things we met on the way, both now in the script:

- `is:issue is:closed closed:…` got a 502 from GitHub twice in a row; `is:issue closed:…` gives the closed issues for the range and answered at once.
- A 5xx from a busy search can pass on a second try, so the script waits five seconds and asks once more. A 4xx is not retried: it means the query or the token is wrong.

### Adding a second API

The same pattern works for any API that returns a number. For example, Plausible's Stats API takes a POST to `https://plausible.io/api/v2/query` with `Authorization: Bearer YOUR-KEY` and a body naming the `site_id`, the `metrics` (such as `visitors` and `pageviews`) and a `date_range`, which can be a custom pair of dates. Each row of its `results` has the metric values in the order you asked for them. It notes a team-wide limit of 600 requests an hour on Business plans ([Plausible Stats API](https://plausible.io/docs/stats-api)):

```js
const res = await fetch('https://plausible.io/api/v2/query', {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.PLAUSIBLE_KEY}`, 'content-type': 'application/json' },
  body: JSON.stringify({ site_id: 'example.com', metrics: ['visitors', 'pageviews'], date_range: [from, to] }),
});
if (!res.ok) throw new Error(`Plausible answered ${res.status}`);
const [visitors, pageviews] = (await res.json()).results[0].metrics;
```

We haven't run this part against a real Plausible account. Check it against their docs and your own site before you rely on it.

## 4. One page, ready to print

The CSS in the script does three things:

- `@page { size: A4; margin: 18mm; }` sets the paper and the margins. MDN: `@page` “modifies different aspects of printed pages”, their size, orientation and margins, and it has worked across current browsers since December 2024 ([MDN: @page](https://developer.mozilla.org/en-US/docs/Web/CSS/@page)). Use `size: letter` for US paper ([MDN: size](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@page/size)).
- `break-inside: avoid` on the table keeps it from splitting across two pages.
- Every number has its label, and the footer says where the numbers came from and when. A reader who forwards the PDF forwards that too.

## 5. Print it to PDF

Open `report.html` in a browser, print, and choose PDF as the printer. To make it from the script instead, Playwright's `page.pdf()` “generates a pdf of the page with print css media” ([Playwright: page.pdf](https://playwright.dev/docs/api/class-page#page-pdf)). This is what we ran, with Playwright 1.65 and its Chromium, and it gave a one-page A4 PDF:

```js
import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(new URL('report.html', import.meta.url).href);
await page.pdf({ path: 'report.pdf', preferCSSPageSize: true, printBackground: true });
await browser.close();
```

`preferCSSPageSize` makes it use the `@page` size from the CSS. Without it, `page.pdf()` uses its own default, Letter.

## 6. Check it before you send it

- Compare each number with the service's own screen once, for the same dates. Time zones are the usual cause of a difference: the script counts in UTC.
- Read the PDF as the person receiving it: is every number labelled, and is the period on the page?
- Keep last month's PDF. The second report is when people start comparing.

## The time it takes you

Fill in your own numbers. **Estimate. Your numbers will differ.**

**By hand, today**

- Minutes to put one report together: ______
- ÷ 60 × reports a year: ______ = hours a year: ______
- × your hourly rate, or what that time is worth to you: ______

**With a script**

- Hours to write and test it once: ______
- \+ minutes a month to check it still runs and fix it when an API changes, ÷ 60 × 12: ______
- = hours in the first year: ______

A worked example, with **made-up numbers**: 40 minutes a report, one a month, is 40 ÷ 60 × 12 = 8 hours a year by hand. A script that takes 3 hours to write and 15 minutes a month to look after is 3 + 15 ÷ 60 × 12 = 6 hours in its first year. With one report a year, or an API that changes often, the sum can easily come out the other way; that is what it is for.

## Other ways to get the same page

- **Data Studio** (Google, formerly Looker Studio) can email a report on a schedule: its docs say “Scheduled email delivery lets you regularly send an email with the report attached as a PDF file”. You need scheduling permission, or to be an editor or the owner of the report ([Data Studio: schedule delivery](https://docs.cloud.google.com/looker/docs/studio/schedule-automatic-report-delivery)).
- **Grafana** reporting sends scheduled emails from a dashboard with PDF or CSV attachments, in Grafana Enterprise and Grafana Cloud; self-managed it needs SMTP and the image renderer set up ([Grafana: reports](https://grafana.com/docs/grafana/latest/dashboards/create-reports/)).
- **A spreadsheet,** filled in by hand from each service's screen. Slower each month, and nothing to maintain.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

Dotpane, which we make, is a web app for dashboards made of panes: small HTML, CSS and JavaScript components that you write or paste, or add ready-made from the [Gallery](/gallery). One canvas per client or team can hold the numbers above: the Gallery has panes for GitHub pull requests, Search Console clicks over 7, 28 or 90 days, Plausible traffic by source and UptimeRobot monitors. A pane's calls with a key go through Dotpane's servers, which add the key, so the browser never sees it ([how keys are handled](/security)). We haven't run these keyed panes against real accounts for this post.

Two ways to hand it over:

- **A picture.** Share makes a PNG of the canvas, wide, square or tall, in your browser, on every plan. Values a pane marks as private are blurred unless you turn that off, and Free adds a small Dotpane mark ([share a picture](/docs/share-a-picture)).
- **A live link.** A read-only link shows the canvas, live, to anyone who has it, on Pro and up ([read-only links](/docs/read-only-links)).

What it doesn't do:

- **No PDF and no email.** It makes a picture or a link; it doesn't send anything on a schedule. The script above, Data Studio or Grafana do that.
- **A pane's period is the pane's.** The Search Console pane offers 7, 28 or 90 days, not “last calendar month”. A different period means changing the pane's code.
- **It needs code** for any number the Gallery doesn't have.
- **Only public APIs.** A pane can't reach a server on a private network.

</aside>
