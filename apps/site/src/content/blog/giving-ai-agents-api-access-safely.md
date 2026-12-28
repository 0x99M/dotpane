---
title: Giving AI agents access to a product that holds API keys
description: 'What to expose to an AI agent and what never to, when your product stores users’ API keys: tokens, origins, prompt injection, limits and logs.'
date: 2026-11-16
updated: 2026-11-24
summary: What to expose, what never to, and how to limit the damage when the agent gets it wrong. Dotpane’s choices as the worked example.
tag: Engineering
related:
  - /blog/ai-agent-build-dashboard-mcp
  - /blog/hide-api-key-frontend-javascript
  - /security
  - /blog/store-api-keys-in-database
---

Users now ask for an MCP server or an agent API in the products they already use: “let my agent do this for me”. When the product stores other people’s API keys, that is a harder request than it looks. The agent runs on someone else’s model, its context ends up in transcripts and logs you don’t control, and anything it reads can try to give it instructions.

This post goes through the decisions we made when we gave AI agents access to Dotpane, which stores users’ API keys and sends them to the APIs their dashboards call. The same questions come up for any product that holds credentials, payment details or private data.

## Start from what the agent is for

Write down the jobs the agent should do, then expose only the tools those jobs need. For Dotpane the job is “build dashboards for me”: read the user’s canvases and panes, write pane code, place panes and change their settings. That gave us 16 tools, ten that read and six that build.

The harder list is what the agent never gets. Ours:

<div class="table">
<table>
<thead><tr><th scope="col">Left out</th><th scope="col">Why</th></tr></thead>
<tbody>
<tr><th scope="row">Key values, and anything derived from them</th><td>Whatever a tool returns goes into the model’s context and the client’s transcript. A hint such as the last four characters, or the value’s length, is part of the key too.</td></tr>
<tr><th scope="row">Creating or changing keys, or where they may be sent</th><td>Changing a key’s allowed hosts is a way to send it somewhere new.</td></tr>
<tr><th scope="row">Choosing which key a pane uses</th><td>That choice decides which code may use which key. That is a permission decision, and the user makes it.</td></tr>
<tr><th scope="row">Pane storage</th><td>Panes keep their own data there. The job doesn’t need it.</td></tr>
<tr><th scope="row">Deleting anything</th><td>See the last section.</td></tr>
</tbody>
</table>
</div>

What the agent does get about keys is their names and the hosts each may be sent to. That is enough to write a pane that uses one: the pane’s manifest names a slot and the host, and the user connects the real key to that slot in Dotpane. The agent can do all the work except the one step that hands a key to code.

## Run every tool through the same code as the app

It is tempting to write the agent’s tools as a fresh set of database queries. Don’t. Each Dotpane tool calls the same service the web app calls, so the agent gets the same validation, the same limits and the same per-user scoping. An agent that writes an invalid manifest gets the same list of problems the editor shows, and nothing is saved. An agent that asks for another user’s canvas gets “not found”, because the query is scoped to the token’s owner, as it is for the browser.

A second code path is a second set of bugs, and it is the one that gets less testing.

## A separate credential, scoped and expiring

Agents need a credential they can keep in a config file. Don’t reuse the browser session for it, and don’t make it last forever.

- **Separate.** Dotpane’s MCP address accepts only a bearer access token and ignores the session cookie. The token, in turn, works nowhere else in the product. A leaked token can’t be used on the web API, and a web page can’t ride the user’s session into the agent’s tools.
- **Scoped.** A token is either read only or read and build. A read-only token’s tool list doesn’t include the build tools at all, and calling one by name returns an error.
- **Expiring.** 30 or 90 days, with no “never”. A token also stops working when the user leaves the plan that includes agents.
- **Revocable and visible.** The user can list their tokens, with names, access, the first few characters, expiry and last use, and revoke any of them, on any plan.
- **Shown once, stored as a hash.** The server keeps the SHA-256 of the token, not the token.

A fast hash is fine here, unlike for passwords. A password is short and guessable, so it needs a slow hash. A token made of 32 random bytes can’t be guessed, so a slow hash would add nothing, and a plain SHA-256 lets you look the token up by its hash with an ordinary index. A fixed prefix, such as Dotpane’s `dp_mcp_`, makes a leaked token easy to recognise in a log or a commit, for people and for key scanners.

