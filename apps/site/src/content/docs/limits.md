---
title: 'Limits: requests, panes, storage and events — Dotpane Docs'
description: 'Every limit Dotpane applies: API calls a minute and a month, timeouts and sizes, code, storage, events, refresh, alerts, sharing and account limits.'
date: 2026-11-11
updated: 2026-11-27
heading: Limits
group: Reference
order: 2
related:
  - /docs/dash-fetch
  - /docs/error-codes
  - /pricing
---

These are the limits the platform applies to every account, where each one is checked, and the error you get when you reach it. Some depend on your plan: those rows give Free, Pro, Max and Ultra in that order. What each plan includes is on the [pricing page](/pricing).

“In the browser” means the app checks it before anything is sent. “On the server” means Dotpane’s servers check it, whatever the browser does. Some limits are checked in both places.

## Requests

These apply to `dash.fetch`.

| Limit                 | Value                                                     | Checked                     | When you reach it |
| --------------------- | --------------------------------------------------------- | --------------------------- | ----------------- |
| Calls a minute        | 10, 60, 120 or 240 per account, over any 60 seconds. Each pane also stops at 60. | On the server and in the browser | `RATE_LIMITED` |
| Calls at once         | 3, 10, 20 or 40 per account. Each pane also stops at 10.  | On the server and in the browser | `RATE_LIMITED` |
| Calls a month         | 100,000, 300,000 or 600,000 per account, per calendar month in UTC. On Free: 10,000 calls with a key, counted once and never started again, and 3,000 a month for calls without a key that go through Dotpane. | On the server | `QUOTA_EXCEEDED`  |
| Time for one call     | 10 seconds, including reading the response.               | On the server               | `PROXY_TIMEOUT`   |
| Response size         | 2 MB, measured after it is decompressed.                  | On the server               | `PROXY_RESPONSE_TOO_LARGE` |
| Request body          | 256 KB.                                                   | On the server               | `PROXY_REQUEST_TOO_LARGE` |
| Whole request         | 300 KB once encoded, so a binary body fits up to about 220 KB. | In the browser         | `PROXY_REQUEST_TOO_LARGE` |
| URL                   | 2,048 characters.                                         | On the server               | `PROXY_URL_INVALID` |
| Headers               | 30 headers, 8 KB in total as written, 64 KB once keys are filled in. | On the server | `VALIDATION_FAILED` |
| `cache`               | 0 to 3,600 seconds, GET only.                              | In the browser and on the server | `VALIDATION_FAILED` |

A call counts towards the minute and the calls at once as soon as it passes Dotpane’s checks, and towards the month when it goes out to the API, even if the API then fails or times out. An answer served from the cache counts towards the minute but never towards the month. A call refused before that point, for example for a host that is not in the manifest, does not count. The Usage page shows how many calls you have made this month and how many requests the cache answered.

## Panes

| Limit                        | Value                                                        | Checked        | When you reach it  |
| ---------------------------- | ------------------------------------------------------------ | -------------- | ------------------ |
| Panes per account            | 6, 100, 300 or 600. Panes you write and panes from the Gallery and the Marketplace all count. | On the server  | `LIMIT_REACHED`    |
| Panes on one canvas          | 6, 40, 40 or 40.                                             | On the server  | `LIMIT_REACHED`    |
| Code                         | 256 KB for `index.html`, `style.css` and `component.js` together, in UTF-8 bytes. | On the server, when the draft or a version is saved | `VALIDATION_FAILED` |
| Saved versions               | The newest 50 of each pane are kept, and any version a canvas is pinned to. At most 60 saved an hour per account. | On the server, when a version is saved | Older versions are removed; past 60 an hour, `RATE_LIMITED` |
| Manifest                     | 16 KB, in UTF-8 bytes.                                       | On the server, when the draft or a version is saved | `VALIDATION_FAILED` |
| Pane name                    | 80 characters.                                               | On the server  | `VALIDATION_FAILED` |
| Pane size                    | 24 × 40 cells at most, and no wider than the canvas.         | On the server  | `VALIDATION_FAILED` or `LAYOUT_INVALID` |
| A placed pane's settings     | 1,000 characters for a text value, 50 items in a list, and 32 KB for all its settings together, as JSON. | On the server, when they are saved | `VALIDATION_FAILED` |
| Manifest contents            | 30 props, 10 key slots with 10 hosts each, 20 `network` hosts. All rules are in the [manifest reference](/docs/manifest). | On the server, when a version is saved | `VALIDATION_FAILED` |
| Messages from a pane         | 200 a second. Each call to `dash.fetch`, `dash.storage`, `dash.emit` or `dash.log` is one, and so is starting or stopping to listen to an event name. | In the browser | The first message over the limit is refused with `RATE_LIMITED`; the rest of that second are dropped. |
| `dash.log`                   | 16 KB per call, 50 calls a second.                           | In the browser | Longer output is cut short; calls over the rate are dropped. |

