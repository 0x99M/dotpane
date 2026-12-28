---
title: 'Error codes: what each DashError means — Dotpane Docs'
description: 'Every DashError code: what it means, which dash call can raise it and what to do about it, plus the codes a pane never sees.'
date: 2026-11-11
updated: 2026-11-24
heading: Error codes
group: Reference
order: 3
related:
  - /docs/dash-fetch
  - /docs/limits
  - /docs/keys
---

When Dotpane stops something a pane asked for, the pane gets a `DashError`. It has a `name` of `"DashError"`, a `code` from the lists below, and a `message` written for people. Branch on `code`; the wording of `message` can change.

```js
try {
  const res = await dash.fetch('https://api.github.com/user', {
    headers: { authorization: 'Bearer {{secrets.GITHUB_TOKEN}}' },
  });
  if (!res.ok) throw new Error('GitHub answered ' + res.status);
  show(await res.json());
} catch (err) {
  if (err.name === 'DashError' && err.code === 'PROXY_SECRET_NOT_BOUND') {
    showMessage('Choose a GitHub key in this pane’s options.');
  } else {
    throw err;
  }
}
```

An error status from the API itself, such as 404 or 500, is not a `DashError`. The promise from `dash.fetch` resolves, with `ok` set to false.

`dash.fetch`, `dash.storage`, `dash.alert` and `dash.openLink` reject their promise. `dash.refresh`, `dash.on`, `dash.emit`, `dash.onProps` and `dash.onResize` throw straight away when an argument is wrong, with `VALIDATION_FAILED`.

## Errors from dash.fetch

| Code | What it means | What to do |
| ---- | ------------- | ---------- |
| <code class="code-name">PROXY_<wbr>URL_<wbr>INVALID</code> | The URL is not `https`, uses a port other than 443, has a user name or a password, names an IP address, is longer than 2,048 characters, contains a space, a control character or a backslash, or has a placeholder in its scheme or host. | Fix the URL. Encode spaces as `%20`. |
| <code class="code-name">PROXY_<wbr>HOST_<wbr>NOT_<wbr>ALLOWED</code> | The host is not in the manifest’s `network`. | Add it to `network`. On a canvas, the pane runs its last saved version, so save a version too. |
| <code class="code-name">PROXY_<wbr>SECRET_<wbr>UNKNOWN_<wbr>SLOT</code> | A placeholder names a slot the manifest does not declare, or something starts like a placeholder but is not one, for example `{{secrets.token}}` with a lower-case name. | Check the spelling, or add the slot under `secrets` in the manifest. |
| <code class="code-name">PROXY_<wbr>SECRET_<wbr>NOT_<wbr>BOUND</code> | The slot has no key chosen for it on this pane. | On the canvas, click the pane while editing and choose one under Keys. In the editor, choose it under Test values. |
| <code class="code-name">PROXY_<wbr>SECRET_<wbr>HOST_<wbr>MISMATCH</code> | The host is missing from the slot’s `hosts`, or from the key’s allowed hosts. A key is only sent to a host both allow. | Add the host where it is missing: the slot in the manifest, or the key on the Keys page. |
| <code class="code-name">PROXY_<wbr>SECRET_<wbr>PLACEMENT</code> | A key is in the URL or the body, and its owner allows it in a header only (the default); or it is in more than one header. | Send the key in one header if the API accepts that. If the API takes its key in the URL or the body, the key's owner allows that on the Keys page. |
| <code class="code-name">PROXY_<wbr>BLOCKED_<wbr>ADDRESS</code> | The host resolves to a private, local or otherwise internal address. | Dotpane only calls public addresses. Use the API’s public hostname. |
| <code class="code-name">PROXY_<wbr>DNS_<wbr>FAILED</code> | The host could not be resolved. | Check the hostname. If it is right, try again later. |
| <code class="code-name">PROXY_<wbr>TIMEOUT</code> | The API did not finish answering within 10 seconds. | Ask for less data, or keep answers with the `cache` option so fewer calls go out. |
| <code class="code-name">PROXY_<wbr>RESPONSE_<wbr>TOO_<wbr>LARGE</code> | The response is larger than 2 MB once decompressed. | Ask for less: a smaller page, fewer fields, a filter. |
| <code class="code-name">PROXY_<wbr>REQUEST_<wbr>TOO_<wbr>LARGE</code> | The body is larger than 256 KB, or the whole request is larger than 300 KB once encoded. Binary bodies fit up to about 220 KB. | Send a smaller body, or split it over several calls. |
| <code class="code-name">PROXY_<wbr>UPSTREAM_<wbr>ERROR</code> | The connection to the API failed, for example with a TLS error, or it was refused or reset. | Check that the API is up and its certificate is valid. Try again later. |
| <code class="code-name">QUOTA_<wbr>EXCEEDED</code> | The account has made all its calls for this calendar month (UTC). On a canvas someone shared on their keys, it is the owner’s month that is used up, and the message says so. | Wait for the next month, or move to a bigger plan. Answers served from the cache don’t count, so the `cache` option makes a month last longer. |
| <code class="code-name">EGRESS_<wbr>UNAVAILABLE</code> | Dotpane could not reach the separate service that sends requests. | Try again shortly. |
| <code class="code-name">KMS_<wbr>UNAVAILABLE</code> | Dotpane could not decrypt a key because the key service did not answer. Only calls with a placeholder can get this. | Try again shortly. |

