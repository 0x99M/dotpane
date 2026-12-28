---
title: 'Your first pane: build, preview and place it — Dotpane Docs'
description: 'Build a small weather pane from scratch: its HTML, CSS, JavaScript and manifest, an API call with dash.fetch, refreshing, and placing it on the grid.'
date: 2026-11-11
updated: 2026-11-27
heading: Your first pane
group: Start
order: 2
related:
  - /docs/manifest
  - /docs/dash-fetch
  - /docs/dash-refresh
---

This page builds one small pane from scratch. It shows the current temperature and wind for a place, from Open-Meteo’s free forecast API, which needs no key. Along the way you write all four files of a pane, call the API with `dash.fetch`, refresh it with `dash.refresh`, and place it on a canvas.

Every plan can make panes, Free included (up to six panes, your own and those from [the Gallery](/docs/gallery) together).

## Create the pane

In the sidebar, open **My panes** and choose **New pane**. Call it “Weather now”, pick **Blank** and choose **Create and open**. The editor opens with four tabs: `index.html`, `style.css`, `component.js` and `manifest.json`. Replace the contents of each tab with the code below.

The editor saves a draft as you type, and the preview beside the code runs the latest saved draft. The **Console** bar under the code counts problems, errors, requests and logs; open it to read what the pane logs and every request it makes.

## index.html

The pane’s markup. It is not a full page: it is placed inside the pane’s frame, so leave out `<html>`, `<head>` and `<body>`. A `<script>` tag here does not run; code goes in `component.js`.

```html
<div class="pane">
  <p id="place" class="place"></p>
  <p id="temp" class="temp">–</p>
  <p id="wind" class="muted"></p>
  <p id="updated" class="muted"></p>
</div>
```

## style.css

The frame gives the pane the app’s colours and fonts as CSS variables: `--dash-bg`, `--dash-surface`, `--dash-text`, `--dash-muted`, `--dash-border`, `--dash-accent`, `--dash-radius` and `--dash-font`. Use them and the pane matches the canvas. The frame is as high as the pane, so `height: 100%` fills it.

```css
.pane {
  box-sizing: border-box;
  height: 100%;
  padding: 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  overflow: hidden;
  background: var(--dash-surface);
  color: var(--dash-text);
  font-family: var(--dash-font);
  border: 1px solid var(--dash-border);
  border-radius: var(--dash-radius);
}

p {
  margin: 0;
}

.place {
  font-weight: 600;
}

.temp {
  font-size: 32px;
  font-weight: 700;
  line-height: 1.1;
}

.muted {
  font-size: 13px;
  color: var(--dash-muted);
}
```

## manifest.json

The manifest says how big the pane is, which settings it has, and which hosts it may call.

```json
{
  "name": "Weather now",
  "description": "Current temperature and wind from Open-Meteo.",
  "size": { "default": [3, 3], "min": [2, 2], "max": [6, 4] },
  "props": {
    "place": { "type": "string", "label": "Place name", "default": "Lisbon" },
    "latitude": { "type": "number", "label": "Latitude", "default": 38.72, "min": -90, "max": 90 },
    "longitude": { "type": "number", "label": "Longitude", "default": -9.14, "min": -180, "max": 180 }
  },
  "network": ["api.open-meteo.com"]
}
```

- `size` is in grid cells, as `[width, height]`. The pane starts at 3 × 3 and can be resized from 2 × 2 up to 6 × 4.
- `props` are the pane’s settings. Each one becomes a field in the pane’s settings on the canvas, and the code reads the values from `dash.props`. Until you change a value, the pane gets the `default`.
- `network` lists the hosts `dash.fetch` may call. A call to any other host is refused with `PROXY_HOST_NOT_ALLOWED`.

Every field and rule is in the [manifest reference](/docs/manifest).

## component.js

The code runs as a JavaScript module once the HTML and CSS are in place, so the elements already exist and top-level `await` works.

