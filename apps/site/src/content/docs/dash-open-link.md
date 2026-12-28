---
title: 'dash.openLink: open a link from a pane — Dotpane Docs'
description: 'Reference for dash.openLink: why a pane asks instead of opening a window, what the user sees, the rules a link must follow, and the errors.'
date: 2026-11-17
heading: dash.openLink
group: SDK
order: 9
code: true
related:
  - /docs/dash-fetch
  - /docs/error-codes
  - /security
---

Ask Dotpane to open a link in a new tab. Use it for links in your pane: a pull request, a news story, a dashboard elsewhere.

```ts
dash.openLink(url: string): Promise<boolean>
```

A pane runs in a sandboxed frame that can't open windows or leave the canvas, so a plain `<a href target="_blank">` inside a pane does nothing. `dash.openLink` asks Dotpane instead. Dotpane shows its own dialog, with your pane's name and the full link, and opens the link only if the user chooses **Open**.

## Example

```js
// Each story is a button; choosing it asks to open the story.
for (const story of stories) {
  const button = document.createElement('button');
  button.textContent = story.title;
  button.addEventListener('click', async () => {
    try {
      const opened = await dash.openLink(story.url);
      if (opened) button.classList.add('visited');
    } catch (err) {
      dash.log('could not open the link', err.code);
    }
  });
  list.append(button);
}
```

## What it resolves to

- `true` when the user chose **Open** and the link opened in a new tab.
- `false` when they chose **Cancel** or closed the dialog.

## The rules

| Rule | Why |
| --- | --- |
| Call it from a click or a key press in the pane | So a pane can't show dialogs on its own. A call made on load or from a timer is refused. |
| An absolute `https://` link with a host, at most 2,048 characters | `http:`, `javascript:`, `data:`, relative links and links with a user name or password are refused. |
| One request at a time | A second call while the dialog is open is refused. |
| At most 10 a minute | Per pane. |

The link opens with no connection back to Dotpane (`noopener`, `noreferrer`). Opening a link makes no API call, so it doesn't count against your API calls.

## Errors

The promise rejects with a `DashError`:

| `err.code` | When |
| --- | --- |
| `VALIDATION_FAILED` | The link isn't an `https://` link with a host, has a user name or password, or is too long. |
| `FORBIDDEN` | It wasn't called from a click or key press, or the page can't ask the user. |
| `RATE_LIMITED` | Another link is waiting for an answer, or the pane asked more than 10 times in a minute. |

See [Error codes](/docs/error-codes) for every code a pane can see.