The first five codes are checked in the order shown, and the first failure stops the call. All five are checked before any key is decrypted.

## Errors from any call

| Code | When | What to do |
| ---- | ---- | ---------- |
| <code class="code-name">VALIDATION_<wbr>FAILED</code> | An argument is not valid. In the browser: a URL that is not a string, an unknown method, a body on GET or HEAD, `cache` outside 0 to 3,600 or on a method other than GET, a storage key that is empty or longer than 128 characters, a value or payload that cannot be turned into JSON, an event name longer than 64 characters, an event payload over 16 KB, an alert title that is empty or longer than 80 characters, a callback that is not a function. On the server: more than 30 headers or 8 KB of them, a placeholder in a header name, a key with a line break used in a header, a storage value over 64 KB, or, in the preview, a draft manifest that is not valid. | Read `message`; it names the problem. |
| <code class="code-name">RATE_<wbr>LIMITED</code> | Too many calls. For `dash.fetch`: more than your plan’s calls a minute or calls at once for the account (60 and 10 on Pro), or more than 60 a minute or 10 at once for this pane. For `dash.storage`: more than 60 writes a minute, or more than 210 calls at once (10 run and 200 wait their turn), for this pane. For `dash.alert`: more than 10 an hour or 5 a minute from this pane. For any call: more than 200 messages a second from this pane. Dotpane also answers this way when it cannot check the limits for a moment, rather than letting calls through. The numbers for every plan are in [Limits](/docs/limits). | Make fewer calls: refresh less often, keep answers with `cache`, and wait before trying again. |
| <code class="code-name">LIMIT_<wbr>REACHED</code> | `dash.storage.set` would take the pane past 100 keys or 256 KB in all. Listening to more than 100 event names gives the same code, but `dash.on` does not throw; the refusal goes to the browser’s console. | Remove keys you no longer need with `dash.storage.remove`. |
| <code class="code-name">FORBIDDEN</code> | The call is not allowed where the pane is running. `dash.alert` from a read-only link, from a canvas someone shared with you, or from a pane added from the Marketplace. `dash.openLink` without a click or a key press. `dash.fetch` on a read-only link or a canvas shared on its owner’s keys, for anything but a GET the owner’s own pane made in the last week. `dash.fetch` on a canvas shared on your own keys, for a method other than GET or HEAD, or while the panes can reach a host you have not approved. | Read `message`; it says which rule applied. A pane meant to be shared should load its data with GET. |
| <code class="code-name">NOT_<wbr>FOUND</code> | The pane is no longer there, for example because it was removed from the canvas in another tab. `dash.storage.get` for a key that does not exist is not an error: it resolves with `undefined`. Something that is not yours answers this way too, as if it did not exist. | Reload the page. |
| <code class="code-name">UNAUTHENTICATED</code> | You are no longer signed in, for example because you signed out in another tab or the session ended. | Sign in again. |
| <code class="code-name">CSRF_<wbr>REJECTED</code> | The app’s request to Dotpane’s servers failed the check against cross-site requests. The app passes this check on its own, so a pane should not see it. | Reload the page. |
| <code class="code-name">PANE_<wbr>HELD</code> | A pane added from the Marketplace that Dotpane has since removed. Its calls are refused, and the canvas shows why it stopped. | Choose **Keep it** on the pane if you trust its code, or remove it from the canvas. |
| <code class="code-name">INTERNAL</code> | Something went wrong inside Dotpane, the app could not reach Dotpane’s servers, or it got a reply it could not read. | Try again. If it keeps happening, [contact us](/contact). |

## Codes a pane does not see

These codes are part of the same list, so they appear in the types the editor knows. They come from the app’s own screens, not from `dash` calls.

| Code | What it means |
| ---- | ------------- |
| <code class="code-name">INVITE_<wbr>REQUIRED</code> | Sign-in only, while sign-up is by invitation. The sign-in page says so when an address has no invite. |
| <code class="code-name">MAGIC_<wbr>LINK_<wbr>INVALID</code> | Sign-in only. The emailed link expired or was already used; the sign-in page asks you to request a new one. |
| <code class="code-name">LAYOUT_<wbr>CONFLICT</code> | The canvas layout was changed somewhere else, such as in another tab. The canvas asks you to reload it. |
| <code class="code-name">LAYOUT_<wbr>INVALID</code> | A pane would overlap another, go past the edge of the grid, or break its manifest’s `min` or `max` size. Also when a pane you add does not fit. |
| <code class="code-name">PANE_<wbr>IN_<wbr>USE</code> | You tried to delete a pane that is still on a canvas. Remove it from those canvases first; the app lists them. |
| <code class="code-name">SECRET_<wbr>IN_<wbr>USE</code> | You tried to delete a key that placed panes use. The app lists them and lets you delete it anyway. See [Keys](/docs/keys#delete-a-key). |
| <code class="code-name">BILLING_<wbr>UNAVAILABLE</code> | Settings, Plan and billing only. Payments couldn’t be started or managed right now. Try again in a minute. |
| <code class="code-name">ALREADY_<wbr>SUBSCRIBED</code> | Settings, Plan and billing only. You already have a subscription; change it there, or cancel it with Cancel the plan. |
| <code class="code-name">PLAN_<wbr>CHANGE_<wbr>UNAVAILABLE</code> | Settings, Plan and billing only. The plan could not be switched: you are already on it, your last payment did not go through, the subscription is set to end, or Paddle refused the change. Nothing changed, and the message says which it was. |
