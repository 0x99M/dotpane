---
title: 'TypeError: Failed to fetch: what it means and how to fix it'
description: 'Failed to fetch means the browser got no response your code may read. How to find the cause in the console, what each message means, and the fix for each.'
date: 2026-12-21
summary: The error hides its reason from your code. Where to read it, what each console line means, and the fix for each cause.
tag: Guide
related:
  - /blog/cors-error-fetch
  - /blog/mixed-content-blocked-fetch
  - /blog/fetch-timeout-javascript
  - /docs/error-codes
---

“TypeError: Failed to fetch” is how Chrome tells your code that `fetch()` got no response it is allowed to read. The error itself never says why: the browser keeps the reason out of your JavaScript and prints it in the console instead, on the line next to the error. The usual causes are CORS, your page’s Content Security Policy, mixed content, an address that can’t be reached, an extension that blocked the call, or no network. Read that console line first; the fix depends on it.

## The same error in each browser

We made the same failing calls in two browser engines on 21 December 2026, with Playwright: a call to another origin without CORS headers, a call blocked by the page’s policy, a host that doesn’t exist and a port with nothing listening. Each engine gave one and the same error for all four:

| Engine | What your code gets |
| --- | --- |
| Chromium 158 (Chrome, Edge) | `TypeError: Failed to fetch` |
| Firefox 159 | `TypeError: NetworkError when attempting to fetch resource.` |
| WebKit (Safari) | `TypeError: Load failed`, from our run of a call blocked by a page’s policy on 29 November 2026; WebKit wasn’t part of this run |

