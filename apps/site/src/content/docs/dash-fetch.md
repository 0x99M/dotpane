---
title: 'dash.fetch: make API requests from a pane — Dotpane Docs'
description: 'Reference for dash.fetch: its options, the response object, how to add a key with a placeholder, the limits and every error code.'
date: 2026-11-11
updated: 2026-11-28
heading: dash.fetch
group: SDK
order: 1
code: true
---

Make an HTTP request from a pane. Dotpane’s servers send it, so the browser’s CORS rules do not apply, and the request can carry a key that the pane can’t read.

```ts
dash.fetch(url: string, init?: DashFetchInit): Promise<DashResponse>
```

## Example

Load the signed-in user from GitHub. The token is one of your keys, chosen for the pane’s GITHUB_TOKEN slot.

```js
const res = await dash.fetch('https://api.github.com/user', {
  headers: { authorization: 'Bearer {{secrets.GITHUB_TOKEN}}' },
  cache: 60,
});

if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
const user = await res.json();
document.querySelector('#name').textContent = user.login;
```

> The placeholder is replaced on the server. The host must be listed under `network` in the pane’s manifest and in the key’s allowed hosts, or the call is refused. A placeholder works in a header value, in the URL’s path and query, and in a text body. For HTTP Basic, write `Basic {{basic:USER_SLOT:PASSWORD_SLOT}}` in a header, and for Google’s private APIs `Bearer {{google:SLOT:scope}}`: see [Keys](/docs/keys).

## Calls without a key

A GET with no `{{secrets.…}}`, `{{basic:…}}` or `{{google:…}}` in it, to a host under `network`, goes straight from the browser when the API allows browser calls (CORS). Each person then reaches the API from their own address, so a popular pane doesn’t run into the API’s per-address limits, and the call isn’t counted against the month. If the browser can’t make the call, Dotpane makes it, and your code doesn’t change either way. The pane can’t connect to any host that isn’t under `network`.

When Dotpane makes a call without a key or an `Authorization` header, the answer can be shared: with `cache`, everyone asking for the same URL with the same headers gets the same answer, and if the API is down or limiting Dotpane, the last good answer (up to an hour old) comes back instead of the error. These answers have `fromCache: true` and don’t count as calls.

## Options

| Option    | Type                                    | What it does                                                                                                                    |
| --------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `method`  | `string`                                | GET, POST, PUT, PATCH, DELETE or HEAD. The default is GET.                                                                      |
| `headers` | `Record<string, string>`                | Request headers. Put a placeholder where the key belongs and it is filled in on the server.                              |
| `body`    | `string \| ArrayBuffer \| ArrayBufferView` | Text or binary. Not allowed with GET or HEAD. The whole request must fit in 300 KB once encoded.                                |
| `cache`   | `number`                                | Keep the response for this many seconds, from 0 to 3600. GET only, and only a 200 answer is kept.                               |

The URL must start with `https://`, use the default port and name a host, not an IP address.

## The response

| Member               | What it holds                                                          |
| -------------------- | ---------------------------------------------------------------------- |
| `ok`                 | True when the status is 200 to 299.                                    |
| `status, statusText` | The status the API answered with.                                      |
| `headers`            | The response headers, with lower-case names.                           |
| `fromCache`          | True when the answer came from the cache.                              |
| `text()`             | The body as a string.                                                  |
| `json()`             | The body parsed as JSON. Rejects with a SyntaxError if it is not JSON. |
| `arrayBuffer()`      | The body as bytes.                                                     |

Redirects are not followed: a 3xx answer comes back as it is. Only these response headers are passed to the pane: `content-type`, `content-language`, `cache-control`, `etag`, `last-modified`, `expires`, `link`, `location`, `retry-after`, `x-ratelimit-*`, `ratelimit-*` and `x-total-count`. If the answer repeats the value of a key you sent, that value is replaced with `[redacted]`.

## Errors

An answer from the API with a 4xx or 5xx status is not an error: the promise resolves with `ok: false`. The promise rejects with a DashError only when Dotpane itself stops the call. Read its `code`.

| Code                         | Why                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| <code class="code-name">PROXY_<wbr>URL_<wbr>INVALID</code> | The URL is not `https`, uses another port, names an IP address, is longer than 2,048 characters, or has a placeholder in its host. |
| <code class="code-name">PROXY_<wbr>HOST_<wbr>NOT_<wbr>ALLOWED</code> | The host is not listed under network in the pane’s manifest.                                     |
| <code class="code-name">PROXY_<wbr>SECRET_<wbr>UNKNOWN_<wbr>SLOT</code> | The placeholder names a key slot that the pane’s manifest does not declare.                   |
| <code class="code-name">PROXY_<wbr>SECRET_<wbr>NOT_<wbr>BOUND</code> | The placeholder names a key slot that has no key chosen for it on this pane.                 |
| <code class="code-name">PROXY_<wbr>SECRET_<wbr>HOST_<wbr>MISMATCH</code> | The key is not allowed to go to this host.                                                    |
| <code class="code-name">PROXY_<wbr>BLOCKED_<wbr>ADDRESS</code> | The host resolves to a private or internal address.                                              |
| <code class="code-name">PROXY_<wbr>DNS_<wbr>FAILED</code> | The host could not be resolved.                                                                  |
| <code class="code-name">PROXY_<wbr>TIMEOUT</code> | The API did not answer within 10 seconds.                                                        |
| <code class="code-name">PROXY_<wbr>RESPONSE_<wbr>TOO_<wbr>LARGE</code> | The response is larger than 2 MB.                                                                |
| <code class="code-name">PROXY_<wbr>REQUEST_<wbr>TOO_<wbr>LARGE</code> | The body is larger than 256 KB, or the whole request is larger than 300 KB once encoded.         |
| <code class="code-name">PROXY_<wbr>UPSTREAM_<wbr>ERROR</code> | The connection to the API failed, for example a TLS error or a reset connection.                 |
| <code class="code-name">RATE_<wbr>LIMITED</code> | More than your plan's calls a minute or calls at once (60 and 10 on Pro, every plan's in [Limits](/docs/limits)), or 60 a minute or 10 at once from one pane. |
| <code class="code-name">QUOTA_<wbr>EXCEEDED</code> | The account has used its API calls for the month.                                                |
| <code class="code-name">VALIDATION_<wbr>FAILED</code> | The options are not valid, for example a body on a GET or a `cache` outside 0 to 3600.           |
| <code class="code-name">UNAUTHENTICATED</code> | You are no longer signed in.                                                                     |
| <code class="code-name">EGRESS_<wbr>UNAVAILABLE</code> | Dotpane could not reach the service that sends the request. Try again shortly.                   |
| <code class="code-name">KMS_<wbr>UNAVAILABLE</code> | Dotpane could not decrypt the key just now. Try again shortly.                                |
| <code class="code-name">INTERNAL</code> | Something went wrong inside Dotpane.                                                             |

## Limits

- A call times out after 10 seconds.
- A response can be up to 2 MB, measured after it is decompressed.
- A body can be up to 256 KB, and the whole request up to 300 KB once encoded, so binary bodies fit up to about 220 KB. Each `{{secrets.NAME}}` in a text body counts as 8 KB toward that limit, whatever the key's length, so whether a request fits never depends on your key.
- A request can have up to 30 headers, 8 KB in total.
- An account can make its plan’s calls a minute and month (60 a minute and 10 in flight on Pro; see [limits](/docs/limits)).
- Calls through Dotpane to one API host, without a key, share a budget across every user of 600 a minute. Past it you get the last good answer or `RATE_LIMITED`.
