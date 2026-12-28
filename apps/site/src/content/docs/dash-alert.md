---
title: 'dash.alert: alert the user from a pane — Dotpane Docs'
description: 'Reference for dash.alert: tell the user when a value crosses a limit, see it in Settings and as a notification, and send it to your ntfy, Slack or Discord.'
date: 2026-11-19
updated: 2026-11-24
heading: dash.alert
group: SDK
order: 11
code: true
related:
  - /docs/tv-mode
  - /docs/keys
  - /docs/dash-storage
---

`dash.alert` tells the pane's owner that something needs their attention: a value crossed a limit, a build failed, a queue is backing up. Dotpane keeps the alert under **Alerts** in Settings, marks the ones you haven’t seen, and shows a browser notification if the user allowed them. Dotpane doesn't email or message anyone: to reach a phone or a team, the pane posts to the user's own channel, [below](#send-it-to-your-own-channel).

```js
dash.refresh(300, async () => {
  const res = await dash.fetch('https://api.example.com/stock?sku=blue-mug', { cache: 60 });
  const { left } = await res.json();
  document.getElementById('left').textContent = String(left);
  if (left < 5)
    await dash.alert({
      title: 'Blue mug is running out',
      body: `${left} left in stock.`,
      key: 'blue-mug-low',
    });
});
```

## The alert

| Field   | Rule                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------ |
| `title` | Required. One line, 1–80 characters.                                                                   |
| `body`  | Optional. Up to 300 characters; line breaks are fine.                                                   |
| `key`   | Optional. Up to 64 characters. Alerts with the same key from the same pane are sent at most once every 30 minutes. |

All of it is plain text: HTML shows as written, and links aren't made clickable.

`dash.alert` resolves with `{ sent }`, which is `false` for a repeat of a key within 30 minutes.

## Send it to your own channel

A pane can post to any service the user has a key for, with `dash.fetch` and one of their [keys](/docs/keys): Dotpane puts the key in on its servers, so the pane can’t read it. It costs Dotpane nothing but the call, which counts toward the user's calls for the month. Some that work well:

| Channel | The key | Where it goes |
| ------- | ---------- | ------------- |
| [ntfy](https://ntfy.sh) (push to a phone, free) | the topic name | the path: `https://ntfy.sh/{{secrets.NTFY_TOPIC}}` |
| Slack | a bot token (`xoxb-…`) with `chat:write` | a header: `Bearer {{secrets.SLACK_TOKEN}}` to `slack.com/api/chat.postMessage` |
| Discord | a bot token | a header: `Bot {{secrets.DISCORD_TOKEN}}` to `discord.com/api/v10/channels/<id>/messages` |
| Your own email provider | its API key | a header, as its docs say |

```js
// manifest.json: "secrets": { "NTFY_TOPIC": { "label": "ntfy topic", "hosts": ["ntfy.sh"], "required": true } },
//                "network": ["ntfy.sh"]
await dash.fetch('https://ntfy.sh/{{secrets.NTFY_TOPIC}}', {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: 'Blue mug is running out: 3 left.',
});
```

Send once per change, not on every refresh: keep what you last sent with [dash.storage](/docs/dash-storage). Incoming-webhook addresses (Slack's or Discord's `…/services/…` URLs) don't fit a placeholder, because a key in a URL path is encoded whole, slashes included; use a bot token as above. AI agents can start from the `notify` template, which does all of this for ntfy, Slack and Discord.

## Limits

- At most 10 alerts an hour from one placed pane, and 5 a minute from one frame. Past them it rejects with `RATE_LIMITED`.
- Settings keeps the latest 50 for 90 days.

Use a `key` and alert on a change, not on every refresh.

## When alerts are sent

A pane runs in a browser, so it can alert only while its canvas is open somewhere: a tab, a second monitor, or a screen in [TV mode](/docs/tv-mode). Nothing checks your values while every canvas is closed.

- **The editor's preview** doesn't send alerts. The call resolves with `{ sent: false }` and the console shows what would have been sent.
- **A read-only link** doesn't send them: `dash.alert` rejects with `FORBIDDEN`.
- **A pane from the Marketplace** can't send them: its code was written by its seller. It rejects with `FORBIDDEN`.
