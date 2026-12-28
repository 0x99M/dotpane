---
title: How to hide an API key in frontend JavaScript
description: 'You can’t hide an API key in frontend JavaScript: the browser has to send it. Here are the three ways to keep it on a server, and what each costs.'
date: 2026-11-11
updated: 2026-12-28
summary: You can’t. Anything the browser can read, a visitor can read. Here is what to do instead, with the trade-offs of each option.
tag: Guide
related:
  - /blog/cors-error-fetch
  - /blog/ssrf-protection-fetch-endpoint
  - /docs/keys
  - /blog/store-api-keys-in-database
  - /blog/display-api-data-in-html
---

You can’t. Anything your JavaScript can read, every visitor can read too. The fix is to keep the key on a server and have the browser ask that server to make the call.

This guide explains why the usual tricks do not work, then compares the three ways to keep a key on a server, with what each one costs you.

## Why the key is always visible

The browser has to send the key to the API. To send it, it has to have it. Anyone can open the Network tab in their browser’s developer tools, click the request and read the `Authorization` header.

That is why these do not help:

- **Environment variables in a frontend build.** A bundler copies the value into the JavaScript file it ships. It is in the file, in plain text. Vite’s docs say `VITE_*` variables “should not contain sensitive information such as API keys” ([Vite: env variables](https://vite.dev/guide/env-and-mode)), and Next.js inlines `NEXT_PUBLIC_` values “into any JavaScript sent to the browser” ([Next.js: environment variables](https://nextjs.org/docs/app/guides/environment-variables)).
- **Obfuscating or encoding the key.** The request still carries the real key, so the Network tab still shows it.
- **Splitting the key across files.** Same request, same header.

## Keys that are meant to be in the page

Some providers give you a key made for the browser. These are not secrets, and the provider protects them in other ways:

- **Stripe’s publishable key** (`pk_live_…`) “identifies your Stripe account in client-side code”, and Stripe says you can expose it publicly. The secret key (`sk_live_…`) never goes in the browser ([Stripe: API keys](https://docs.stripe.com/keys)).
- **Firebase’s API key** in your app’s config doesn’t need to be kept secret when it is restricted to Firebase services. Firebase protects the data with Security Rules and App Check ([Firebase: API keys](https://firebase.google.com/docs/projects/api-keys)).
- **A Google Maps key** for a website goes in the page, restricted to your site’s address. Google’s advice is to restrict every key, because “you are financially responsible for charges caused by abuse of unrestricted API keys” ([Google Maps Platform security guidance](https://developers.google.com/maps/api-security-best-practices)).

A simple test: if the provider’s docs call the key publishable, or tell you to restrict it to your website, it can go in the page. If they call it secret, or it can read or change your data, it has to stay on a server.

## What works: keep the key on a server

The browser calls a server you control. The server adds the key and calls the API. The browser only ever sees the answer.

<div class="table">
<table>
<thead><tr><th scope="col">Option</th><th scope="col">Good for</th><th scope="col">What it costs you</th></tr></thead>
<tbody>
<tr><th scope="row">A route in your own backend</th><td>An app that already has a server.</td><td>Nothing new to run. You write and secure the route.</td></tr>
<tr><th scope="row">A serverless function</th><td>A static site with one or two API calls.</td><td>A second deploy target, and you must stop strangers calling it.</td></tr>
<tr><th scope="row">A hosted tool that holds the key</th><td>Private dashboards and internal pages.</td><td>You trust a third party with the key. Not for public sites.</td></tr>
</tbody>
</table>
</div>

## A serverless function, in full

This one forwards a single, fixed request. It does not accept a URL from the browser, which is what stops it being used to call anything else.

```js
// api/weather.js
export default async function handler(request) {
  const city = new URL(request.url).searchParams.get('city') ?? 'Lisbon';

  const upstream = await fetch(
    'https://api.example.com/v1/weather?city=' + encodeURIComponent(city),
    { headers: { authorization: 'Bearer ' + process.env.WEATHER_API_KEY } }
  );

  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: { 'content-type': 'application/json' },
  });
}
```

## Restrict the key anyway

A key on a server can still leak, through a log line or a commit. Give it the least it needs: read-only scopes, one project, a spending cap, and an allowed IP range if the provider offers one. Rotate it when someone leaves.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

Dotpane is the third option, for one case: your own dashboard. You store the key in Dotpane, list the hosts it may go to, and your panes call the API through Dotpane with a placeholder.

It is not a way to hide a key on a public website. Your panes run for you, and for people you share a canvas with; the key itself never leaves Dotpane's servers.

[How Dotpane handles keys](/security)

</aside>
