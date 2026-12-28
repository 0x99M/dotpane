---
title: '“Refused to connect”: how to fix a CSP connect-src error'
description: 'Your own page’s Content Security Policy blocked the fetch, not the API. How to find the policy, what connect-src must list, and how to tell it from CORS.'
date: 2026-11-29
updated: 2026-12-08
summary: Your own page’s policy blocked the call, not the API. How to find the policy, what to add to it, and how to tell this error from CORS.
tag: Guide
related:
  - /blog/cors-error-fetch
  - /blog/mixed-content-blocked-fetch
  - /blog/run-untrusted-javascript-sandboxed-iframe
  - /docs/manifest
---

“Refused to connect” means the page’s own Content Security Policy does not allow a connection to the address you are calling. The request never left the browser. The API did nothing wrong, and nothing in the `fetch` call can fix it.

The fix is in the policy your page is served with: add the API’s host to `connect-src`. The work is finding where that policy comes from.

## The messages

We ran one page with the policy `connect-src 'self'` and one `fetch` to another host in three browser engines on 29 November 2026. These are the console lines, word for word:

<div class="table">
<table>
<thead><tr><th scope="col">Browser</th><th scope="col">The console says</th></tr></thead>
<tbody>
<tr><th scope="row">Chromium 158, Chrome’s engine</th><td>Connecting to 'https://api.example.test/data' violates the following Content Security Policy directive: "connect-src 'self'". The action has been blocked.<br><br>Fetch API cannot load https://api.example.test/data. Refused to connect because it violates the document's Content Security Policy.</td></tr>
<tr><th scope="row">Firefox 159</th><td>Content-Security-Policy: The page’s settings blocked the loading of a resource (connect-src) at https://api.example.test/data because it violates the following directive: “connect-src 'self'”</td></tr>
<tr><th scope="row">WebKit 27.2, Safari’s engine</th><td>Refused to connect to https://api.example.test/data because it does not appear in the connect-src directive of the Content Security Policy.</td></tr>
</tbody>
</table>
</div>

When the policy has no `connect-src` and the block comes from `default-src`, Chrome adds “Note that 'connect-src' was not explicitly set, so 'default-src' is used as a fallback.” and WebKit says the address “appears in neither the connect-src directive nor the default-src directive”.

In your code all three surface as the same bare `TypeError` a CORS failure gives: “Failed to fetch” in Chrome, “NetworkError when attempting to fetch resource.” in Firefox and “Load failed” in WebKit. The error object does not say which rule stopped the call. The console does, so read it first.

## Is it CSP or CORS?

The two get confused because the code sees the same error. They are different rules, set by different parties:

<div class="table">
<table>
<thead><tr><th scope="col"></th><th scope="col">CSP</th><th scope="col">CORS</th></tr></thead>
<tbody>
<tr><th scope="row">Who sets the rule</th><td>The page you are on, in its own response headers</td><td>The API you are calling, in its response headers</td></tr>
<tr><th scope="row">What it says</th><td>Where this page’s code may connect</td><td>Which pages may read this API’s answers</td></tr>
<tr><th scope="row">Is the request sent?</th><td>No</td><td>Usually yes; the answer is withheld</td></tr>
<tr><th scope="row">The console names</th><td>Content Security Policy and a directive</td><td>CORS, or Access-Control-Allow-Origin</td></tr>
<tr><th scope="row">Where the fix goes</th><td>Your page’s server or HTML</td><td>The API, or a server that calls it for you</td></tr>
</tbody>
</table>
</div>

Both can apply to one call. Once the policy allows the host, the API still has to allow your page, and you may meet [a CORS error](/blog/cors-error-fetch) next.

## What connect-src covers

