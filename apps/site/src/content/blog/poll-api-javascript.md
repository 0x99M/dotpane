---
title: How to poll an API from JavaScript without wasting calls
description: 'setInterval with fetch overlaps, keeps calling from hidden tabs and ignores rate limits. A polling loop that waits, pauses, backs off and obeys Retry-After.'
date: 2026-11-29
updated: 2026-12-08
summary: Why setInterval with fetch goes wrong, and a loop that waits for the answer, pauses in hidden tabs, backs off and obeys Retry-After.
tag: Guide
related:
  - /docs/dash-refresh
  - /blog/fetch-timeout-javascript
  - /blog/cors-error-fetch
  - /blog/read-status-page-as-json
---

Polling means asking an API the same question again on a timer. The version everyone writes first is three lines:

```js
setInterval(async () => {
  const res = await fetch('https://api.example.com/v1/orders');
  render(await res.json());
}, 5000);
```

It works on your machine, with a fast API and one tab open. It goes wrong in four ways once any of those change. This post goes through the four and ends with a loop that handles them.

## What goes wrong

- **Calls overlap.** `setInterval` fires every five seconds whether or not the last call has answered. When the API takes eight seconds, two calls are in the air at once, and they can come back in the wrong order, so the page shows the older answer last.
- **Hidden tabs keep calling.** A tab nobody is looking at goes on asking. Browsers slow timers in hidden tabs, but they do not stop them. Firefox on desktop enforces a minimum of one second ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout#timeouts_in_inactive_tabs)). Chrome checks a hidden page’s timers once a second. Once the page has been hidden for more than five minutes and its timers keep setting each other, Chrome checks once a minute ([Chrome’s notes on version 88](https://developer.chrome.com/blog/timer-throttling-in-chrome-88)). A forgotten tab can still make over a thousand calls a day.
- **Errors are retried at full speed.** When the API is down or limiting you, the loop keeps the same pace, which is the opposite of what the API asked for.
- **Nothing stops it.** There is no handle to cancel it when the part of the page that needed the data is gone.

## Wait for the answer, then set the timer

Replace `setInterval` with a `setTimeout` that is set again only after the call has finished. Calls can no longer overlap, because the next one doesn’t exist until this one is done:

```js
async function run() {
  try {
    const res = await fetch(url);
    if (res.ok) render(await res.json());
  } finally {
    setTimeout(run, 5000);
  }
}
run();
```

The interval is now the gap between an answer and the next question. That is almost always what you want.

## Give each call a deadline

A call that never answers would stop this loop for good, since the next timer is set only when the call ends. `AbortSignal.timeout()` ends it for you: the `fetch` rejects with a `TimeoutError` after the time you give ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static)).

```js
const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
```

## Pause while nobody is looking

The Page Visibility API tells you when the tab goes to the background and when it comes back: `document.hidden` is true while it is hidden, and a `visibilitychange` event fires on each change ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API)). Clear the timer when the page is hidden. When it is shown again, call at once if a call is overdue, so the person looking at the page sees fresh data and not what was true an hour ago.

## Slow down when the API says so

An API that limits you answers 429 Too Many Requests, and it may add a `Retry-After` header saying how long to wait ([RFC 6585, section 4](https://www.rfc-editor.org/rfc/rfc6585#section-4)). The value is either a number of seconds or a date ([RFC 9110, section 10.2.3](https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3)):

```http
Retry-After: 120
Retry-After: Fri, 31 Dec 1999 23:59:59 GMT
```

Read both forms, and wait at least that long. GitHub, for one, tells clients to do exactly this and warns that continuing to call while limited may get an integration banned ([GitHub’s REST API best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api), read 29 November 2026).

When there is no such header, or the call failed in another way, back off: wait longer after each failure in a row, up to a ceiling. Add randomness, so that a thousand pages that all saw the same outage do not all come back in the same second. AWS’s write-up of this, [Exponential Backoff and Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), compares the ways to do it.

One browser detail: when the API is on another origin, your code can read `Retry-After` only if the API names it in `Access-Control-Expose-Headers`. Only a short list of response headers is readable by default ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Expose-Headers)). If `res.headers.get('retry-after')` is `null` on a 429, that is the likely reason, and backing off is all you can do.

## The whole loop

