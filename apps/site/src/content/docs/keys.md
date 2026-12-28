---
title: 'Keys: keep API keys out of the browser — Dotpane Docs'
description: 'Store an API key once, choose where it may be sent, choose it for a pane and use it with a placeholder. How values are redacted, replaced, deleted and stored.'
date: 2026-11-11
updated: 2026-11-28
heading: Keys
group: Start
order: 3
related:
  - /docs/dash-fetch
  - /docs/manifest
  - /security
---

A key is a value you store in Dotpane once: an API key, a token, or anything else a service gives you to prove who you are. (Pane code and the API call it a secret, which is why the placeholder says `secrets`.) A pane can’t read it from Dotpane. The pane puts a placeholder where the value belongs, and Dotpane’s servers fill it in for that one call, only for the hosts you allowed. The value is never sent to your browser.

What a key can do at those hosts, a pane can do with it: a pane that may write to a service can misuse the key there. So by default a key goes in one request header only, and a pane someone else wrote only reads; see [Where a key may go](#where-a-key-may-go). Add keys only to panes from people you trust.

## How the pieces fit

Three things have to line up before a call can carry a key:

1. **The key**, on the Keys page, with the list of hosts it may be sent to.
2. **A key slot** in the pane’s manifest. The slot has a name, such as `GITHUB_TOKEN`, and the hosts it is for.
3. **Your choice** of which of your keys fills the slot. You choose it for each pane you place on a canvas, and separately for the editor’s preview.

The pane’s code then uses the slot’s name in a placeholder:

```js
const res = await dash.fetch('https://api.github.com/user', {
  headers: { authorization: 'Bearer {{secrets.GITHUB_TOKEN}}' },
});
```

The placeholder names the slot, not the key. A slot called `GITHUB_TOKEN` can be filled by a key with any name, so the same pane can use a different key on each canvas.

## Add a key

Open **Keys** in the sidebar and choose **Add a key**. It takes two steps:

1. **Which service.** Pick one of the services the Gallery's panes use (search finds the rest), or **Something else** for any other API.
2. **Paste the key.** For a service Dotpane knows, the key's name, where it may be sent and that it goes in a header only are already filled in, and **Change these** opens them. For **Something else** you fill them in:

| Field         | Rule                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Name          | Capital letters, digits and `_`, starting with a letter, up to 64 characters. For example `GITHUB_TOKEN`. Unique in your account. |
| The key       | Up to 8 KB.                                                                                                                |
| Where it may be sent | 1 to 10 exact hostnames, such as `api.github.com`. No wildcards, ports or paths.                                    |
| It may also go in the address or the body | Off by default. Switch it on for an API that takes its key in the URL or the body. |

Once saved, the value is never shown again, by any page or API. Each key is a card: its name and a hint, whether it is in use, where it may be sent, the panes that use it with their canvases, and when a call last used it. The hint is the first four and last four characters for a value of 16 characters or more, and `••••` for anything shorter. How many keys an account can hold depends on its plan: see [Limits](/docs/limits).

## Declare a slot in the manifest

A pane asks for a key with a slot under `secrets` in its `manifest.json`:

```json
{
  "name": "My GitHub",
  "size": { "default": [4, 4] },
  "secrets": {
    "GITHUB_TOKEN": { "label": "GitHub token", "hosts": ["api.github.com"], "required": true }
  },
  "network": ["api.github.com"]
}
```

- The slot name follows the same rule as a key name.
- `label` describes the slot where you choose a key for it.
- `hosts` lists where this slot may be sent. Every host here must also appear, written the same way, in `network`.
- `required` defaults to false. When it is true, a placed pane does not start until the slot has a key. The canvas shows “This pane needs a key before it can run: GITHUB_TOKEN” with a **Choose a key** button instead.

A manifest can have up to 10 slots. The [manifest reference](/docs/manifest#secrets) has every rule.

## Choose the key for a pane

- **On a canvas:** switch to **Edit** and click the pane. Its options open, with **Keys**: each slot has a list of your keys; pick one, or **Not connected** to take it away. **Paste a new key…** saves a new one without leaving the dialog.
- **When you add a Gallery pane:** a key you already have for its service is chosen for you.
- **In the editor:** **Test values**, under the preview, holds the keys for the preview only.

The choice belongs to one placed pane. The same pane on two canvases has a choice on each.

## Where a placeholder works

Write it as `{{secrets.NAME}}`. Spaces inside the braces are allowed, as in `{{ secrets.NAME }}`.

| Where                        | Works? | Notes                                                                                          |
| ---------------------------- | ------ | ---------------------------------------------------------------------------------------------- |
| A header value               | Yes    | The value must not contain a line break.                                                       |
| The URL’s path and query     | Yes    | The value is percent-encoded for you.                                                          |
| A text body                  | Yes    | A string passed as `body`.                                                                     |
| A binary body                | No     | An `ArrayBuffer` or typed array is sent exactly as it is.                                      |
| A header name                | No     | Refused with `VALIDATION_FAILED`.                                                              |
| The URL’s scheme, host or port | No   | Refused with `PROXY_URL_INVALID`, because it would change where the request goes.              |

### Basic credentials

Some APIs, such as Jira Cloud, want a user name and a token joined by a colon and base64-encoded in an `Authorization: Basic` header. Store both as keys, declare a slot for each, and write `{{basic:USER_SLOT:PASSWORD_SLOT}}` in the header:

```js
const res = await dash.fetch('https://your-site.atlassian.net/rest/api/3/myself', {
  headers: { authorization: 'Basic {{basic:JIRA_EMAIL:JIRA_TOKEN}}' },
});
```

Dotpane fills in the base64 of `email:token` on the server. Both slots must have a key, and the host must be allowed for both keys. It works only in a header value; in the URL or a body it is refused with `VALIDATION_FAILED`. The user part can't contain `:`. The joined value is redacted from answers like any key.

### Google service accounts

Google’s private APIs, such as Search Console and Play Console, don’t take a fixed key. They take a token that lasts an hour, bought with a request signed by a **service account’s key file**. Dotpane does that on the server:

1. In Google Cloud, make a service account in a project of your own, turn on the API you need there, and create a JSON key for the account.
2. Give the account access to your data: add its email as a user of the property in Search Console, or invite it in Play Console with “View app information”.
3. In Dotpane, add a key and paste the whole JSON file as its value. Allow the API’s host for it, for example `www.googleapis.com`.

Then write `{{google:SLOT:scope}}` in the `Authorization` header:

```js
const res = await dash.fetch(
  'https://www.googleapis.com/webmasters/v3/sites/' +
    encodeURIComponent('sc-domain:example.com') +
    '/searchAnalytics/query',
  {
    method: 'POST',
    headers: {
      authorization: 'Bearer {{google:GSC_KEY:webmasters.readonly}}',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ startDate: '2026-11-01', endDate: '2026-11-28', dimensions: ['date'] }),
  },
);
```

| Scope                      | What it reads                                                              | Host                                    |
| -------------------------- | -------------------------------------------------------------------------- | --------------------------------------- |
| `webmasters.readonly`      | Search Console: clicks, impressions, queries, pages.                       | `www.googleapis.com`                    |
| `playdeveloperreporting`   | Play Console’s vitals: crash and not-responding rates.                     | `playdeveloperreporting.googleapis.com` |
| `devstorage.read_only`     | Cloud Storage, where Play Console puts its installs, ratings and earnings reports. | `storage.googleapis.com`        |
| `analytics.readonly`       | Google Analytics: reports and realtime numbers.                            | `analyticsdata.googleapis.com`          |
| `spreadsheets.readonly`    | Google Sheets shared with the account.                                     | `sheets.googleapis.com`                 |
| `documents.readonly`       | Google Docs shared with the account.                                       | `docs.googleapis.com`                   |
| `drive.readonly`           | Google Drive files shared with the account.                                | `www.googleapis.com`                    |
| `calendar.readonly`        | Calendars shared with the account.                                         | `www.googleapis.com`                    |
| `forms.responses.readonly` | Answers to Google Forms shared with the account.                           | `forms.googleapis.com`                  |
| `bigquery.readonly`        | BigQuery: tables, and queries that read.                                   | `bigquery.googleapis.com`               |
| `monitoring.read`          | Cloud Monitoring: metrics.                                                 | `monitoring.googleapis.com`             |
| `logging.read`             | Cloud Logging: log entries.                                                | `logging.googleapis.com`                |
| `compute.readonly`         | Compute Engine: instances and their state.                                 | `compute.googleapis.com`                |

A service account can read only what you gave it: a property, a sheet you shared with its email, a role in a project. Make one for each purpose, so a pane’s key reaches no more than that pane needs.

Three kinds of Google service are not on the list. Scopes that can also change things, such as `androidpublisher` (Play reviews and purchases), are left out because Dotpane asks only to read. `cloud-platform.read-only` is left out because it reads everything in a Google Cloud project. YouTube Analytics, AdSense and AdMob take no service account; their public numbers still work with a plain Google API key and `{{secrets.SLOT}}`.

What Dotpane holds itself to:

- The key file never leaves Dotpane’s server. Google gets a request signed with it, sent only to Google’s own token address, and the API gets the token. A key file written as `{{secrets.SLOT}}` is refused, so the file can’t be sent by mistake.
- Dotpane asks only for the scopes in the table. Each of them reads; none can change anything.
- The token goes only in a header, and only to a `googleapis.com` host that the pane’s manifest and the key both allow.
- The token is kept in memory for under an hour and is redacted from answers like any key.

If Google turns the key file away, the call fails with `PROXY_UPSTREAM_ERROR` and Google’s short reason, such as `invalid_grant`. A key that is not a service account’s key file fails with `VALIDATION_FAILED`.

Something that starts like a placeholder but is not one, such as `{{secrets.github_token}}` with a lower-case name, or one with no closing braces, is refused with `PROXY_SECRET_UNKNOWN_SLOT`.

## Where a key may go

- **One header, by default.** A key goes in one request header, the way most APIs take it. A call that puts it in the URL or the body, or in two headers, is refused with `PROXY_SECRET_PLACEMENT`. Some APIs only take a key in the URL or the body: switch on **It may also go in the address or the body** for that key. When you choose a key for a pane that needs this, the pane’s options say so and offer to switch it on. Keys that were already connected to a pane before 23 November 2026 have it on.
- **Code someone else wrote only reads.** A pane from the Marketplace, one imported from a file, and one an AI agent wrote can call its hosts with GET and HEAD only. To let it change things at a host (POST, PUT, PATCH, DELETE), click the pane on the canvas while editing, and under **Changes** in its options switch that host on. Your own panes and Gallery panes aren’t limited.

## The checks on every call

Before any key is decrypted, Dotpane checks the call in this order and stops at the first failure:

1. The URL is `https`, on the default port, at most 2,048 characters, and names a host rather than an IP address. If not: `PROXY_URL_INVALID`.
2. The host is in the manifest’s `network`. If not: `PROXY_HOST_NOT_ALLOWED`.
3. Each placeholder names a slot the manifest declares. If not: `PROXY_SECRET_UNKNOWN_SLOT`.
4. Each of those slots has a key on this pane. If not: `PROXY_SECRET_NOT_BOUND`.
5. The host is in the slot’s `hosts` and in the key’s allowed hosts. If not: `PROXY_SECRET_HOST_MISMATCH`.
6. The key is in one header, or its owner allowed the address and the body. If not: `PROXY_SECRET_PLACEMENT`.

A pane someone else wrote that tries to change things at a host you didn’t switch on is refused with `FORBIDDEN` before any of these.

Only then is the key decrypted, put into the request, and the request sent by a separate service that checks the URL and address again. What each code means and what to do about it is in [Error codes](/docs/error-codes).

## Redaction of echoed values

Some APIs repeat what you sent, for example in an error message. Before an answer goes back to the pane, Dotpane searches its body and headers for every key value it put into that request, and replaces each one with `[redacted]`. It looks for the value as it is, percent-encoded, and base64-encoded.

Values shorter than 8 characters are not searched for, because short strings match too much by chance. The Keys page marks such a key **Short value**. Use a longer value where the API allows it.

Answers kept in Dotpane’s cache (the `cache` option of `dash.fetch`) are stored after redaction.

## Replace a key

To rotate a key, choose **Replace** on its card and paste the new one. Every pane that uses the key uses the new value from its next call; you choose nothing again. Cached answers made with the old value are not reused.

**Change where it’s sent**, in the card’s “…” menu, changes the hosts and whether the key may go in the address or the body. The name cannot be changed: to rename a key, add a new one, choose it where the old one was used, and delete the old one.

## Delete a key

Choose **Delete…** in the key’s “…” menu. The dialog lists the panes that will stop getting data, with their canvases, before anything is deleted; **Delete the key** goes ahead.

Deleting erases the value from Dotpane for good, along with every pane’s choice of it, on canvases and in the editor’s preview. Panes whose slot is required then show “This pane needs a key before it can run” until you choose another. In other panes, a call that uses the slot is refused with `PROXY_SECRET_NOT_BOUND`. The key itself still works at its service: revoke it there if it may have leaked.

## How keys are stored

- **Encrypted with AES-256-GCM.** Each value is encrypted with your account’s own data key, a random 256-bit key made when you add your first key.
- **The data key is held by a separate key service.** The database stores your data key only in wrapped form, encrypted by a key management service that runs outside the database. Without that service the stored values cannot be read.
- **Bound to its record.** The encryption of each value is tied to your account and to that key’s record. Copied to another record or another account, it fails to decrypt.
- **Decrypted only for a call.** The value is decrypted on the server for the call that uses it and put into that request. It is never written to logs, error messages, the cache or a response. To save a trip to the key service on every call, the unwrapped data key is kept in the server’s memory for up to five minutes.
- **Gone with your account.** Deleting your account deletes the data key. Backups made before then hold both, encrypted, until they expire (up to 27 days).

If the key service cannot be reached, saving a key or making a call that uses one can fail with `KMS_UNAVAILABLE`. Try again shortly.

The rest of how Dotpane protects keys, panes and accounts is on the [Security](/security) page.
