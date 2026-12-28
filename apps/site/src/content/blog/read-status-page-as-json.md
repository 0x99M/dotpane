---
title: 'How to read a service’s status page as JSON'
description: 'Many status pages publish their state as JSON at a fixed address, with no key. Which do, which don’t, how to read it, and what checking by hand costs.'
date: 2026-11-29
updated: 2026-12-08
summary: The addresses, the fields, the services that publish them and the ones that don’t, and a sum for what checking by hand costs you.
tag: Guide
related:
  - /docs/dash-refresh
  - /docs/dash-fetch
  - /blog/dashboard-on-office-tv
---

When something you depend on stops working, the first question is whether the fault is theirs or yours. The answer is usually on their status page, and many status pages also publish it as JSON at a fixed address, with no key and no account. That lets a script, a terminal or a dashboard read it for you.

This post gives the addresses, the fields, the services that publish them and the ones that don’t. We make Dotpane, a dashboard builder, and the last section says what it does here and what it doesn’t. Everything before that works without it.

## The short version

Add `/api/v2/status.json` to the status page’s address:

```bash
curl https://www.githubstatus.com/api/v2/status.json
```

```json
{
  "page": {
    "id": "kctbh9vrtdwd",
    "name": "GitHub",
    "url": "https://www.githubstatus.com",
    "time_zone": "Etc/UTC",
    "updated_at": "2026-11-29T19:09:15.747Z"
  },
  "status": { "indicator": "none", "description": "All Systems Operational" }
}
```