## Storage

`dash.storage` belongs to one pane on one canvas. The same pane placed twice has two separate stores.

| Limit                  | Value                                         | Checked        | When you reach it |
| ---------------------- | --------------------------------------------- | -------------- | ----------------- |
| Keys                   | 100 per pane.                                 | On the server  | `LIMIT_REACHED`   |
| One value              | 64 KB, measured as JSON.                      | On the server  | `VALIDATION_FAILED` |
| All values             | 256 KB per pane, measured as JSON.            | On the server  | `LIMIT_REACHED`   |
| Writes                 | 60 a minute per pane, counting `set` and `remove`. | On the server | `RATE_LIMITED` |
| Key length             | 1 to 128 characters.                          | In the browser and on the server | `VALIDATION_FAILED` |
| Storage calls at once  | 10 per pane; up to 200 more wait their turn.  | In the browser | Past 210, `RATE_LIMITED` |

In the editor’s preview, storage lives in memory and is thrown away when the preview reloads. The same key and size limits apply there, but not the write rate.

## Events

These apply to `dash.on` and `dash.emit`. Events stay on one canvas and are not delivered back to the pane that sent them.

| Limit                   | Value                                     | Checked        | When you reach it |
| ----------------------- | ----------------------------------------- | -------------- | ----------------- |
| Event name              | 1 to 64 characters.                       | In the browser | `dash.on` and `dash.emit` throw `VALIDATION_FAILED`. |
| Payload                 | 16 KB, measured as JSON.                  | In the browser | `dash.emit` throws `VALIDATION_FAILED`. |
| Events listened to      | 100 different names per pane.             | In the browser | Further names are refused with `LIMIT_REACHED`. `dash.on` does not throw; the refusal is written to the browser’s console. |

## Refresh

These apply to `dash.refresh`.

| Limit              | Value                                                                 |
| ------------------ | --------------------------------------------------------------------- |
| Shortest interval  | 5 minutes on Free, 15 seconds on Pro and Max, 5 seconds on Ultra. A smaller number is raised to it, without an error. |
| While hidden       | Runs pause while the pane is off screen or the browser tab is hidden, and one run catches up when it is shown again. |
| Overlap            | A run never starts while the previous one is still going; that tick is skipped. |

Each run’s calls count towards the request limits above. On Pro, a pane that makes one call every 15 seconds uses 4 of the account’s 60 calls a minute.

The shortest interval paces `dash.refresh` inside the pane. It is not a limit on calls: a pane can still call `dash.fetch` when it likes, and what Dotpane’s servers hold every account to are the calls a minute and a month above.

## Alerts

These apply to `dash.alert`. How it works is in the [dash.alert reference](/docs/dash-alert).

| Limit                       | Value                                                  | Checked        | When you reach it |
| --------------------------- | ------------------------------------------------------ | -------------- | ----------------- |
| Title                       | 1 to 80 characters, on one line.                       | In the browser and on the server | `VALIDATION_FAILED` |
| Body                        | 300 characters.                                        | In the browser and on the server | `VALIDATION_FAILED` |
| Key                         | 64 characters.                                         | In the browser and on the server | `VALIDATION_FAILED` |
| Alerts from one placed pane | 10 an hour, and 5 a minute.                            | On the server and in the browser | `RATE_LIMITED` |
| Alerts from one account     | 100 an hour, all placed panes together.                | On the server  | `RATE_LIMITED` |
| Repeats                     | An alert with the same key, from the same placed pane, is sent once in any 30 minutes. | On the server | No error: the call resolves with `sent` set to `false`. |
| Kept in Settings            | The latest 50 alerts, for 90 days.                     | On the server  | Older alerts are deleted. |

