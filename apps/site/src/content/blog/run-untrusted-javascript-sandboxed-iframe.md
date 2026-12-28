---
title: How to run untrusted JavaScript in a sandboxed iframe
description: 'Why allow-scripts with allow-same-origin undoes the sandbox, what the sandbox doesn’t block, and the origin, CSP and postMessage rules that close the gaps.'
date: 2026-11-22
updated: 2026-11-24
summary: The iframe sandbox is a good start and a poor finish. The attribute, the origin, the CSP and the messages, one at a time.
tag: Engineering
related:
  - /blog/ssrf-protection-fetch-endpoint
  - /blog/hide-api-key-frontend-javascript
  - /security
  - /panes
---

Plugins, widgets, user-written templates, code playgrounds: sooner or later an app wants to run JavaScript that somebody else wrote. In the browser the usual answer is an `<iframe>` with the `sandbox` attribute, and it is the right start. On its own it leaves gaps: one common combination of keywords switches it off, it does nothing about network requests, and the messages coming out of the frame are as untrusted as the code that sent them.

This post goes through each part in turn. It follows what Dotpane does for every pane, the small piece of HTML, CSS and JavaScript a user writes and places on a canvas.

## Start from an empty sandbox

A bare `sandbox` attribute, with no keywords, turns almost everything off: scripts, forms, pop-ups, `alert()`, downloads, navigating the page that contains the frame. Each keyword gives one thing back. The HTML standard defines 13 of them today; these are the ones that matter for untrusted code:

<div class="table">
<table>
<thead><tr><th scope="col">Keyword</th><th scope="col">What it gives back</th></tr></thead>
<tbody>
<tr><th scope="row"><code>allow-scripts</code></th><td>Running JavaScript. You need this one.</td></tr>
<tr><th scope="row"><code>allow-same-origin</code></th><td>The frame’s real origin, with its cookies and storage. See the next section before adding it.</td></tr>
<tr><th scope="row"><code>allow-forms</code></th><td>Submitting forms.</td></tr>
<tr><th scope="row"><code>allow-popups</code></th><td>Opening new windows and tabs. They stay sandboxed unless <code>allow-popups-to-escape-sandbox</code> is also set.</td></tr>
<tr><th scope="row"><code>allow-modals</code></th><td><code>alert()</code>, <code>confirm()</code>, <code>prompt()</code> and <code>print()</code>.</td></tr>
<tr><th scope="row"><code>allow-top-navigation</code></th><td>Sending the whole tab somewhere else, such as a fake sign-in page.</td></tr>
<tr><th scope="row"><code>allow-downloads</code></th><td>Starting a download.</td></tr>
</tbody>
</table>
</div>

Start with `sandbox="allow-scripts"` and add a keyword only when you can say why you need it. Dotpane’s pane frames have exactly `allow-scripts` and nothing else, and a test fails if anyone adds a second keyword.

## Never combine allow-scripts and allow-same-origin

This is the most common mistake, because it is what makes `localStorage` and cookies work inside the frame again, and the frame’s code often needs them.

If the frame’s page has the same origin as the page that embeds it, the two keywords together undo the sandbox. The HTML standard says so in a warning: the embedded page can remove the `sandbox` attribute from its own iframe and reload itself, and the reloaded page runs with no sandbox at all. With the same origin it can also reach into the parent page directly through `window.parent`, read its DOM, and make requests with your user’s cookies.

On a different origin the escape doesn’t work, but the frame then gets that origin’s cookies and storage. If every user’s code runs on the same content domain, every piece of untrusted code shares the same storage and can read and overwrite what the others saved.

Without `allow-same-origin`, the frame gets a unique opaque origin. In practice:

- **No cookies and no storage of its own.** Reading `document.cookie` or `localStorage` throws a `SecurityError`. If the code needs to save something, give it an API that goes through the parent, as Dotpane does with `dash.storage`.
- **Its messages arrive from the origin `"null"`.** Every opaque-origin frame has that same origin, which matters for the messaging section below.
- **Its requests carry `Origin: null`.** The browser treats them as cross-origin everywhere, including to your own API, so CORS applies to them. Never allow the origin `null` in your API’s CORS settings: every sandboxed frame on the web sends it.

## Serve the frame from a different domain

The sandbox is an attribute on one iframe element. Open the frame’s URL directly in a tab and the same code runs with no sandbox and with that URL’s real origin. If that URL is on your app’s domain, the code runs as your app.

So serve the untrusted content from a separate registrable domain, not a subdomain. A subdomain of your app is still the same *site*: cookies set for the parent domain reach it, and browsers count requests between the two as same-site, so `SameSite` cookies don’t protect you. GitHub moved GitHub Pages from `github.com` subdomains to `github.io` in 2013 for this reason, citing attacks on the main `github.com` session through related-domain cookies.

Dotpane serves pane frames from a domain of its own, separate from the app’s domain. The service that serves them refuses to start in production if its origin shares a registrable domain with the app’s.

Two more protections are worth adding on the frame’s own response:

- **`frame-ancestors`** in its Content-Security-Policy names the only page that may embed it, so nobody else can put your runtime in their own page.
- **`sandbox`** as a CSP directive (`Content-Security-Policy: sandbox allow-scripts`) sandboxes the document even when it is opened directly in a tab. It is optional when the domain is separate, and a cheap extra if your frame works with it.

## The sandbox doesn’t stop network requests

A sandboxed frame with `allow-scripts` can still call `fetch()`, add an `<img>` whose address carries data in the query string, or load a script from anywhere. If the frame ever sees something private, such as data from your API or another user’s values, it can send it to any server it likes.

That is the job of the frame document’s Content-Security-Policy, sent as a header with the frame’s HTML. A frame loaded from its own URL gets its policy from its own response, not from the parent page. Start from nothing allowed and add back what the code needs:

```http
Content-Security-Policy: default-src 'none'; script-src https://frames.example.net 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors https://app.example.com
```

`connect-src 'none'` stops `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource`. `img-src` without `https:` stops images from carrying data out. `form-action 'none'` covers forms, even ones the sandbox would allow. If the code must call an API, [list that API’s host in `connect-src`](/blog/csp-connect-src-refused-to-connect) rather than allowing everything.

Dotpane’s frames have `connect-src 'none'` unless the pane’s manifest declares the hosts it calls; then the frame may connect to exactly those hosts, for requests that carry no key. A request with one of your keys never comes from the frame: it goes to Dotpane’s proxy, which adds the key on the server.

Turn off device features too. An empty `allow` attribute on the iframe delegates none of them, and a `Permissions-Policy` header on the frame’s response, such as `camera=(), microphone=(), geolocation=()`, switches them off for the document itself.

## Treat every message from the frame as hostile

The frame needs to talk to your app, through `postMessage`. Both directions need care.

**Sending to the frame.** You can’t name an opaque origin as the target, so the first message has to use `'*'`. Send nothing private in it. Use it to hand over a `MessageChannel` port, then talk only over that port: only the page that holds the other end can use it, and no other window or frame can post into it.

**Receiving from the frame.** `event.origin` is `"null"` for every sandboxed frame on the page, so it can’t tell two frames apart. Check `event.source` against your own iframe’s `contentWindow`, or use the port. Then validate the message itself: its type, every field and its size, with a schema, before doing anything. Limit how often you act on messages, too. Untrusted code can send thousands a second.

```js
const frame = document.createElement('iframe');
frame.setAttribute('sandbox', 'allow-scripts');
frame.setAttribute('allow', '');
frame.setAttribute('referrerpolicy', 'no-referrer');
frame.src = 'https://frames.example.net/runtime.html';

let loads = 0;
frame.addEventListener('load', () => {
  // A second load means the code navigated the frame: stop it instead of trusting the new page.
  if (++loads > 1) return frame.remove();

  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (event) => {
    const message = parseMessage(event.data); // your schema check: null if anything is off
    if (message === null) return;
    handle(message); // only the actions you chose to offer, each with its own limits
  };
  // Only the port and non-secret data go through window.postMessage.
  frame.contentWindow.postMessage({ type: 'init' }, '*', [port2]);
});

document.querySelector('#slot').append(frame);
```

The frame’s side listens for `init` once, keeps the port, and from then on sends everything through it. The runtime you serve in the frame sets that up before the untrusted code runs.

Never `eval` a message’s contents in the parent, never put its strings into `innerHTML`, and don’t give the frame a general “call this URL for me” action. Offer a short list of named actions, each with its own checks. Dotpane’s frames have eleven, such as fetch, reading and writing storage, and opening a link, and the app checks and rate-limits every message before it acts.

## What the sandbox can’t do

Two things remain after all of this:

- **It runs on the user’s own device.** Untrusted code can still spin the CPU, allocate memory, or draw something misleading inside its own box. The frame’s size and position are yours, so it can’t cover the rest of your page. For heavy or long-running work, consider a server-side sandbox instead.
- **It can’t protect what you hand it.** Anything you put in a message, the frame can read and keep. Keys and other secrets in particular never belong in the frame. [How to hide an API key in frontend JavaScript](/blog/hide-api-key-frontend-javascript) covers where they go instead.

## The checklist

- `sandbox="allow-scripts"` and nothing you can’t justify. Never with `allow-same-origin` on your own origin.
- The frame on its own registrable domain, with `frame-ancestors` naming your app.
- A strict CSP on the frame’s response: `connect-src 'none'` or a short list of hosts, `img-src` without `https:` if it may see private data.
- An empty `allow`, and a `Permissions-Policy` that turns off device features.
- One `postMessage` to hand over a `MessageChannel` port, then the port only.
- Every incoming message checked against a schema, limited in size and rate, and mapped to a short list of actions.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

Every pane runs this way: `sandbox="allow-scripts"` only, on a separate domain, with a CSP that allows only the hosts the pane declares, and every message checked before the app acts on it. You write the pane; the sandbox is already there.

[How Dotpane is secured](/security) · [How dash.fetch works](/docs/dash-fetch)

</aside>
