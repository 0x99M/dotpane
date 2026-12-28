---
title: 'Free CORS proxies compared, and when to run your own'
description: 'corsproxy.io, allOrigins and the cors-anywhere demo, from their own pages: what each allows for free, what any proxy sees, and a small one of your own.'
date: 2026-12-07
updated: 2026-12-08
summary: What the free public proxies allow, what they can read, and a proxy of your own on a free plan.
tag: Guide
related:
  - /blog/cors-error-fetch
  - /blog/hide-api-key-frontend-javascript
  - /blog/ssrf-protection-fetch-endpoint
  - /proxy
---

A CORS proxy is a server that makes your request for you and sends the answer back with an `Access-Control-Allow-Origin` header the browser accepts. It works because the browser's CORS check applies to your page, not to servers ([MDN: CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)). If you are here because of the error itself, [what causes a CORS error and how to fix it](/blog/cors-error-fetch) covers the fixes that need no proxy at all.

This post compares the free public proxies people search for, using only what each one's own pages say (read on 7 December 2026), then shows a small proxy of your own. We make Dotpane, which has a proxy of its own for a narrower job; that is at the end, with what it doesn't do.

## Before you pick one: what a proxy sees

Every request you send through a proxy goes to the proxy first. Whoever runs it can read the full address, including anything in the query string, every header you send, and every answer that comes back. They can also change the answer before your page gets it.

So for a public proxy:

- **No keys or tokens in the request.** An API key in the URL or a header is a key you have given to the proxy's operator.
- **No private data in the answer.** Anything the API returns passes through their server.
- **Expect it to change or stop.** A free service owes you nothing, and two of the three below say so in their own words.

For an open API with public data, a public proxy can be fine while you build. For anything with a key, the proxy should be yours.

## The free public proxies, from their own pages

### corsproxy.io

Its home page describes the free plan as "Free for development: up to 10,000 requests and 1 GB/month" ([corsproxy.io](https://corsproxy.io/)). The [pricing page](https://corsproxy.io/pricing/) limits Free to localhost, tunnels and online code editors, with a rate limit of 60 requests a minute. It says production domains need a paid plan, and calls Free "best-effort availability with no SLA commitment". You need a free account for an API key, and the examples put that key in the URL as `?key=…&url=…`.

The paid plans, as printed on 7 December 2026: Hobby at $5 a month (250,000 requests, 3 production domains) and Production at $29 a month ("unlimited" requests, with a fair-use policy, on 20 production domains) ([pricing](https://corsproxy.io/pricing/)).

Good for: calling a public API from localhost or an online editor while you build, with a clear path to a paid plan.

### allOrigins

allOrigins calls itself "a free and open source javascript AnyOrigin alternative" ([allorigins.win](https://allorigins.win/)). It has two endpoints: `https://api.allorigins.win/get?url=…` returns JSON with the page in `contents`, and `https://api.allorigins.win/raw?url=…` returns the answer as it is, with CORS headers. The code is MIT-licensed and can run on your own server ([GitHub](https://github.com/gnuns/allorigins)).

Neither page states rate limits, uptime or whether the public instance is meant for production.

Good for: a quick read of a public page or feed, no account needed. Self-host it if you want to rely on it.

### The cors-anywhere demo

cors-anywhere is the project many tutorials point at, with a public demo on Heroku. Since February 2021, "access to the demo server requires an opt-in", and "the number of requests per period is limited" ([README](https://github.com/Rob--W/cors-anywhere)). The author's announcement says the demo stopped serving as an open proxy and is now for trying the project out; for real use, "you should self-host CORS Anywhere" ([issue #301](https://github.com/Rob--W/cors-anywhere/issues/301)). It is MIT-licensed.

Good for: trying cors-anywhere before running it yourself. Not for an app.

### Side by side

| | Free use | Limits it states | Account | Production |
| --- | --- | --- | --- | --- |
| corsproxy.io | Development origins | 10,000 requests and 1 GB a month, 60 a minute | Yes, key in the URL | Paid plans, from $5 a month |
| allOrigins | Anyone | None stated | No | Not stated; self-host |
| cors-anywhere demo | After an opt-in | Requests per period, number not stated | No | No; self-host |

Read on 7 December 2026 from the pages linked above. Check them again before you rely on a number.

## Run your own on a free plan

A proxy of your own is a few lines on any server or edge function. This one runs on Cloudflare Workers, whose free plan allows 100,000 requests a day with 10 ms of CPU time per request; past the daily limit, requests get Error 1027 ([Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [limits](https://developers.cloudflare.com/workers/platform/limits/)).

```js
// A CORS proxy for one site and a fixed list of APIs. Not an open proxy.
const ALLOWED_HOSTS = new Set(['api.example.com', 'data.example.org']);
const MY_ORIGIN = 'https://www.my-site.example';

export default {
  async fetch(request) {
    const target = new URL(new URL(request.url).searchParams.get('url') ?? '', 'https://invalid');
    if (target.protocol !== 'https:' || !ALLOWED_HOSTS.has(target.hostname)) {
      return new Response('Not allowed', { status: 403 });
    }
    if (request.method !== 'GET') return new Response('GET only', { status: 405 });

    // Forward nothing from the visitor: no cookies, no headers.
    const upstream = await fetch(target, { headers: { Accept: 'application/json' } });
    const response = new Response(upstream.body, upstream);
    response.headers.set('Access-Control-Allow-Origin', MY_ORIGIN);
    response.headers.set('Vary', 'Origin');
    response.headers.delete('Set-Cookie');
    return response;
  },
};
```

Three choices in it matter more than the code:

- **A fixed list of hosts.** A proxy that fetches any URL it is given is an open proxy: anyone can use your quota, and it can be pointed at addresses inside a network. Keeping to named public hosts avoids both ([SSRF protection for a fetch endpoint](/blog/ssrf-protection-fetch-endpoint) covers the harder case).
- **Your origin, not `*`.** Other sites can still call the proxy from a script of their own, but browsers won't hand them the answer.
- **The key goes here, not in the page.** If the API needs a key, add it in the Worker from a secret, so the browser never has it ([how to hide an API key](/blog/hide-api-key-frontend-javascript)).

### Only while you develop

If the CORS error only happens on `localhost`, the dev server can proxy for you. Vite's `server.proxy` sends paths you choose to another server, and Vite's docs say the options in that section apply to the dev server ([Vite server options](https://vite.dev/config/server-options)). Nothing changes on the API, and the real fix waits until you deploy.

## Which one to use

- **Building against a public API on localhost:** corsproxy.io's free plan, or your dev server's proxy.
- **A quick read of public data, no account:** allOrigins, knowing nothing about its limits is promised.
- **Anything with a key, user data or real traffic:** your own proxy, with a list of allowed hosts.
- **An API you control:** no proxy. Send the CORS headers from the API itself ([how](/blog/cors-error-fetch)).

## Where Dotpane fits

Dotpane is a web app for dashboards made of panes: small HTML, CSS and JavaScript components that you write or paste, or add ready-made from the Gallery. A pane calls APIs with [`dash.fetch`](/docs/dash-fetch). A call with a key goes through Dotpane's servers, which add the key so the pane never sees it, so CORS doesn't apply. A call without a key goes straight from the browser when the API allows it, and through Dotpane when it doesn't.

What it is not: a CORS proxy for your own website or app. It only carries calls from panes running in Dotpane, to the hosts each pane declares, within your plan's limits (the Free plan has 10,000 calls with a key, once; see [limits](/docs/limits)). If you need a proxy for your own site, the Worker above, or corsproxy.io's paid plans, are the kind of tool to look at.