## Account

| Limit                       | Value                                                  | Checked        | When you reach it |
| --------------------------- | ------------------------------------------------------ | -------------- | ----------------- |
| Canvases                    | 1, 20, 50 or 100.                                      | On the server  | `LIMIT_REACHED`   |
| Canvas name                 | 60 characters.                                         | On the server  | `VALIDATION_FAILED` |
| Canvas columns              | 6 to 24. A new canvas has 12.                          | On the server  | `VALIDATION_FAILED` |
| Cell height                 | 40 to 120 pixels. A new canvas has 64.                 | On the server  | `VALIDATION_FAILED` |
| Sections on a board         | 50, each with a name of up to 40 characters.           | On the server  | `VALIDATION_FAILED` |
| Position on a board         | Whole cells, up to 10,000 in each direction.           | On the server  | `VALIDATION_FAILED` |
| Zoom on a board             | 10% to 200%. Below 45% panes rest: they show as cards and make no calls. | In the browser | The zoom stops there. |
| Keys                     | 2, 50, 100 or 200.                                     | On the server  | `LIMIT_REACHED`   |
| Changes to keys          | 120 an hour: adding one or changing its value or hosts. | On the server  | `RATE_LIMITED`    |
| Key value                | 8 KB.                                                  | On the server  | `VALIDATION_FAILED` |
| Allowed hosts per key    | 1 to 10.                                               | On the server  | `VALIDATION_FAILED` |
| Sign-in links               | 5 an hour for each email address, and 5 an hour for each IP address. | On the server | `RATE_LIMITED`. The sign-in page asks you to wait a few minutes. |
| Sign-in link lifetime       | 15 minutes, and it works once.                         | On the server  | The sign-in page asks you to request a new link. |

## Sharing a canvas

These apply to [read-only links](/docs/read-only-links), on Pro and up, and to [sharing with people](/docs/sharing-with-people), on Max and Ultra. Where a row has two values, they are Max’s and Ultra’s.

| Limit                       | Value                                                  | Checked        | When you reach it |
| --------------------------- | ------------------------------------------------------ | -------------- | ----------------- |
| Links for one canvas        | 1. Making a new link stops the old one.                | On the server  | No error. |
| Saved groups                | 5 or 20.                                               | On the server  | `LIMIT_REACHED`   |
| People in one group         | 25 or 100.                                             | On the server  | `LIMIT_REACHED`   |
| Single addresses on one canvas | 25 or 100, besides its groups.                      | On the server  | `LIMIT_REACHED`   |
| Group name                  | 60 characters.                                         | On the server  | `VALIDATION_FAILED` |
| Invitation emails           | 200 a day for each owner.                              | On the server  | No error: later emails that day are not sent, and people find the canvas under Shared with you. |

What viewers’ panes may call depends on whose keys the owner chose.

| Limit                       | On the owner’s keys                                    | On each viewer’s own keys |
| --------------------------- | ------------------------------------------------------ | ------------------------- |
| What a pane may call        | Only a GET the owner’s own pane made in the last 7 days, with the same URL and headers. Anything else is refused with `FORBIDDEN`. | GET and HEAD, once the viewer has approved every host the panes can reach. Anything else is refused with `FORBIDDEN`. |
| Calls a minute              | 240 for each link or shared canvas, for all its viewers together. Past it: `RATE_LIMITED`. | The viewer’s plan’s. |
| Calls a month               | They count as the owner’s. When the owner’s month is used up, viewers’ panes get `QUOTA_EXCEEDED`. | The viewer’s plan’s. |
| Answers                     | Kept for at least 60 seconds and shared by everyone viewing. | As the viewer’s own panes: the `cache` each call asks for. |
| Fastest refresh             | Every 60 seconds. A pane that asks for less is slowed to it. | The viewer’s plan’s. |
| Keys                     | The owner’s. They never reach a viewer’s browser.      | The viewer’s. A new one counts toward their plan. |
| Pictures                    | As on the owner’s canvas.                              | Only from the hosts the panes list. |

