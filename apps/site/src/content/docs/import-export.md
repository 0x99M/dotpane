---
title: 'Export and import panes as a JSON file — Dotpane Docs'
description: 'Save one or many panes into one JSON file and bring them back into Dotpane: what the file holds, its format, what an import checks and its limits. On Max.'
date: 2026-11-16
updated: 2026-11-24
heading: Export and import panes
group: Start
order: 10
related:
  - /docs/manifest
  - /docs/gallery
  - /docs/limits
---

You can save your panes into one JSON file and bring them back into Dotpane later, into the same account or another. Use it to keep a copy of your work, to move panes between accounts, or to give a pane to someone.

Export and import are part of the Max and Ultra plans. Both are in the “more” menu at the top of **My panes**; on other plans that menu has one item, **Import and export**, marked Max.

## Export panes

1. Open **My panes** and choose **Export panes…** in the “more” menu at the top. (**Export** in a pane’s own menu opens the same dialog with that pane ticked.)
2. Tick the panes you want, or **All panes**.
3. Choose **Export**. The button says how many panes it will save.

Panes you added from the [Marketplace](/docs/buying-from-the-marketplace) aren’t in the list and can’t be exported: their seller’s license covers using them in your account. You can still open their code in the editor.

One file downloads. For one pane it is named after the pane, such as `my-weather.dotpane.json`. For several, it is named after the day, such as `dotpane-panes-2026-11-16.dotpane.json`.

## What the file holds

For each pane:

- its name;
- its four files, `index.html`, `style.css`, `component.js` and `manifest.json`, as the editor has them now. That is the current draft, which may be newer than the last saved version;
- for a copy of a [Gallery](/docs/gallery) pane, which Gallery pane it came from.

The file never holds:

- keys, their values, or which key a pane uses;
- the pane’s settings on a canvas;
- what the pane keeps in `dash.storage`;
- your canvases, or where a pane sits on one.

So a file is safe to keep or to give away as far as your keys go: there are none in it. After an import, you choose keys and settings again, as you would for a new pane.

## The file format

The file is plain JSON:

```json
{
  "format": "dotpane.panes",
  "version": 1,
  "exportedAt": "2026-11-16T09:00:00.000Z",
  "panes": [
    {
      "name": "My weather",
      "gallerySlug": null,
      "html": "<div class=\"pane\">…</div>",
      "css": ".pane { padding: 12px; }",
      "js": "dash.refresh(600, async () => { … });",
      "manifest": "{\n  \"name\": \"My weather\",\n  \"size\": { \"default\": [3, 3] },\n  \"network\": [\"api.open-meteo.com\"]\n}"
    }
  ]
}
```

| Field         | What it is                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------- |
| `format`      | Always `"dotpane.panes"`.                                                                      |
| `version`     | The version of this format. Always `1` for now.                                                |
| `exportedAt`  | When the file was made, as an ISO 8601 time.                                                   |
| `panes`       | 1 to 100 panes, in the order they will be added.                                               |
| `name`        | The pane’s name, up to 80 characters.                                                          |
| `gallerySlug` | For a Gallery copy, the Gallery pane it came from. Otherwise `null`.                           |
| `html`, `css`, `js` | The pane’s `index.html`, `style.css` and `component.js`, as text.                        |
| `manifest`    | The pane’s `manifest.json`, as text. It is kept exactly as written, even if it is not valid.   |

Unknown keys are refused, at the top and inside each pane. A file that is not in this shape, or was changed so that it no longer is, is refused as a whole.

## Import panes

1. Open **My panes** and choose **Import panes…** in the “more” menu at the top.
2. Choose the file.
3. Before anything is added, the dialog lists each pane in the file with the hosts it can reach, such as “Reaches api.open-meteo.com”. A pane that makes no calls says “Nothing outside Dotpane”. A Gallery copy is marked **Gallery**.
4. Choose **Import**. The button says how many panes it will add.

### What is checked

Each pane is checked as the editor checks a draft: its name, the size of its code and the size of its manifest. Together they must also fit in your account: every pane in the file counts towards your plan's panes ([Limits](/docs/limits)).

An import is all or nothing. If any pane fails a check, or the panes would take you over the limit, nothing is added and the dialog says why.

### Versions and drafts

- A pane whose manifest is valid is added as **version 1**, so you can place it on a canvas at once.
- A pane whose manifest is not valid is added as a **draft** only. If the manifest isn’t even valid JSON, the dialog says so before you import (“Its manifest needs fixing: it comes in as a draft”). After the import, a message says how many panes came in as drafts. Open each in the editor, fix the manifest and choose **Save version**. The rules are in the [manifest reference](/docs/manifest).

### Gallery copies

A Gallery copy keeps its link to the Gallery pane, if that pane is still in the Gallery. It then behaves like any Gallery copy: if you leave Max, it locks again. If the Gallery pane no longer exists, the pane comes in as an ordinary pane of your own.

## Limits

| Limit                | Value                  | When you reach it |
| -------------------- | ---------------------- | ----------------- |
| Panes in one file    | 100.                   | Export: choose at most 100 for one file, and the rest in another. Import: the file is refused. |
| Size of one file     | 2 MB.                  | Export: refused, with “Export fewer panes at once”. Import: the file is refused. |
| Panes per account    | 100, imported ones included. | Nothing is imported: `LIMIT_REACHED`. |

An export that would be bigger than 2 MB is refused rather than made, so every file Dotpane makes can be imported again.

## Sharing files and trust

You can give a file to another Max user, and they can import it. You pass the file on yourself. To offer panes to everyone, there is the [Marketplace](/docs/selling-on-the-marketplace), on Ultra.

Import only files from people you trust. An imported pane is code someone else wrote, and it runs like any pane:

- in the sandbox, with no access to your account, your other panes or the app;
- making API calls, and loading pictures, only from the hosts its manifest lists;
- running no inline scripts, no scripts from other sites and no WebRTC, so it can’t reach any other host. A pane that needs one of those stops with an error;
- with only the keys you choose for it, and each key only to the hosts you allowed for it.

Those rules still let a pane send on what it can see. Check the hosts the import dialog shows. Before you choose a key for it, read the code, and make sure the hosts the key may be sent to are the ones you expect. [Keys](/docs/keys) explains how hosts limit where a key can go.

## If you leave Max

Panes you imported are your own and stay as they are. Imported Gallery copies lock, like every Gallery copy. To export or import again, you need Max.