That is the answer GitHub’s page gave on 29 November 2026. The address comes from Atlassian Statuspage, the service GitHub and others run their status page on. Such a page documents its own API at `/api`: [GitHub’s copy](https://www.githubstatus.com/api) (read 29 November 2026) is the source for the next section. GitHub’s page says “Powered by Atlassian Statuspage” at the bottom, which is one way to recognise one. The other is to try the address: if JSON comes back, you have your answer.

## The addresses and what they return

All of these are GET requests under `/api/v2/` on the status page’s own host.

<div class="table">
<table>
<thead><tr><th scope="col">Address</th><th scope="col">What it returns</th></tr></thead>
<tbody>
<tr><th scope="row"><code>status.json</code></th><td>One <code>indicator</code> for the whole page, <code>none</code>, <code>minor</code>, <code>major</code> or <code>critical</code>, and a description in words such as “All Systems Operational”.</td></tr>
<tr><th scope="row"><code>summary.json</code></th><td>The same indicator, every component with its status, the unresolved incidents, and maintenance that is upcoming or in progress.</td></tr>
<tr><th scope="row"><code>components.json</code></th><td>Each component with a <code>status</code>: <code>operational</code>, <code>degraded_performance</code>, <code>partial_outage</code> or <code>major_outage</code>.</td></tr>
<tr><th scope="row"><code>incidents/unresolved.json</code></th><td>Incidents that are being investigated, identified or monitored.</td></tr>
<tr><th scope="row"><code>incidents.json</code></th><td>The 50 most recent incidents, resolved ones included.</td></tr>
<tr><th scope="row"><code>scheduled-maintenances/upcoming.json</code></th><td>Maintenance that is planned and has not started. <code>active.json</code> beside it lists maintenance in progress.</td></tr>
</tbody>
</table>
</div>

Use `status.json` when one light per service is enough. `summary.json` is the one to read when you want to know which part is broken, but it can be large: on the day we asked, Cloudflare’s listed 485 components and GitHub’s 12.

Treat a value you don’t recognise as “unknown”, never as “fine”. The documentation lists four component statuses, and on the day we asked Cloudflare’s page also used a fifth, `under_maintenance`.

## Services that answer at this address

On 29 November 2026 we asked the status pages of twenty services for `/api/v2/summary.json`. Each answered with JSON in the shape above, without a key:

<div class="table">
<table>
<thead><tr><th scope="col">Service</th><th scope="col">Status page host</th></tr></thead>
<tbody>
<tr><th scope="row">GitHub</th><td><code>www.githubstatus.com</code></td></tr>
<tr><th scope="row">Cloudflare</th><td><code>www.cloudflarestatus.com</code></td></tr>
<tr><th scope="row">Vercel</th><td><code>www.vercel-status.com</code></td></tr>
<tr><th scope="row">OpenAI</th><td><code>status.openai.com</code></td></tr>
<tr><th scope="row">Claude</th><td><code>status.claude.com</code></td></tr>
<tr><th scope="row">Netlify</th><td><code>www.netlifystatus.com</code></td></tr>
<tr><th scope="row">DigitalOcean</th><td><code>status.digitalocean.com</code></td></tr>
<tr><th scope="row">npm</th><td><code>status.npmjs.org</code></td></tr>
<tr><th scope="row">Discord</th><td><code>discordstatus.com</code></td></tr>
<tr><th scope="row">Bitbucket</th><td><code>bitbucket.status.atlassian.com</code></td></tr>
<tr><th scope="row">Twilio</th><td><code>status.twilio.com</code></td></tr>
<tr><th scope="row">Supabase</th><td><code>status.supabase.com</code></td></tr>
<tr><th scope="row">Sentry</th><td><code>status.sentry.io</code></td></tr>
<tr><th scope="row">Dropbox</th><td><code>status.dropbox.com</code></td></tr>
<tr><th scope="row">Figma</th><td><code>status.figma.com</code></td></tr>
<tr><th scope="row">Zoom</th><td><code>www.zoomstatus.com</code></td></tr>
<tr><th scope="row">Fly.io</th><td><code>status.flyio.net</code></td></tr>
<tr><th scope="row">Render</th><td><code>status.render.com</code></td></tr>
<tr><th scope="row">CircleCI</th><td><code>status.circleci.com</code></td></tr>
<tr><th scope="row">Docker</th><td><code>www.dockerstatus.com</code></td></tr>
</tbody>
</table>
</div>

Each also sent `Access-Control-Allow-Origin: *`, so a page in a browser may read the answer directly, with no server in between. (If that header is new to you, see [what a CORS error means](/blog/cors-error-fetch).)

A company can move its status page to another system at any time, so check an address before you build on it.

## Services with a format of their own

- **Slack.** `https://slack-status.com/api/v2.0.0/current` returns `"status": "ok"` when all is well. During an incident, outage or planned maintenance the answer is longer, with a title, the time of the last update and the services affected. A second address, `/history`, lists past incidents. Both need no sign-in ([Slack’s documentation](https://docs.slack.dev/reference/slack-status-api/), read 29 November 2026).
- **Google Cloud.** `https://status.cloud.google.com/incidents.json` is linked from [its status page](https://status.cloud.google.com/) as “JSON History”, with a schema beside it (read 29 November 2026). It is a list of incidents, each with `begin` and `end` times, a `severity`, and the products and locations affected. There is no single “all fine” field, so you work out from the times whether anything is open now.
- **Heroku.** `https://status.heroku.com/api/v4/current-status` still answers, but Heroku says this API will be retired in favour of Salesforce’s Trust site ([Heroku Dev Center](https://devcenter.heroku.com/articles/heroku-status), read 29 November 2026). Don’t build on it.

## Services that publish no JSON without an account

- **AWS.** The public Health Dashboard has an RSS feed, and AWS warns that the feed’s format may change and that reading it may not give you all the data ([AWS Health user guide](https://docs.aws.amazon.com/health/latest/ug/aws-health-dashboard-status.html), read 29 November 2026). The AWS Health API needs an AWS account on one of the support plans the guide names: Business Support+, Enterprise Support or Unified Operations, or the older plans they replace. Without one the call is refused ([same guide](https://docs.aws.amazon.com/health/latest/ug/health-api.html), read 29 November 2026).
- **Azure.** [Its status page](https://azure.status.microsoft/en-us/status) offers an RSS feed and says of itself “This page is only used for widespread incidents” (read 29 November 2026). For incidents that may affect your own services it sends you to Azure Service Health, after sign-in.

RSS is XML, so it needs an XML parser, not `JSON.parse`. A page in a browser may also not be allowed to read it: Azure’s feed sent no `Access-Control-Allow-Origin` header when we asked, so that one has to be read from a server.

## Reading it from code

This runs as it is in Node 18 or later, and in a browser:

```js
const PAGES = ['www.githubstatus.com', 'www.cloudflarestatus.com', 'status.npmjs.org'];

async function check(host) {
  const res = await fetch(`https://${host}/api/v2/summary.json`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return { host, state: 'unknown', note: `HTTP ${res.status}` };
  const data = await res.json();
  return {
    host,
    state: data.status?.indicator ?? 'unknown', // none, minor, major or critical
    note: data.status?.description ?? '',
    incidents: (data.incidents ?? []).map((i) => `${i.name} (${i.status})`),
    broken: (data.components ?? [])
      .filter((c) => !c.group && c.status !== 'operational')
      .map((c) => `${c.name}: ${c.status}`),
  };
}

const results = await Promise.allSettled(PAGES.map(check));
for (const r of results) console.log(r.status === 'fulfilled' ? r.value : 'unknown: no answer');
```

Three rules keep it honest:

- **No answer is “unknown”, not “up”.** A status page can be unreachable too. `Promise.allSettled` keeps one failed page from hiding the others.
- **Ask every few minutes, not every few seconds.** The page changes when the company posts an update, and each call is a request to someone else’s server.
- **Show when you last asked.** A green light from an hour ago is not a green light.

## What a status page can’t tell you

- **It shows what has been posted.** An incident appears once the company, or its own monitoring, has put it there, so the page may trail what you are seeing.
- **Green does not mean your account is fine.** Azure says so about its own page, as quoted above. A problem in one region, or for some customers, may never reach the public page.
- **It says nothing about your own service.** For that you need your own checks.

## What checking by hand costs: your own sum

If you open status pages by hand, the cost is time. Work it out with your own numbers:

```text
minutes a day spent checking ÷ 60 × working days a month × your hourly rate = cost a month
```

Estimate. Your numbers will differ.

A worked example with made-up numbers: 6 minutes a day ÷ 60 × 21 days × 40 an hour = 84 a month, in whatever currency the rate is in.

If your own sum comes out small, a folder of bookmarks is the right tool and you can stop here. If it doesn’t, the options below each trade it for something else: a setup hour, a subscription, or code you maintain.

## Ways to stop checking by hand

- **Subscribe on the status page itself.** GitHub’s page offers updates by email, text message, Slack and webhook, and an Atom or RSS feed (seen on [githubstatus.com](https://www.githubstatus.com/), 29 November 2026). Which of these a page offers is up to the company. An update reaches you with nothing of yours open, and there is nothing to build.
- **A status aggregator.** [StatusGator](https://statusgator.com/) puts the status pages of many providers on one page and notifies you. Its [plans page](https://statusgator.com/plans) lists a free plan with 3 monitors and paid plans above it (read 29 November 2026). You maintain nothing, and you depend on one more service.
- **A script on a schedule.** The code above in a cron job, posting to wherever your team looks. It needs no new service, and it is yours to host and fix.
- **A pane on a dashboard.** Any dashboard tool that can read JSON from an address can show these. It helps when the dashboard is already open all day, for example on [a wall screen](/blog/dashboard-on-office-tv).

## In Dotpane

Dotpane’s [Gallery](/gallery) has a ready-made pane, [Service status](/gallery/service-status). You pick one of the twenty services in the table above. Every 10 minutes it reads that service’s `summary.json` and shows the overall state, the open incidents and the components that are not operational. It needs no key and is on every plan, Free included. One pane shows one service, so add one for each service you watch.

For other services, or one light per service, write a pane. The hosts go in its manifest:

```json
{
  "name": "Status lights",
  "size": { "default": [3, 3], "min": [2, 2] },
  "network": ["www.githubstatus.com", "status.npmjs.org", "www.cloudflarestatus.com"]
}
```

```js
const PAGES = {
  GitHub: 'www.githubstatus.com',
  npm: 'status.npmjs.org',
  Cloudflare: 'www.cloudflarestatus.com',
};
const list = document.querySelector('#list'); // <ul id="list"></ul> in the pane's HTML

dash.refresh(600, async () => {
  const rows = await Promise.all(
    Object.entries(PAGES).map(async ([name, host]) => {
      try {
        const res = await dash.fetch(`https://${host}/api/v2/status.json`, { cache: 300 });
        if (!res.ok) return `${name}: unknown (HTTP ${res.status})`;
        const data = await res.json();
        return `${name}: ${data.status.description}`;
      } catch (err) {
        return `${name}: unknown (${err.code ?? 'no answer'})`;
      }
    }),
  );
  list.replaceChildren(
    ...rows.map((text) => Object.assign(document.createElement('li'), { textContent: text })),
  );
});
```

What it doesn’t do:

- **It runs only while the canvas is open in a browser.** Nothing checks while it is closed, and nothing reaches your phone. For that, use the status page’s own subscription.
- **It doesn’t write the pane for you.** You add a ready-made pane, or you write or paste the code.
- **It reads what the page publishes, nothing more.** The ready-made pane covers the twenty services above. A service that offers only RSS, or JSON behind an account, needs code of your own.
- **A pane may call only the hosts its manifest lists**, so each new status page is a line in the manifest.
