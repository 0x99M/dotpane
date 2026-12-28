---
title: 'dash.refresh: run pane code on a timer — Dotpane Docs'
description: 'Reference for dash.refresh: run a function now and then on an interval, with no overlapping runs, a pause while the pane is hidden and a 15 second minimum.'
date: 2026-11-11
updated: 2026-11-22
heading: dash.refresh
group: SDK
order: 2
code: true
related:
  - /docs/dash-fetch
  - /docs/limits
---

Run a function now, then again every so many seconds. Runs pause while nobody can see the pane, so a pane that is off screen does not use up your API calls.

```ts
dash.refresh(seconds: number, fn: () => unknown): () => void
```

## Example

Show the latest Node.js release and check for a new one every five minutes. `api.github.com` must be listed under `network` in the pane’s manifest.

```js
const stop = dash.refresh(300, async () => {
  const res = await dash.fetch('https://api.github.com/repos/nodejs/node/releases/latest');
  if (!res.ok) return;
  const release = await res.json();
  document.querySelector('#version').textContent = release.tag_name;
});

document.querySelector('#pause').addEventListener('click', stop);
```

## Arguments

| Argument  | Type            | What it does                                                                                                                         |
| --------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `seconds` | `number`        | Time between runs. A value under 15 is raised to 15. A value that is not a finite number also means 15. Fractions above 15 are kept. |
| `fn`      | `() => unknown` | The function to run. It can be async.                                                                                                |

`dash.refresh` returns a `stop()` function. Calling it cancels every later run. A run that has already started is not interrupted.

## Behaviour

- `fn` runs straight away, then every `seconds`.
- Runs never overlap. If an async `fn` has not finished when the next run is due, that run is skipped, not queued.
- A pane is hidden when it is scrolled out of view or its browser tab is in the background. Runs that fall due while it is hidden are skipped. When the pane is shown again, `fn` runs once straight away if a run was missed, and the interval starts again from that moment.
- If the pane is hidden when it starts, the first run waits until it is shown.
- You can call `dash.refresh` more than once. Each call has its own timer.
- If `fn` throws or its promise rejects, the error is reported like any uncaught error. In the editor it appears in the console. On a canvas the pane shows “This pane stopped” with a Reload button. Catch the errors you expect, such as a failed `dash.fetch`, inside `fn`.

## Errors

`dash.refresh` does not return a promise, so it cannot reject. It throws a DashError straight away in one case:

| Code                                                  | Why                     |
| ----------------------------------------------------- | ----------------------- |
| <code class="code-name">VALIDATION_<wbr>FAILED</code> | `fn` is not a function. |

The calls you make inside `fn` have their own errors. For `dash.fetch`, see [its error codes](/docs/dash-fetch#errors).

## Limits

- The shortest interval depends on your plan: 15 seconds on Pro and Max, every plan's in [Limits](/docs/limits).
- Every `dash.fetch` inside `fn` counts towards your plan's calls a minute and calls at once (60 and 10 on Pro), and answers served from the cache count too. On Pro, twenty panes that each fetch every 15 seconds make 80 calls a minute, which is over the limit, so give each pane the longest interval it can live with.