That is by design. The Fetch standard turns each of these failures into a “network error”, and `fetch()` rejects with a `TypeError` for any network error, with no status and no reason attached ([Fetch, main fetch](https://fetch.spec.whatwg.org/#main-fetch)).

In Node.js the message is different and more helpful. Node 24.14 gave `TypeError: fetch failed`, with the reason in `err.cause`: `ECONNREFUSED` for the closed port and `ENOTFOUND` for the unknown host, in the same run. Log `err.cause` and you have your answer.

## Find the cause in three steps

1. **Open the browser’s console** and find the line printed with the error. In Chrome, a red line just above or below it names the reason: a CORS policy, a Content Security Policy directive, “Mixed Content”, or a `net::ERR_…` code.
2. **Look up that line in the table below.** Each one points to a different fix, and most of them are not on the API’s side.
3. **If there is no such line, call the address from outside the browser,** for example with `curl -i https://api.example.com/items`. If curl gets an answer and the browser doesn’t, the browser is blocking the call (CORS, policy, mixed content, an extension). If curl fails too, the problem is the address, the network or the server.

## What each console line means

| The console says | What happened | Where the fix goes |
| --- | --- | --- |
| “has been blocked by CORS policy” | The API answered without allowing your page’s origin | The API, or a server that calls it for you |
| “violates the following Content Security Policy directive” or “Refused to connect” | Your own page’s policy doesn’t list the API’s host | Your page’s headers |
| “Mixed Content: … requested an insecure resource” | An `https://` page called an `http://` address | The address, or a server route |
| `net::ERR_NAME_NOT_RESOLVED` | The host name could not be resolved: a typo, or DNS | The URL |
| `net::ERR_CONNECTION_REFUSED` | Nothing accepted the connection: the server is down, or the port is wrong | The server, or the port |
| `net::ERR_CERT_AUTHORITY_INVALID`, `net::ERR_CERT_DATE_INVALID` | The certificate isn't trusted, or has expired, or the computer’s clock is wrong | The server’s certificate |
| `net::ERR_BLOCKED_BY_CLIENT` | Something in the browser chose to block the request, such as an ad blocker | Try without extensions |
| `net::ERR_INTERNET_DISCONNECTED` | The device is offline | The network |

The CORS, policy and DNS lines are the ones our run printed in Chromium, word for word. The meanings of the `net::ERR_…` codes come from the comments next to each code in Chromium’s own list ([net_error_list.h](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/net/base/net_error_list.h), read 21 December 2026). After a CORS line Chrome also prints `net::ERR_FAILED`, a generic failure; the CORS line is the one that matters.

Each of the first three has its own guide here: when the browser says it was [blocked by CORS policy](/blog/cors-error-fetch), when your page’s [Content Security Policy refused to connect](/blog/csp-connect-src-refused-to-connect), and when an HTTPS page [calls an http:// API](/blog/mixed-content-blocked-fetch).

### Firefox says CORS when it isn’t

Firefox's console blamed CORS for the host that doesn't exist and for the closed port in our run, neither of which has anything to do with CORS: “Cross-Origin Request Blocked … (Reason: CORS request did not succeed). Status code: (null).” MDN explains that this reason means the connection failed at the network or protocol level and “is not directly related to CORS”, and that a browser plugin such as an ad blocker is a common cause, as are an invalid certificate and an `http` call from an `https` page ([MDN: CORS request did not succeed](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS/Errors/CORSDidNotSucceed)).

So in Firefox, “CORS request did not succeed” with a status of `(null)` means the request never got an answer. Changing CORS headers won’t help; check the address and the server first. A CORS problem proper shows a real status code and a reason such as “CORS header ‘Access-Control-Allow-Origin’ missing”.

## What isn’t “Failed to fetch”

Some failures look related but come out differently, and that tells you something too.

- **A 404 or 500 doesn't throw.** MDN: “A `fetch()` promise *does not* reject if the server responds with HTTP status codes that indicate errors” ([MDN: fetch()](https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch)). If you see “Failed to fetch”, there was no readable response at all. Check `res.ok` for the rest.
- **A timeout or a cancel has its own name.** With `AbortSignal.timeout()`, Chromium rejected with `TimeoutError: signal timed out` and Firefox with `TimeoutError: The operation timed out.` in our run; a call you cancel yourself gives an `AbortError`. More in [how to set a timeout on fetch](/blog/fetch-timeout-javascript).
- **A bad header value stops the call before it is sent.** A header containing a line break gave `TypeError: Failed to execute 'fetch' on 'Window': Invalid value` in Chromium. MDN lists invalid options among the reasons for a `TypeError` ([MDN: fetch()](https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch)).
- **“Failed to fetch dynamically imported module”** is not about your `fetch()` call. It is a lazy-loaded script file that failed to load. Vite's docs describe the common case: after a new deploy the host has deleted the old files, and a page opened before the deploy asks for one of them ([Vite: load error handling](https://vite.dev/guide/build#load-error-handling)).

## Handle it in code

Your code can't learn the reason, but it can tell the kinds apart and show a useful message:

```js
async function getJSON(url) {
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    if (err.name === 'TimeoutError') throw new Error('The API took longer than 10 seconds.');
    if (err.name === 'AbortError') throw err; // cancelled on purpose
    // A TypeError here is a network error: CORS, the page's policy, mixed content,
    // DNS, a refused connection, an extension or no network. The console says which.
    throw new Error('Could not reach the API. The browser console has the reason.', { cause: err });
  }
  if (!res.ok) throw new Error(`The API answered ${res.status}.`);
  return res.json();
}
```

Don't retry a `TypeError` in a tight loop. CORS, policy and certificate errors fail the same way every time; only network drops and a server that is restarting get better on their own.

## When the API is fine but the browser won’t let you read it

If curl gets an answer and the browser doesn’t, and you don't control the API, the call has to come from a server: yours, a serverless function, or a proxy. A server isn't held to CORS, your page's policy or mixed content rules, because those are browser rules. It is also where an API key belongs, since anything in browser code can be read by whoever opens the page ([how to keep the API key on a server](/blog/hide-api-key-frontend-javascript)).

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

Dotpane, which we make, runs panes, small HTML, CSS and JavaScript components that you write or paste, or add ready-made from the Gallery. A pane calls APIs with `dash.fetch`. A call with a key is sent by Dotpane’s servers, so CORS doesn't apply to it. A call without a key may go straight from the browser, and Dotpane makes it instead when the browser can't ([dash.fetch](/docs/dash-fetch)).

When the API itself can't be reached, the pane gets a `DashError` with a code instead of a bare `TypeError`: `PROXY_DNS_FAILED` when the host can't be resolved, `PROXY_UPSTREAM_ERROR` when the connection fails, for example a TLS error or a refused or reset connection, and `PROXY_TIMEOUT` after 10 seconds without a full answer ([error codes](/docs/error-codes)).

What it doesn't do: it calls only `https://` addresses on the default port that resolve to public addresses, so an `http://` API or one on your local network stays out of reach. And it covers your own panes only; it is not a proxy for a website of your own.

</aside>