```js
const el = (id) => document.getElementById(id);

async function load() {
  const { place, latitude, longitude } = dash.props;
  el('place').textContent = place;

  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${latitude}&longitude=${longitude}` +
    '&current=temperature_2m,wind_speed_10m';

  try {
    const res = await dash.fetch(url, { cache: 300 });
    if (!res.ok) {
      el('temp').textContent = `Error ${res.status}`;
      return;
    }
    const { current, current_units: units } = await res.json();
    el('temp').textContent = `${Math.round(current.temperature_2m)}${units.temperature_2m}`;
    el('wind').textContent = `Wind ${current.wind_speed_10m} ${units.wind_speed_10m}`;
    el('updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    // Dotpane stopped the call. err.code says why.
    el('temp').textContent = '–';
    dash.log('weather failed', err.code ?? String(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
```

What each part does:

- **`dash.fetch`** sends the request through Dotpane’s servers, so the browser’s CORS rules do not apply. `cache: 300` keeps a 200 answer for five minutes, so a reload within that time does not call the API again. The [dash.fetch reference](/docs/dash-fetch) has every option.
- **An error status is not an exception.** If the API answers 4xx or 5xx, the promise still resolves, with `res.ok` set to false. It rejects only when Dotpane itself stops the call, with a `DashError` whose `code` says why. The codes are listed in [Error codes](/docs/error-codes).
- **`dash.refresh(600, load)`** runs `load` now and then every 10 minutes. The shortest interval depends on your plan (15 seconds on Pro, every plan's in [Limits](/docs/limits)); a smaller number is raised to it. Runs never overlap. While the pane is off screen or the browser tab is hidden, runs pause, and the pane catches up with one run when it is shown again. More in [dash.refresh](/docs/dash-refresh).
- **`dash.onProps(load)`** runs `load` again when you change the pane’s settings on the canvas.

Catch the errors you expect. On a canvas, an error that nothing catches stops the pane and shows “This pane stopped” with the message, until you reload it.

If a pane makes its canvas too slow to use, open the canvas without its panes: add `?safe=1` to its address, or go to `app.dotpane.com/?safe=1` for the canvas you had open last. Each pane then waits for **Start**, and its **Options** can remove it from the canvas.

## Try it in the preview

The preview runs your draft in a real pane frame. The size menu above it has three sizes (3 × 4, 4 × 6, 6 × 8) and your own width and height, and the reload button beside it starts the pane again. **Test values**, under the preview, holds the pane’s settings and keys for the preview: try another place there before the pane is on a canvas.

If nothing shows, open the console: a refused call appears there with its code.

## Save a version

A canvas runs the pane’s latest saved version, not the draft, so choose **Save version** at the top of the editor. If a file has a problem, such as a manifest field that breaks a rule, the problems are listed and choosing one opens the file at that spot. The label beside the pane’s name changes to “Draft · last saved v1”.

## Place it on a canvas

1. Open a canvas, or make one with **New canvas** in the sidebar.
2. Choose **Add pane**, then **Weather now**. The pane lands in the first free spot at its default size, 3 × 3.
3. Choose **Edit**. The dots behind the grid get darker, and each pane shows an outline.
4. Drag the pane anywhere to move it. Drag its corner to resize it.

A canvas has 12 columns unless you change it in the canvas settings (6 to 24 columns, and a cell height of 40 to 120 pixels; 64 is the default). Resizing stays within the manifest’s `min` and `max`, here 2 × 2 to 6 × 4, and panes never overlap. Changes to the layout are saved as you make them.

In Edit mode, click the pane to open its options:

- **Settings** has a field for each prop. Change the place name and coordinates here, and `dash.onProps` reloads the weather.
- **Size and position** has Column, Row, Width and Height, for exact numbers.

Editing the layout needs a window at least 768 pixels wide. On a narrower screen the canvas shows its panes stacked.

## Next

- Add an API that needs a key: [Keys](/docs/keys).
- Keep data between runs with [dash.storage](/docs/dash-storage).
- React to the pane’s size with [dash.onResize](/docs/dash-on-resize).
