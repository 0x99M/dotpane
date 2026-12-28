---
title: 'Quickstart: a pane on a canvas in five steps — Dotpane Docs'
description: 'The shortest path from a signed-in account to a pane on a canvas that calls an API: sign in, make a pane from a template, save it and place it.'
date: 2026-11-11
updated: 2026-11-27
heading: Quickstart
group: Start
order: 1
related:
  - /docs/first-pane
  - /docs/keys
  - /docs/dash-fetch
---

This page takes you from a new account to a pane on a canvas that calls a real API. It takes a few minutes and needs no API key.

Every plan can make panes, Free included (up to six). You can also add a ready-made pane from [the Gallery](/docs/gallery) in step 5.

## 1. Sign in

Sign in with a link sent to your email: enter your address and choose “Email me a link”. The email also has a 6-digit code: if it is open on another device, type the code on the sign-in page instead. The link and the code work once and expire after 15 minutes. There is no password.

## 2. Make a pane from a template

A pane is a small component: an HTML file, a CSS file, a JavaScript file and a manifest.

1. In the sidebar, open **My panes** and choose **New pane**.
2. Give it a name, pick **Live data** and choose **Create and open**.

The editor opens. On the left are four tabs, `index.html`, `style.css`, `component.js` and `manifest.json`. On the right is a live preview. The template already calls an API:

```js
// dash.fetch reaches only the hosts in manifest.json "network": through the Dotpane proxy, or
// straight from the browser for a call without a key when the API allows it.
const out = document.getElementById('zen');

dash.refresh(60, async () => {
  const res = await dash.fetch('https://api.github.com/zen');
  out.textContent = res.ok ? await res.text() : `Request failed: ${res.status}`;
});
```

`dash.fetch` sends the request through Dotpane’s servers, and `dash.refresh` runs the function now and then once a minute. The manifest lists `api.github.com` under `network`, which is what allows the call. The preview shows a short line of text from GitHub.

## 3. Save a version

Your edits are saved as a draft as you type. A canvas only runs saved versions, so choose **Save version** at the top of the editor. If something in the files is not valid, the problems are listed, and choosing one opens the file at the right place.

## 4. Make a canvas

In the sidebar, choose **New canvas** and give the canvas a name. Under **Kind**, keep **Dashboard**: a grid of 12 columns that fits your screen. The other kind, a [Board](/docs/boards), is an endless canvas.

## 5. Place the pane

On the canvas, choose **Add pane** and pick your pane. It lands in the first free spot, at the size its manifest asks for. It shows a line from GitHub, as the preview did, and fetches a new one every minute.

To move or resize it, switch the canvas to **Edit**. Dragging and resizing are covered in [Your first pane](/docs/first-pane#place-it-on-a-canvas).

## Next

- [Your first pane](/docs/first-pane) builds a pane from scratch: its files, its manifest, refreshing, and placing it on the grid.
- [Keys](/docs/keys) shows how to call an API that needs a key, without the key reaching the browser.
- [dash.fetch](/docs/dash-fetch) lists every option, the response object and the errors.
- [The Gallery](/docs/gallery) has more than 400 ready-made panes, if you would rather start from one than write your own.