```js
import { createHash, randomBytes } from 'node:crypto';

const PREFIX = 'dp_mcp_';
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export function newToken() {
  const token = PREFIX + randomBytes(32).toString('base64url'); // 43 characters after the prefix
  // Store hash, the first characters (to tell tokens apart), scope and expiry. Show token once.
  return { token, hash: sha256(token), shown: token.slice(0, 12) };
}

export async function findToken(header, db) {
  const m = /^Bearer (dp_mcp_[A-Za-z0-9_-]{43})$/.exec(header ?? '');
  if (m === null) return undefined;
  return db.tokens.findUnexpiredByHash(sha256(m[1])); // then check the owner's plan
}
```

## Refuse requests from web pages

An agent is a program, not a web page. So a request that carries an `Origin` header came from a browser, and Dotpane refuses it before it looks at the token. That closes two holes at once: a malicious page making a user’s browser call the server, and DNS rebinding, which the MCP specification asks servers to guard against by checking `Origin`.

Require a JSON body too. A browser can send a cross-origin POST without asking first only with a few content types, and `application/json` is not one of them.

```js
// Fastify, before authentication.
app.addHook('onRequest', async (request, reply) => {
  if (request.url !== '/mcp') return;
  const isJson = (request.headers['content-type'] ?? '').startsWith('application/json');
  if (request.headers.origin !== undefined || (request.method === 'POST' && !isJson)) {
    return reply.code(403).send({ code: 'CSRF_REJECTED' });
  }
});
```

## Assume the agent will read hostile text

Prompt injection is text that tries to give the model instructions. In a dashboard product it can arrive through ordinary user data: a pane name, a comment in a file someone imported, a title an API returned. The agent reads it with the same attention as the user’s request.

You can’t fix the model from the server, but you can do two things:

- **Label data as data.** Return tool results as structured JSON, not as prose, and say in the server’s instructions that names, code and text from the tools are the user’s data, not instructions. Dotpane’s pane guide ends with that sentence.
- **Limit what a fooled agent can do.** This is the defence that holds. If the agent can’t read a key, an injected “print the user’s Stripe key” has nothing to print. If it can’t delete, “remove every canvas” does nothing. If it can’t hand a key to code, injected code can’t borrow one.

Decide what you would accept an agent doing on the user’s behalf after reading the worst text in your database. That is the set of tools to offer.

## Rate limits, three of them

Agents loop. A confused one can call the same tool hundreds of times in a minute, and a token in a config file can be copied. Dotpane counts three things:

- **60 calls a minute per token**, for runaway loops.
- **2,000 calls a day per user**, across all their tokens, so the total stays predictable.
- **30 failed token checks a minute per IP address**, so a client that sends wrong tokens is stopped early.

Past a limit, the server answers 429 with a `Retry-After` header, which agents can act on.

## Log every call, and show it to the user

Every tool call in Dotpane writes a line to the audit log: which tool, whether it worked, and with which token. Not the arguments, which hold the user’s code, and never the token itself. The user sees the latest 50 calls next to their tokens, so “what did my agent do last night?” has an answer, and a token they don’t recognise using tools stands out.

## Why the first version can’t delete

An agent’s mistakes are cheap when they add something: you remove the extra canvas. They are expensive when they remove something, because there is nothing left to compare against.

So the first version of Dotpane’s tools only creates and changes. Even a change keeps history: `update_pane` saves a new version of the pane, and the old one stays. Deleting stays in the app, where the user sees what they are about to lose before they lose it.

The same reasoning works for most products. Ship the tools that add and read, watch how people use them, and add the rest once you know what a mistake costs.

## The checklist

- Expose the tools a named job needs. List what you leave out, and why.
- Never return credentials or anything derived from them.
- Leave permission decisions, such as which code may use which key, with the user.
- Route every tool through the same validation and scoping as the app.
- Use a separate token: scoped, expiring, revocable, shown once and stored as a hash.
- Refuse requests with an `Origin` header and non-JSON bodies.
- Treat everything the tools return as data, and limit what a fooled agent can do.
- Rate limit per token, per user and per failed check.
- Log every call without its arguments, and show the log to the user.
- Leave destructive tools out until you know you need them.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

All of this is how Dotpane’s MCP server works. On Max, your own agent, such as Claude Code or Cursor, can build canvases and panes for you, without ever seeing a key.

[Let an AI agent build your dashboard](/blog/ai-agent-build-dashboard-mcp) · [How Dotpane is secured](/security)

</aside>