A shared canvas does not count toward a viewer’s canvases. For every viewer a pane’s storage starts empty and is not kept, and `dash.alert` is refused with `FORBIDDEN`.

## Invites

These apply to [inviting friends](/docs/invite-friends), on every plan.

| Limit                       | Value                                                  |
| --------------------------- | ------------------------------------------------------ |
| People for one free month   | 3, each on a paid plan for 30 days in a row. A break in their subscription starts their 30 days again. |
| Free months                 | 12 in any 365 days. Months past that wait.             |
| How long an invite link is remembered | 30 days after someone opens it, on that browser. |
| People listed on the Invite page | The latest 50.                                    |

## Export files

These apply to exporting and importing panes, on Max and Ultra. How it works is in [Export and import panes](/docs/import-export).

| Limit                       | Value                                                  | Checked        | When you reach it |
| --------------------------- | ------------------------------------------------------ | -------------- | ----------------- |
| Panes in one file           | 100.                                                   | On the server and in the browser | The file is refused. |
| Size of one file            | 2 MB.                                                  | On the server and in the browser | Export: `VALIDATION_FAILED`, “Export fewer panes at once”. Import: the file is refused. |
| Panes per account           | Your plan’s, imported panes included. An import adds every pane in the file or none. | On the server | `LIMIT_REACHED` |

## AI agents (MCP)

These apply to agents connected through Dotpane’s MCP server, on Max and Ultra. How it works is in [AI agents (MCP)](/docs/mcp).

| Limit                       | Value                                                  | Checked        | When you reach it |
| --------------------------- | ------------------------------------------------------ | -------------- | ----------------- |
| Access tokens               | 10 per account, not counting expired ones.             | On the server  | `LIMIT_REACHED`   |
| Token lifetime              | 30 or 90 days, chosen when the token is made.          | On the server  | HTTP 401. Make a new token. |
| Calls a minute              | 60 per token.                                          | On the server  | HTTP 429, `RATE_LIMITED`, with `Retry-After` |
| Calls a day                 | 2,000 per account, across all its tokens.              | On the server  | HTTP 429, `RATE_LIMITED`, with `Retry-After` |
| Failed token checks         | 30 a minute from one IP address.                       | On the server  | HTTP 429, `RATE_LIMITED`, instead of 401 |

Panes and canvases an agent makes count towards the same account limits as yours: on Max, 50 canvases, 300 panes and 40 panes on one canvas.

## The Marketplace

These apply to selling and buying panes. How it works is in [Selling on the Marketplace](/docs/selling-on-the-marketplace) and [Buying from the Marketplace](/docs/buying-from-the-marketplace).

| Limit                       | Value                                                  | Checked        | When you reach it |
| --------------------------- | ------------------------------------------------------ | -------------- | ----------------- |
| Listings                    | 25 per seller, published or draft, on Ultra.           | On the server  | `LIMIT_REACHED`   |
| Keys made at once           | 1 to 500.                                              | On the server  | `VALIDATION_FAILED` |
| Keys per seller             | 10,000 in all, revoked ones included.                  | On the server  | `LIMIT_REACHED`   |
| Publishing                  | Only a version whose code differs from the one already published. | On the server | `VALIDATION_FAILED` |
| Accounts per key            | 1 to 100, chosen when the keys are made.               | On the server  | The key is refused for the next account. |
| Panes per key               | 1 to 10. A key for several panes is a bundle.          | On the server  | `VALIDATION_FAILED` |
| Key checks                  | 20 an hour per account and 60 an hour per IP address, counting every key you enter. | On the server | `RATE_LIMITED` |
| Seller handle               | 3 to 30 lowercase letters, digits and dashes.          | On the server  | `VALIDATION_FAILED` |