`connect-src` limits the addresses a page’s scripts may connect to. It governs `fetch()`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon()` and the `ping` attribute of links ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src)). If a policy has no `connect-src`, `default-src` is used in its place. A policy with neither puts no limit on connections.

So `default-src 'self'` alone already means “connect only to my own origin”.

## Find where the policy comes from

A page can get a policy from two places, and more than one at a time:

- **A response header.** Open the Network tab, click the request for the page itself (the document, not the API call) and look for `Content-Security-Policy` under the response headers.
- **A meta tag.** Search the page’s HTML for `<meta http-equiv="Content-Security-Policy"`.

Then find who added it. The usual places:

- **Your server code or a middleware.** Helmet for Express, for example, sends `default-src 'self'` by default and no `connect-src`, so every call to another host is blocked until you configure it ([Helmet’s documentation](https://helmetjs.github.io/), read 29 November 2026).
- **The web server or proxy in front of it.** In nginx it is an `add_header` line. Two details there cause surprises. First, `add_header` lines are inherited from the level above only if the current level has none of its own. Second, without the `always` parameter the header is not added to every response code ([nginx documentation](https://nginx.org/en/docs/http/ngx_http_headers_module.html), read 29 November 2026).
- **Your host’s settings**, in a headers file or a dashboard.
- **A template** that writes the meta tag.

To see the policy that fired without leaving the page, listen for the event the browser raises on each violation ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Element/securitypolicyviolation_event)):

```js
document.addEventListener('securitypolicyviolation', (e) => {
  console.log(e.effectiveDirective, e.blockedURI, e.originalPolicy);
});
```

In our test this printed `connect-src`, the blocked address and the full text of the policy in all three engines.

## Several policies: every one must allow the call

If the page gets two policies, say one from a header and one from a meta tag, a connection has to pass both ([CSP Level 3, “The effect of multiple policies”](https://www.w3.org/TR/CSP3/#multiple-policies)). A second policy can only take away. We checked both orders in the three engines: a header that allowed the API with a meta tag that did not, and the reverse. The call was blocked each time.

So adding a looser meta tag to a page whose header is strict does nothing. Change the strict one.

## The fix

List the API’s origin in `connect-src`, in the policy that blocked it:

```http
Content-Security-Policy: default-src 'self'; connect-src 'self' https://api.example.com
```

What to get right:

- **Keep `'self'`.** Once `connect-src` exists it replaces `default-src` for connections. If the page also calls its own origin, `'self'` has to be in the new list.
- **A wildcard covers subdomains only.** `https://*.example.com` allowed `api.example.com` and `a.b.example.com` in our test and blocked `example.com` itself, in all three engines. List the bare domain too if you call it. The matching rule is in [CSP Level 3](https://www.w3.org/TR/CSP3/#match-hosts).
- **WebSockets have their own scheme.** For a socket on another host, list it as `wss://realtime.example.com`. For your own host, `'self'` on an `https` page also allowed `wss://` to the same host in the three engines we tested. MDN notes that not every browser does this, so add the `wss://` address if you support older ones.
- **Don’t open it to everything.** `connect-src *` or `connect-src https:` makes the error go away by removing the rule. The rule exists so that a script injected into your page cannot send what it reads to a host of its choosing. List the hosts you call.

With Helmet, the directives you give are merged into its defaults:

```js
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        'connect-src': ["'self'", 'https://api.example.com'],
      },
    },
  }),
);
```

In nginx, change the existing line where it is defined, and remember the inheritance rule above if a `location` block has `add_header` lines of its own:

```nginx
add_header Content-Security-Policy "default-src 'self'; connect-src 'self' https://api.example.com" always;
```

As a meta tag, when you can’t set headers:

```html
<meta
  http-equiv="Content-Security-Policy"
  content="default-src 'self'; connect-src 'self' https://api.example.com"
/>
```

A policy in a meta tag applies only to what comes after it in the document, so put it first in the `<head>` ([CSP Level 3, the meta element](https://www.w3.org/TR/CSP3/#meta-element)).

## Try a policy without breaking the page

The `Content-Security-Policy-Report-Only` header reports what a policy would block and blocks nothing ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy-Report-Only)). In our test the `fetch` went through in all three engines, and the console said why it would not have. Chrome ends the line with “The policy is report-only, so the violation has been logged but no further action has been taken.” Firefox starts it with “(Report-Only policy)” and WebKit with “[Report Only]”.

Use it to try a tighter policy on a live page before you enforce it. It is a header only: the meta tag does not support it (same section of CSP Level 3).

The reverse also matters when you debug. A console line marked report-only is not the reason your call failed.

## Pitfalls

- **Development and production differ.** If your dev server sends no policy, the error first appears after deploy. Send the same policy in development, with the dev server’s own addresses added. A dev server that reloads the page over a WebSocket needs its `ws://` address in that list.
- **The error page has another policy.** If headers are added per route or per status, the 404 or the login page may have a stricter policy than the rest. Check the document request of the page that fails, not of the home page.
- **Fixing CSP uncovers CORS.** As above: the next error may be the API’s rule, and that one is fixed somewhere else.

## Inside a frame that runs someone else’s code

There is one case where you want this error. If your page runs code you didn’t write, in a sandboxed frame, a strict `connect-src` on the frame’s own document is what keeps that code from sending data wherever it likes. We wrote about that setup in [how to run untrusted JavaScript in a sandboxed iframe](/blog/run-untrusted-javascript-sandboxed-iframe).

We make Dotpane, where each pane of a dashboard runs in such a frame. A pane’s frame is served with `connect-src 'none'` unless the pane’s [manifest](/docs/manifest) lists hosts under `network`. Then the frame may connect to exactly those hosts, over `https`. A plain `fetch` to any other host from pane code produces the messages at the top of this page, by design. The way through is to add the host to the manifest and call it with `dash.fetch`, which also covers the CORS half: when the browser can’t make the call, Dotpane’s servers make it.
