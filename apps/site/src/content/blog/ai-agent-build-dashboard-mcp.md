---
title: Let an AI agent build your dashboard over MCP
description: 'Connect Claude Code, Cursor or another MCP client to Dotpane with an access token, ask for a dashboard, and see what the agent can and can’t do.'
date: 2026-11-16
updated: 2026-12-08
summary: Make a token, connect your agent, and ask for a canvas. What it does, and what it is never allowed to do.
tag: Build
related:
  - /docs/mcp
  - /blog/giving-ai-agents-api-access-safely
  - /docs/keys
---

Dotpane has an MCP server. If you use an AI agent such as Claude Code or Cursor, you can connect it to your Dotpane account and ask it to build canvases and panes for you. For example: “put my Railway services, my UptimeRobot monitors and my open Sentry issues on one canvas”. The agent does the work with your own subscription to it. Dotpane runs no AI model and charges nothing extra.

This post covers making a token, connecting an agent, what to ask it, and the limits we put on what an agent can do. It is part of Max.

## MCP in two sentences

The Model Context Protocol (MCP) is an open standard for connecting AI applications to outside tools and data. A server publishes a list of tools, each with a name, a description and the input it takes, and the agent decides when to call them.

Dotpane’s server publishes tools such as `list_canvases`, `create_pane` and `use_gallery_pane`. Your agent reads their descriptions, plans, and calls them one at a time. Each call is checked and limited by Dotpane exactly as if you had clicked the same thing in the app.

## Make a token

In Dotpane, open **Settings → AI agents**. **Connect an agent** has the line to copy for an agent that can sign in through your browser (Claude Code, Claude, Cursor). For a token, choose **Use an access token instead** and then:

- **A name**, so you can tell tokens apart later, such as “Claude Code on my laptop”.
- **Access**: **Read only** or **Read and build**. A read-only token can look at your canvases, panes, the Gallery and the names of your keys. It can’t change anything; its agent doesn’t even see the build tools. A read-and-build token can also create canvases and panes, place them, and change their settings.
- **Expiry**: 30 or 90 days.

The token starts with `dp_mcp_` and is shown once, together with the server’s address and a ready-made Claude Code command. Dotpane keeps only a hash of it, so if you lose it, revoke it and make a new one. You can have up to 10 tokens.

Start with a read-only token if you only want to ask questions about your dashboards. Make a read-and-build token when you want the agent to make things.

## Connect your agent

The server is at this address, and it takes the token in an `Authorization` header:

```text
https://app.dotpane.com/api/v1/mcp
```

In Claude Code, one command adds it:

```sh
claude mcp add --transport http dotpane https://app.dotpane.com/api/v1/mcp \
  --header "Authorization: Bearer <token>"
```

Most other clients that can add an HTTP MCP server with a header, such as Cursor, take a JSON entry like this one. Check where your client keeps it; VS Code, for example, calls the top-level key `servers`.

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

Keep the token out of files you commit. Anyone who has it can do what its access allows, until it expires or you revoke it.

Clients that support MCP’s OAuth sign-in can connect without a token: give them the server address, and they open a Dotpane page where you choose the access and allow it. See [AI agents (MCP)](/docs/mcp) for both ways.

## What to ask

The agent starts with a short description of Dotpane and a guide to writing panes, which it can read with `get_pane_guide`. It is told to prefer a Gallery pane when one fits, and that it can’t see key values. Three requests show how that plays out.

### “Make me an Ops canvas with my Railway services, my UptimeRobot monitors and my open Sentry issues”

The agent searches the [Gallery](/gallery) with `list_gallery` and finds a ready-made pane for each. It calls `list_secrets` to see which keys you have stored and where each may be sent. Then it calls `create_canvas` for “Ops” and `use_gallery_pane` three times, with the canvas and each pane’s settings, such as the Sentry organization and project.

It can’t connect your keys to the panes. It gives you the canvas link instead, and you pick a key for each pane in Dotpane, in the pane’s options. Until then, a pane that needs a key shows “This pane needs a key before it can run”.

### “Write a pane that shows the open ticket count from our API at api.example.com, using my key ACME_API_KEY”

For something the Gallery doesn’t have, the agent writes a pane. It reads the pane guide and can start from one of eight small templates (`list_pane_templates`), such as a sortable table or an API with your key. It writes the four files (`index.html`, `style.css`, `component.js` and `manifest.json`). Then it runs them through `check_pane`, which reports every problem the editor would. When the check is clean, `create_pane` saves the pane as version 1 and `add_pane_to_canvas` places it.

The manifest lists `api.example.com` as the only host the pane may call, and a key slot for the key. For the key to be sent, your key must also allow that host; `list_secrets` shows the agent whether it does. You choose the key for the pane, as before.

### “Which of my panes call api.github.com, and on which canvases are they?”

This one needs only a read-only token. The agent calls `list_panes`, then `get_pane` for each, reads the hosts in each manifest and the canvases each pane is used on, and answers. Nothing changes.

Requests to change things work the same way. “Make the weather pane on my Home canvas show Celsius” becomes `get_canvas` to find the pane and `set_pane_settings` to change the setting. A change to a pane’s code goes through `update_pane`, which saves a new version, so the earlier one is still there if you don’t like the result.

## What the agent can’t do

We designed the tools around one rule: the agent can build, but it can’t reach your keys, and it can’t take anything away.

- **It never sees a key value.** `list_secrets` returns names and the hosts each may be sent to. Not the value, not the hint, not its length.
- **It can’t create or change keys, or choose one for a pane.** Deciding which code may use which key stays with you.
- **It can’t delete anything.** No tool removes a canvas, a pane, a placed pane or a version. If an agent makes a mess, you clean it up in Dotpane.
- **It can’t read pane storage**, the data panes keep with `dash.storage`.
- **It follows the app’s rules.** Files are checked as **Save version** checks them, and invalid files change nothing. Your plan’s limits apply: on Max, 50 canvases, 300 panes, 40 panes on a canvas. Another user’s canvas or pane is simply not found.

The panes it writes run like any other pane: in the sandbox, calling only the hosts in their manifest, through Dotpane’s proxy, with only the keys you chose for them.

## Limits, errors and the activity log

The MCP address accepts only a bearer token. Your browser session never works there, and a token works nowhere else in Dotpane. Requests from web pages, which carry an `Origin` header, are refused. A token stops working when it expires, when you revoke it, or when your Max plan ends; it works again if you return to Max before it expires.

Calls are limited to 60 a minute per token and 2,000 a day per user. Past that, the agent gets a 429 with a `Retry-After` header. A missing or wrong token gets a 401, and an account without Max gets a 403. Problems inside a tool, such as an invalid manifest or a full canvas, come back to the agent as a tool error. The error has a code like `VALIDATION_FAILED` or `LIMIT_REACHED`, so the agent can fix the files and try again.

**Settings → AI agents** lists each token and connected app with what it may do, when it ends and when it was last used. It also shows the latest 50 things agents did, in plain sentences: who did what, and whether it worked. Every call is also in Dotpane’s audit log.

Names, code and text that the tools return are your data. A pane name or a file you imported could contain text written to steer an agent. Dotpane tells the agent to treat that as data, and the limits above decide what any agent can do, whatever it reads.
