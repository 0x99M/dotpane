---
title: 'How to set a timeout on fetch in JavaScript'
description: 'fetch has no timeout option. AbortSignal.timeout() adds one: how to tell a timeout from a cancel, cover reading the body, and what Node waits by default.'
date: 2026-12-07
summary: One line for the timeout, then the details that catch people out, in the browser and in Node.
tag: Guide
related:
  - /blog/poll-api-javascript
  - /blog/cors-error-fetch
  - /docs/dash-fetch
  - /docs/quickstart
  - /blog/failed-to-fetch-typeerror
---

`fetch` has no `timeout` option. The options it takes are listed in the Fetch standard's `RequestInit`, and there is a `signal` but no timeout ([Fetch standard](https://fetch.spec.whatwg.org/#requestinit)). A request with a slow or silent server can wait a long time, so you set the deadline yourself with an abort signal:

```js
const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
```

`AbortSignal.timeout(ms)` returns a signal that aborts by itself after that many milliseconds, and it has worked in all major browsers since April 2024 ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static)). The rest of this post is the details that make that one line behave the way you expect.

## A timeout and a cancel are different errors

When the time runs out, `fetch` rejects with a `DOMException` named `TimeoutError`. When something calls `abort()` on a controller, it rejects with `AbortError` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static)). An HTTP error is neither: `fetch` doesn't reject for a 404 or a 500, only when the request fails ([MDN: fetch](https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch)). So a handler that tells the three apart looks like this:

```js
try {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
} catch (err) {
  if (err.name === 'TimeoutError') {
    // The server took longer than 5 seconds.
  } else if (err.name === 'AbortError') {
    // Someone cancelled it.
  } else {
    // Network failure, a bad status, or JSON that didn't parse.
  }
  throw err;
}
```

## A timeout and a cancel button together

A request often needs both: a deadline, and a way to stop it early, for example when the user leaves the page or types a new search. `AbortSignal.any()` takes several signals and aborts when the first of them does, and it has worked in all major browsers since March 2024 ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/any_static)):

```js
const controller = new AbortController();
cancelButton.onclick = () => controller.abort();

const res = await fetch(url, {
  signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
});
```

The error keeps the reason of the signal that fired first: `TimeoutError` for the deadline, `AbortError` for the button.

## The timeout also covers reading the body

`fetch` resolves as soon as the headers arrive. The body comes after, while you `await res.json()` or `res.text()`. The same signal stops that too: an abort ends the request and "consumption of any response bodies" ([MDN: AbortController](https://developer.mozilla.org/en-US/docs/Web/API/AbortController)). So `AbortSignal.timeout(5000)` is a deadline for the whole thing, headers and body. A large download that takes 8 seconds fails at 5, even though the server answered at once.

If what you want is a limit on waiting for the server to start answering, with no limit on the download, use a controller and clear the timer when the headers arrive:

```js
async function fetchWithHeaderTimeout(url, ms, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('No answer in time', 'TimeoutError')),
    ms,
  );
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer); // The headers are here; the body may take its time.
  }
}
```

This is also the way to write a timeout for a browser older than April 2024, since `AbortController` itself is older ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/AbortController)).

## The clock counts active time

The timeout is "based on active rather than elapsed time" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static)): it pauses while the page is in the back-forward cache or the code runs in a suspended worker. A page restored from the cache doesn't find every request already timed out. If you need a deadline in wall-clock time, compare `Date.now()` yourself.

## What happens with no timeout

In the browser, the standard sets no deadline, so how long a request may hang is up to the browser and the network. Set your own.

In Node.js, `fetch` is built on undici ([Node docs](https://nodejs.org/api/globals.html#fetch)), whose defaults are a 10-second limit to connect, 300 seconds to receive the headers, and 300 seconds between two chunks of the body ([undici Client options](https://undici.nodejs.org/#/docs/api/Client.md)). None of those is a deadline for the whole request: a server that sends one byte every few minutes keeps it open. Node has `AbortSignal.timeout()` too ([Node docs](https://nodejs.org/api/globals.html#static-method-abortsignaltimeoutdelay)), so the same line works there.

## Retrying after a timeout

A timeout means you stopped waiting, not that the server did nothing. A `POST` that timed out may have created the order anyway. Retry on your own only for methods the HTTP standard calls idempotent, such as `GET`, `PUT` and `DELETE` ([RFC 9110, section 9.2.2](https://www.rfc-editor.org/rfc/rfc9110#section-9.2.2)), and wait a little longer before each new try. For a request that repeats on a timer, [how to poll an API without wasting calls](/blog/poll-api-javascript) has a loop that waits for each answer, backs off and pauses in hidden tabs.

## In a Dotpane pane

We make Dotpane, where dashboards are built from panes that you write in HTML, CSS and JavaScript. A pane's [`dash.fetch`](/docs/dash-fetch) has a deadline built in and takes no signal of its own. A call that goes straight from the browser is given 10 seconds; if it fails or runs out, Dotpane makes the call instead. A call through Dotpane's servers allows the API 10 seconds and then rejects with a `DashError` whose `code` is `PROXY_TIMEOUT`, so a pane's code checks `err.code` rather than `err.name`.