```js
function poll(url, { every, timeout = 10_000, onData, onError = console.warn }) {
  let timer;
  let running = false;
  let stopped = false;
  let failures = 0;
  let nextAt = 0;

  async function run() {
    if (stopped || running) return;
    running = true;
    let wait = every;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if (res.ok) {
        failures = 0;
        onData(await res.json());
      } else {
        failures += 1;
        wait = retryAfterMs(res) ?? backoffMs(every, failures);
        onError(new Error(`HTTP ${res.status}`));
      }
    } catch (err) {
      failures += 1;
      wait = backoffMs(every, failures);
      onError(err);
    }
    running = false;
    nextAt = Date.now() + wait;
    schedule();
  }

  // One timer at most, and none while the page is hidden.
  function schedule() {
    clearTimeout(timer);
    if (stopped || document.hidden) return;
    timer = setTimeout(run, Math.max(0, nextAt - Date.now()));
  }

  document.addEventListener('visibilitychange', schedule);
  schedule();

  return function stop() {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', schedule);
  };
}

// "Retry-After: 120" or "Retry-After: Fri, 31 Dec 1999 23:59:59 GMT"
function retryAfterMs(res) {
  const value = res.headers.get('retry-after');
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

// Double the ceiling on every failure, up to 15 minutes, and pick a random wait under it.
function backoffMs(every, failures) {
  const ceiling = Math.min(every * 2 ** failures, 15 * 60_000);
  return every + Math.random() * (ceiling - every);
}
```

Use it like this, and keep the function it returns:

```js
const stop = poll('https://api.example.com/v1/orders', {
  every: 60_000,
  onData: render,
});
// later, when the view is closed:
stop();
```

Because `schedule` works from the time the next call is due, a page that comes back from the background calls at once only when a call is overdue. If the API said “wait ten minutes” and the tab was hidden for two, it still waits the other eight.

## Ask only for what changed

Many APIs send an `ETag` with each answer. Send it back in `If-None-Match` and the API answers 304 Not Modified with no body when nothing has changed. Some APIs reward this: on GitHub, a 304 to a request made with a token does not count against the primary rate limit ([GitHub’s REST API best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api), read 29 November 2026).

In a browser you often get this without writing it. With the default cache mode, `fetch` looks in the HTTP cache first. When its copy is stale, it makes the conditional request itself. If the server says nothing changed, it hands you the cached body ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Request/cache)). That depends on the caching headers the API sends, so look in the Network tab for 304 answers before you rely on it.

## Pick the interval from the data

- **How often does the answer change?** Polling a daily total every five seconds buys nothing.
- **What does the API allow?** GitHub allows 60 requests an hour without a token ([its rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), read 29 November 2026). One call a minute to one endpoint uses all of it.
- **Multiply before you ship.** Calls an hour are 3,600 ÷ the interval in seconds × the endpoints you poll × the tabs that are open. Three endpoints every 30 seconds in two tabs is 720 calls an hour.
- **Obey the API’s own hint.** Some answers say how often to ask. GitHub sends an `x-poll-interval` header on some endpoints and asks you to wait at least that many seconds (same best-practices page).

## When not to poll

Polling is the right tool when the API offers nothing else. When it does, use that:

- **Webhooks.** The API calls you when something changes. GitHub’s advice is to subscribe to webhook events instead of polling (same best-practices page). A webhook needs a server of yours with a public address, so it does not help a page that has none.
- **A stream.** Some APIs keep one connection open and push changes over it, with server-sent events or a WebSocket. Then there is no interval to choose.

## In Dotpane

We make Dotpane, where a dashboard is built from panes: small pieces of HTML, CSS and JavaScript that you write or add ready-made. Polling is most of what a pane does, so the loop above is built in as [`dash.refresh`](/docs/dash-refresh):

```js
dash.refresh(300, async () => {
  const res = await dash.fetch('https://api.github.com/repos/nodejs/node/releases/latest');
  if (!res.ok) return;
  document.querySelector('#version').textContent = (await res.json()).tag_name;
});
```

- The function runs straight away, then every 300 seconds.
- Runs never overlap. If one is still going when the next is due, that one is skipped.
- Runs are skipped while the pane is scrolled out of view or its tab is in the background. If one was missed, the function runs once when the pane is shown again.
- The shortest interval depends on the plan: 5 minutes on Free, 15 seconds on Pro and Max, 5 seconds on Ultra. A smaller number is raised to it.
- `dash.fetch` takes a `cache` option, in seconds up to an hour: the same GET asked again within that time is answered from the cache.

The [Live requests chart](/panes/live-requests-chart) and [Deploy log](/panes/deploy-log) examples poll this way every 15 seconds, with their full code.

What it doesn’t do: it does not back off for you. The `retry-after` and rate-limit headers are passed to your code, and reading them, as `retryAfterMs` does above, is still yours to write. And a pane runs only while its canvas is open in a browser, so this is no replacement for a job that must run on a schedule with nobody watching.
