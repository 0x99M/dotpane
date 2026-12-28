---
title: 'Mixed content blocked: calling an HTTP API from an HTTPS page'
description: 'Why the browser blocks fetch to an http:// API from an https:// page, what the console message means, the local network exceptions, and the fix for each case.'
date: 2026-12-14
summary: What the mixed content error means for fetch, the localhost and local network exceptions, and which fix fits which case.
tag: Guide
related:
  - /blog/cors-error-fetch
  - /blog/csp-connect-src-refused-to-connect
  - /blog/ssrf-protection-fetch-endpoint
  - /docs/dash-fetch
---

Your page is served over `https://`, and it calls an API at an `http://` address. The call fails before it leaves the browser, and Chrome's console says:

```text
Mixed Content: The page at 'https://app.example.com/' was loaded over HTTPS, but requested an insecure resource 'http://api.example.com/items'. This request has been blocked; the content must be served over HTTPS.
```

That is the wording in Chromium's source for a blocked `fetch` ([mixed_content_checker.cc](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/core/loader/mixed_content_checker.cc), read 14 December 2026). Firefox says “Blocked loading mixed active content” followed by the address ([Firefox's strings](https://github.com/mozilla-firefox/firefox/blob/main/dom/locales/en-US/chrome/security/security.properties)).

In your code it looks like a CORS failure: `fetch` rejects with a bare `TypeError`. The Fetch standard turns a request blocked as mixed content into a network error, the same outcome as a failed CORS check ([Fetch, main fetch](https://fetch.spec.whatwg.org/#main-fetch)). The console message tells them apart. If yours says “blocked by CORS policy” instead, [the CORS error post](/blog/cors-error-fetch) is the one you need.

## Why the browser blocks it

A page loaded over HTTPS promises that what you see hasn't been read or changed on the way. A request over plain HTTP breaks that promise: anyone on the network path can read the answer or replace it, and your script would then act on whatever they sent.

MDN defines mixed content as “securely loaded web pages that use resources to be fetched via HTTP” and splits it in two ([MDN: Mixed content](https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content)):

- **Upgradable:** images set with `src`, audio and video. The browser rewrites `http://` to `https://` and tries that.
- **Blockable:** everything else, including `fetch()` and `XMLHttpRequest`, scripts, stylesheets and iframes. These are blocked.

So an image from `http://` may still appear, and a `fetch` to the same host won't. MDN adds that a request that would be upgraded is blocked instead when its host is an IP address, such as `http://93.184.215.14/`.

## What isn't mixed content

Two cases are allowed, which explains why “it works on my machine” is common here.

- **Loopback.** MDN says content from `http://127.0.0.1/` or `http://localhost/` counts as coming from a secure origin, like HTTPS ([MDN](https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content)). An `https://` page calling an API on `http://localhost:8080` is not blocked as mixed content. Chrome may still ask the visitor first: it treats a request from a public site to a loopback address as a local network request (below).
- **The local network, in Chrome, after a prompt.** Chrome's Local Network Access permission prompt launched in Chrome 142. Requests that Chrome can tell are going to the local network, because the host is a private IP literal or a `.local` name, are exempted from mixed content checks, and the person is asked for permission instead. A `fetch` can also opt in with the `targetAddressSpace: 'local'` option ([Chrome for Developers](https://developer.chrome.com/blog/local-network-access), read 14 December 2026).

The second case only helps when the API really is on the visitor's own network, and the visitor says yes. A public `http://` API stays blocked.

## The fix, by case

### The API also answers on HTTPS

Change the address. Many APIs serve both, and the `http://` came from old docs or an old config. Try it from a terminal first:

```bash
curl -sI https://api.example.com/items | head -n 1
```

If the whole site has scattered `http://` links you can't fix at once, the `upgrade-insecure-requests` CSP directive tells the browser to upgrade them before sending. It doesn't create HTTPS where there is none: if the server has no HTTPS, the upgraded request fails ([web.dev: Fixing mixed content](https://web.dev/articles/fixing-mixed-content)).

```http
Content-Security-Policy: upgrade-insecure-requests
```

### You run the API, and it has no HTTPS

Put HTTPS in front of it. A reverse proxy can get and renew the certificate for you: Caddy, for example, says “By default, Caddy serves all sites over HTTPS”, given a public DNS name pointing at the server and ports 80 and 443 open ([Caddy: Automatic HTTPS](https://caddyserver.com/docs/automatic-https)). Then call the `https://` address from the page.

### You don't run the API, and it is HTTP only

Call it from a server instead of the browser. Mixed content is a browser rule, like CORS; your server can call an `http://` API and pass the answer to your page over HTTPS. The route looks the same as the one in [the CORS post](/blog/cors-error-fetch), with the upstream address fixed in the code.

Two cautions. The hop from your server to the API is still plain HTTP, so don't send a key or private data over it unless the network between them is yours. And keep the upstream fixed: a route that fetches whatever address the browser sends is an open proxy ([SSRF protection for a fetch endpoint](/blog/ssrf-protection-fetch-endpoint)).

### Only in development

If production will be HTTPS on both sides and only your laptop mixes them, serve both over the same scheme locally, or let the dev server forward `/api` to the local API so the page calls its own origin.

## What doesn't help

- **`mode: 'no-cors'`.** The mixed content check happens before CORS is considered, so changing the CORS mode changes nothing ([Fetch, main fetch](https://fetch.spec.whatwg.org/#main-fetch)).
- **Allowing insecure content in your own browser.** A setting like that changes one browser, not your visitors'.
- **Serving the page over HTTP to match.** That removes the protection from the whole page, not just from the call.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

Dotpane, which we make, runs panes, small HTML, CSS and JavaScript components, on a canvas. A pane calls APIs with `dash.fetch`, and the address must start with `https://`, use the default port and name a host, not an IP address. An `http://` address is refused with `PROXY_URL_INVALID` before any request is made.

So Dotpane doesn't get around mixed content: a pane can't call an HTTP-only API, and it can't reach addresses on your local network either. If the API you need is HTTP only, the server route above is the way.

[How dash.fetch works](/docs/dash-fetch)

</aside>
