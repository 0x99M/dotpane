---
title: 'AI agents (MCP): let your agent build panes — Dotpane Docs'
description: 'Connect Claude Code, Cursor or another MCP client to Dotpane with an access token, and have it build canvases and panes for you. On the Max plan.'
date: 2026-11-16
updated: 2026-11-24
heading: AI agents (MCP)
group: Start
order: 11
related:
  - /docs/manifest
  - /docs/keys
  - /security
---

Dotpane has an MCP server. MCP, the Model Context Protocol, is how an AI agent uses tools outside itself. Connect your own agent, such as Claude Code, Cursor or VS Code, and it can read your canvases and panes, write new panes, and place them on a canvas for you.

AI agents are part of the Max and Ultra plans. Dotpane runs no AI model and charges nothing extra for this: the agent is yours, and so is its bill.

## Make a token

An agent signs in with an access token, not with your password or your browser’s session. (An agent that can open a browser needs no token: see [Connect with a sign-in instead of a token](#connect-with-a-sign-in-instead-of-a-token), which is what **Connect an agent** in the app does.)

1. Open **Settings**, then **AI agents**.
2. Under **Connect an agent**, choose **Use an access token instead**.
3. Give it a name that says where it is used, such as “Claude Code on my laptop”.
4. Choose its access: **Read only** or **Read and build**.
5. Choose when it expires: after 30 or after 90 days.

The token starts with `dp_mcp_`. It is shown once, together with the server’s address and the Claude Code command to connect. Copy it then: Dotpane keeps only a hash of it and can’t show it again. If you lose it, revoke it and make a new one.

You can have up to 10 tokens that have not expired. Make one for each agent or computer, so you can revoke one without the others.

## Connect Claude Code

Run this in a terminal, with your token in place of `<token>`:

```sh
claude mcp add --transport http dotpane https://app.dotpane.com/api/v1/mcp --header "Authorization: Bearer <token>"
```

Then ask Claude Code for what you want, for example “make me a canvas with a pane that shows my open GitHub pull requests”.

## Connect other agents

Any client that can add an HTTP MCP server with a header works. Many read a JSON entry like this one:

```json
{
  "mcpServers": {
    "dotpane": {
      "type": "http",
      "url": "https://app.dotpane.com/api/v1/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Where the entry goes, and some of the key names, differ between clients. Check your client’s own docs for adding a remote, or HTTP, MCP server.

The server speaks MCP over Streamable HTTP and answers each request with plain JSON. It supports protocol versions 2025-03-26, 2025-06-18 and 2025-11-25.

## What an agent can do

A **Read only** token can use the read tools. A **Read and build** token can use all of them.

| Tool                 | Access | What it does                                                                                    |
| -------------------- | ------ | ----------------------------------------------------------------------------------------------- |
| `get_pane_guide`     | Read   | Returns a guide to writing panes: the four files, the manifest, the `dash` API and the sandbox rules. |
| `list_pane_templates` | Read  | Small, complete panes to start from (one number, a list, a table, a chart, an API with a key, Basic sign-in, saved state, a message to your own ntfy, Slack or Discord), each with when to use it. |
| `get_pane_template`  | Read   | One template's four files, ready to adapt and save with `create_pane`.                          |
| `list_canvases`      | Read   | Your canvases, with how many panes each has and a link to it.                                    |
| `get_canvas`         | Read   | One canvas: its grid and the panes on it, with their positions and settings.                     |
| `list_panes`         | Read   | Your panes: name, latest version, and how many canvases use each.                                |
| `get_pane`           | Read   | One pane’s four files (its current draft), its versions and the canvases that use it.            |
| `list_gallery`       | Read   | Searches the [Gallery](/docs/gallery) by words or a tag.                                         |
| `list_secrets`       | Read   | The names of your keys and the hosts each may be sent to. Never their values.                 |
| `check_pane`         | Read   | Checks four pane files as **Save version** would, and lists every problem. Saves nothing.        |
| `create_canvas`      | Build  | Makes a new, empty canvas.                                                                       |
| `create_pane`        | Build  | Makes a pane from its four files and saves it as version 1, ready for a canvas.                  |
| `update_pane`        | Build  | Replaces a pane’s four files and saves them as its next version. Canvases using it update, except where your keys are connected: there it waits for you. |
| `add_pane_to_canvas` | Build  | Places a saved pane on a canvas, at a position and size or in the first free spot, with settings. |
| `set_pane_settings`  | Build  | Replaces the settings of a pane on a canvas.                                                     |
| `use_gallery_pane`   | Build  | Copies a Gallery pane into your panes, and places it on a canvas if one is named.                |

The guide is also offered as an MCP resource, for clients that read resources.

Agents work under the same rules as the app:

- **Files are checked as Save version checks them.** If a file is not valid, nothing changes, and the agent gets the list of problems to fix. The rules are in the [manifest reference](/docs/manifest).
- **Your plan’s limits apply**: on Max, 50 canvases, 300 panes, and 40 panes on one canvas.
- **Only your own things.** A canvas, pane or key of another user is simply not found.

## What an agent can’t do

- See a key’s value, or its hint.
- Create a key, change one, or change the hosts it may be sent to.
- Choose which key a pane uses. You choose it in Dotpane; the tools return the canvas link, so the agent can tell you where.
- Change the code that runs with your keys. When an agent saves a new version of a pane that has your keys on a canvas, the canvas keeps running the version you chose them for and the pane shows **New version**. Choose it to see which hosts and keys the new version adds, and to run it. The keys chosen for its editor preview are taken away too.
- Read a pane’s storage.
- Delete anything.

## How your keys stay safe

An agent can write a pane that uses a key, the same way you would: it names a slot in the manifest and puts a placeholder such as `{{secrets.GITHUB_TOKEN}}` in the code. `list_secrets` tells it which names you have and which hosts each may go to, so it can pick the right one.

It can’t do the last step. You open the canvas, click the pane while editing, and choose your key for the slot. From then on, the value is filled in on Dotpane’s servers for each call, and only for the hosts you allowed, as the [Keys](/docs/keys) page describes. The value never reaches the agent, the pane or your browser.

The token is guarded as well:

- Only the token works on the MCP address. Your browser’s session doesn’t, so a web page you visit can’t use the server as you.
- Requests that come from a web page (any request with an `Origin` header) are refused.
- Tokens expire, and they stop working when your Max or Ultra plan ends.
- Every tool call is recorded in Dotpane’s audit log: the tool, the token’s name and whether it worked. Never the call’s arguments or the token.

Names and code that the tools return are your data. A well-made agent treats them as data, not as instructions. Still, read what an agent writes before you give it a key, as you would with any code.

## Limits and errors

| Limit                          | Value                                    | When you reach it                    |
| ------------------------------ | ---------------------------------------- | ------------------------------------ |
| Tokens                         | 10 per user, not counting expired ones.  | A new token is refused with `LIMIT_REACHED`. |
| Calls a minute                 | 60 per token.                            | HTTP 429, `RATE_LIMITED`, with `Retry-After` |
| Calls a day                    | 2,000 per user, across all tokens.       | HTTP 429, `RATE_LIMITED`, with `Retry-After` |
| Failed token checks            | 30 a minute from one IP address.         | HTTP 429, `RATE_LIMITED`, instead of 401 |

The errors an agent can see:

| Answer       | Why                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------- |
| HTTP 401     | No token, or one that is wrong, expired or revoked. It comes with `WWW-Authenticate: Bearer realm="dotpane"`. |
| HTTP 403     | The token’s owner is not on Max or Ultra, or the request came from a web page.            |
| HTTP 429     | Too many calls, or too many failed token checks. `Retry-After` says when to try again.    |
| A tool error | The call reached the tool, but the tool refused it. It comes back as a result with `isError` and a code, such as `VALIDATION_FAILED`, `LIMIT_REACHED`, `NOT_FOUND` or `FORBIDDEN`. |

What each code means is in [Error codes](/docs/error-codes). All the platform’s limits are in [Limits](/docs/limits).

## Revoke a token

In **Settings**, under **AI agents**, the **Connected** list has every token and connected app. Choose **Revoke** next to the token. It stops working at once. You can revoke tokens on any plan, including after Max ends.

## See what agents did

**Connected** lists each token and app with its name, what it may do, when it ends and when it was last used. Below it, **What agents did** has the latest 50 things agents did, in plain sentences: who did what, and whether it worked.

## If you leave Max

Your tokens stop working, and work again if you return to Max before they expire. Canvases and panes an agent made are yours and stay as they are.

## Connect with a sign-in instead of a token

Clients that support MCP’s OAuth sign-in need only the server address:

```text
https://app.dotpane.com/api/v1/mcp
```

**Connect an agent** in Settings gives the line to copy for Claude Code, Claude, Cursor or another agent. The agent opens a Dotpane page that names the app and the site it will send you back to. Choose **Look only** or **Look and build**, then **Allow**. You need to be on Max or Ultra to allow it.

- The connection lasts up to 30 days. The client renews its access by itself in that time; after it, you sign in again.
- It works like a token of the access you chose: the same tools, limits and activity log.
- Settings lists it under **Connected**, where **Disconnect** ends it at once.

Dotpane never sees the app’s password or yours in this exchange, and the app never sees your keys’ values.
