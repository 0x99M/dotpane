---
title: 'Private values in shared pictures — Dotpane Docs'
description: 'How to mark the parts of a pane that hold money, names or the user’s own items, so a shared picture of a canvas blurs them.'
date: 2026-11-18
updated: 2026-11-24
heading: Private values in shared pictures
group: SDK
order: 10
code: true
related:
  - /docs/dash-theme
  - /docs/gallery
  - /docs/share-a-picture
---

People can [share a picture](/docs/share-a-picture) of a canvas, or of one pane, from **Share** at the top of the canvas. Each pane draws its own picture inside its frame, and with **Blur private values** on (it is by default), anything your pane marks as private is hidden: its letters and digits are replaced and the result is blurred, so the picture shows how long a value is and nothing else.

Mark an element with the `data-dash-private` attribute. Everything inside it counts, text and form fields alike.

```html
<p class="total" data-dash-private>$48,210</p>
<ul id="customers" data-dash-private></ul>
```

From script:

```js
const amount = document.createElement('span');
amount.dataset.dashPrivate = '';
amount.textContent = formatMoney(charge.amount);
```

## What to mark

- Money: balances, revenue, invoices, spend.
- Business figures from the user's accounts: customers, orders, subscribers, traffic.
- People: names, email addresses, handles, phone numbers, addresses.
- The user's own items: task names, event titles, messages, ticket and document titles, notes.
- Identifiers: account and order numbers, card digits, IP addresses, internal host names.

Labels your pane writes itself ("Revenue", "Today"), units, statuses and public data (weather, public prices) don't need it. Gallery panes are already marked.

## What the picture shows

- Canvases and images your pane drew or loaded as data are in the picture. Pictures from other sites that the browser won't let the pane copy become grey boxes.
- What the user typed in a field shows, except passwords, which never do.
- A pane that can't draw itself in time shows as a card with its name.
- Nothing your pane doesn't mark is blurred. The user sees the picture before sharing it, and it stays on their device until they share it.
