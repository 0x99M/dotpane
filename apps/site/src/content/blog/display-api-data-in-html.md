---
title: 'Display API data in HTML: a dashboard without a backend'
description: 'One HTML file that reads two APIs and shows the numbers as cards, run in Chromium and Firefox. Then what to do when the API needs a key or blocks CORS.'
date: 2026-12-28
summary: A dashboard in one HTML file that we ran, and what changes when the API needs a key or refuses browser calls.
tag: Guide
related:
  - /blog/hide-api-key-frontend-javascript
  - /blog/free-cors-proxy
  - /blog/poll-api-javascript
  - /docs/first-pane
---

You can show API data in HTML with one file and no server, as long as the API needs no key and allows calls from a browser. The page calls the API with `fetch`, reads the JSON and writes each number into the page. Open the file in a browser and it works.

Below is a dashboard of that kind that we ran, then the two things that stop it: an API that needs a key, and an API that blocks the browser. We make Dotpane, a hosted tool for this kind of page. Where it fits, and where it doesn't, is at the end.

## A dashboard in one HTML file

Three cards: the stars and open issues of the Node.js repository on GitHub, and the temperature in London from Open-Meteo. Neither API needs a key. Save it as `dashboard.html` and open it.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>My dashboard</title>
  <style>
    body { font: 16px system-ui, sans-serif; margin: 2rem; }
    .cards { display: flex; gap: 1rem; flex-wrap: wrap; }
    .card { border: 1px solid #ccc; border-radius: 8px; padding: 1rem; min-width: 12rem; }
    .value { font-size: 2rem; font-weight: 600; }
  </style>
</head>
<body>
  <h1>My dashboard</h1>
  <div class="cards">
    <div class="card">Node.js stars<div class="value" id="stars">…</div></div>
    <div class="card">Open issues and PRs<div class="value" id="issues">…</div></div>
    <div class="card">London now<div class="value" id="temp">…</div></div>
  </div>
  <p id="updated"></p>

  <script>
    async function getJson(url) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(url + ' answered ' + res.status);
      return res.json();
    }

    async function update() {
      try {
        const repo = await getJson('https://api.github.com/repos/nodejs/node');
        document.getElementById('stars').textContent = repo.stargazers_count.toLocaleString();
        document.getElementById('issues').textContent = repo.open_issues_count.toLocaleString();

        const weather = await getJson(
          'https://api.open-meteo.com/v1/forecast?latitude=51.51&longitude=-0.13&current=temperature_2m'
        );
        document.getElementById('temp').textContent = weather.current.temperature_2m + ' °C';

        document.getElementById('updated').textContent = 'Updated ' + new Date().toLocaleTimeString();
      } catch (err) {
        document.getElementById('updated').textContent = 'Could not update: ' + err.message;
      }
    }

    update();
    setInterval(update, 5 * 60 * 1000);
  </script>
</body>
</html>
```

We opened this file straight from the disk in Chromium and Firefox on 28 December 2026. Both filled all three cards and logged no errors. It works from the disk because both APIs answer with `Access-Control-Allow-Origin: *`, which lets any page read the answer, a page opened from a file included.

What each part does:

- **`getJson`** throws when the API answers with an error status. `fetch` itself only fails when no answer arrives, so without this check a 403 from GitHub would show up as a puzzling error about `undefined`.
- **The labels match the data.** GitHub counts pull requests as issues: its docs say the API “considers every pull request an issue” ([GitHub REST API: issues](https://docs.github.com/en/rest/issues/issues)). So the card says “Open issues and PRs”.
- **One update every five minutes.** Without a key, GitHub allows 60 requests an hour from each address ([GitHub rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)). This page makes 12. Open-Meteo’s free API is for non-commercial use, up to 10,000 calls a day ([Open-Meteo terms](https://open-meteo.com/en/terms)), and its data is under a CC BY 4.0 licence, which asks you to credit it ([Open-Meteo pricing](https://open-meteo.com/en/pricing)).
- **`setInterval` is fine here.** For a page that stays open all day, or an API with a strict limit, a loop that waits for each answer and pauses in hidden tabs wastes fewer calls. [Polling an API without wasting calls](/blog/poll-api-javascript) has one.

To share it, put the file on any static host. GitHub Pages, for one, “takes HTML, CSS, and JavaScript files straight from a repository” and publishes them ([GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)). Each visitor's browser then calls the APIs from their own address.

If what you need is a report you send each month, not a page that stays open, [a one-page client report from an API](/blog/one-page-report-from-api) reads the same kind of numbers and prints them to PDF.

## When the API needs a key

Don't put the key in the file. Anything the page sends, a visitor can read in the browser's network tab or in the page source, so a key in the page is a public key. The fix is a small server between the page and the API: the page calls your server, your server adds the key and calls the API. A serverless function is enough for a dashboard like this one.

[How to hide an API key in frontend JavaScript](/blog/hide-api-key-frontend-javascript) has that function in full, with what each option costs. Two points for a dashboard in particular:

- **Use a read-only key** with the smallest scope the API offers. The dashboard only reads.
- **Stop strangers from using your function.** Without a check, anyone who finds its address gets your key's limits for free.

## When the API blocks the browser (CORS)

Some APIs don't send `Access-Control-Allow-Origin` at all, often because they expect to be called from a server. For a plain GET the browser still sends the request, but it won't let your page read the answer, and `fetch` fails with a `TypeError`. [TypeError: Failed to fetch, what it means](/blog/failed-to-fetch-typeerror) helps you tell this apart from a network error.

You can't fix this from the page. `mode: 'no-cors'` doesn't help: the answer comes back opaque, and its “headers and body are not available to JavaScript” ([MDN: Request.mode](https://developer.mozilla.org/en-US/docs/Web/API/Request/mode)). What works is the same small server as for a key: it calls the API, and your page calls it. A public CORS proxy works too, for a test, but it sees every request and every answer. [Free CORS proxies compared](/blog/free-cors-proxy) lists what the public ones allow, and has a proxy of your own on a free plan.

So a key, a blocked API or both all lead to the same place: one small server you write, deploy and look after.

## Where Dotpane fits

Dotpane, which we make, runs dashboards like the one above without that server. Each card can be a pane: a small HTML, CSS and JavaScript component that you write or paste, or add ready-made from the [Gallery](/gallery). [Your first pane](/docs/first-pane) builds one with Open-Meteo, step by step.

A pane calls an API with `dash.fetch` instead of `fetch`. A call with no key goes straight from the browser when the API allows it, and through Dotpane's servers when it doesn't, with the same code ([dash.fetch](/docs/dash-fetch)). A call with a key always goes through Dotpane's servers, which add the key, so the page never sees it ([keys](/docs/keys)).

What it doesn't do:

- **It is hosted,** and it can't reach your private network. A pane calls only `https://` hosts on public addresses, listed in its manifest ([manifest](/docs/manifest)).
- **It needs code** for anything the Gallery doesn't have. The code is the same HTML, CSS and JavaScript as above, split into a pane's files.
- **The Free plan is small:** one canvas, six panes, a refresh every five minutes or slower, and 10,000 calls with a key, once ([limits](/docs/limits)).
- **It's a dashboard, not a website.** For a public page on your own domain, the single file above on a static host is the better fit.
