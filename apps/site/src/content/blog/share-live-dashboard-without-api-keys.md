---
title: How to share a live dashboard without sharing your API keys
description: 'A shared dashboard can leak your API key or let anyone call the API as you. Four safe ways to share one, and what a viewer can still see with each.'
date: 2026-11-20
summary: Pictures, live links and per-person access, and why a shared link should only repeat the calls you already made. Dotpane’s choices as the worked example.
tag: Engineering
related:
  - /docs/read-only-links
  - /docs/sharing-with-people
  - /blog/hide-api-key-frontend-javascript
  - /docs/tv-mode
---

You built a dashboard that calls Stripe, GitHub and your own API with your keys. Now a client wants to see it, or a teammate, or the screen on the office wall. The moment someone else’s browser loads that dashboard, two questions matter: where is the key, and what can that browser ask your key to do?

This post goes through four ways to share a live dashboard and what each one costs. The examples are how Dotpane does it, but the rules hold for any dashboard you build.

## Two ways sharing goes wrong

**The key is in the page.** If the shared page calls the API itself, the key travels to every viewer. Anyone can open the Network tab and read it. This is the same problem as [hiding an API key in frontend JavaScript](/blog/hide-api-key-frontend-javascript): you can’t.

**The key is on a server, but the server does what the page asks.** This one is easier to miss. You move the key behind a proxy, the shared page asks the proxy for data, and the proxy adds the key. Nobody can read the key now. But a viewer controls their own browser. They can change the page’s code or call the proxy directly, and ask for anything the key allows: not your balance, but your customer list. A link to that page is a link to your account.

Hiding buttons doesn’t fix the second problem. “Read-only” has to be a rule on the server, not a look in the browser.

## 1. A picture

The safest thing to share is not live at all. A picture carries no key and no way to ask for more. It is right for a status post, a weekly update or a quick “look at this”.

Two things to check before you send one. Blur what is private: balances, names, customer counts. And make the picture on your own device if you can, so no copy sits on someone else’s server. In Dotpane each pane draws its own part in your browser, values that panes mark as private are blurred, and nothing is uploaded.

The cost is plain: it shows one moment.

## 2. A copy of the data

The classic safe design: a job on your server fetches the numbers on a schedule and stores them, and the shared page reads only the stored copy. The viewer gets data and never a way to ask the API anything.

It works well when you already run a server and the numbers can be a few minutes old. The cost is that you now have a job, a store and a second page to keep working.

## 3. A live link that can only repeat your calls

A live link needs the server to make real calls for strangers. The way to keep that safe is to refuse every call you did not make yourself first.

This is how a read-only link works in Dotpane:

- When your own pane makes a GET, the server remembers a fingerprint of it: the method, the address and the headers, with the key still a placeholder.
- A viewer’s pane may only **repeat** one of those calls from the last 7 days, byte for byte. The server puts your key in, as it does for you.
- Anything else is refused. A viewer who edits the pane’s code to ask for a different address gets an error, not an answer. Only GETs are remembered, so a call that changes something is never made for a viewer.
- Answers are kept for at least a minute and shared by everyone viewing, and each link has its own limit of 240 calls a minute. A link posted in a busy channel costs you about as many API calls as one viewer would.
- The calls count as yours, and show in your usage with the rest.

So the link shows what your dashboard shows, and can’t be made to ask anything new.

Three details matter as much as the rule itself:

- **A viewer can read the whole answer**, not only what the pane draws. If your pane fetches twenty fields and shows two, the viewer’s browser still received twenty. Blurring values on screen is a courtesy, not protection. Share a link only for data you would show that person.
- **The link must be easy to end.** In Dotpane you can make a new link, which stops the old one at once, or turn the link off. The link also shows nothing about who made it: no name, no email address.
- **Saved state stays yours.** Whatever your panes stored, such as notes or a checklist, is not sent to viewers. Their panes start with an empty store that is thrown away.

## 4. Each viewer brings their own keys

Sometimes the data should not be yours at all. A team lead builds a canvas of “my open pull requests” and “my calendar”, and each teammate should see their own.

Now the risk points the other way. The viewer runs code the owner wrote, with the viewer’s keys. The keys still never reach a browser, but the code decides what to ask for, and it sees the answer. Rules can narrow that; they can’t remove it:

- **Only reading.** The panes may make GET and HEAD calls. A shared canvas can’t change anything in the viewer’s accounts.
- **The viewer approves the hosts.** Before anything runs, they see every host the panes call and approve them, and they choose one of their own keys for each key the panes need. A key is only ever sent to hosts its owner allowed for it.
- **Pictures from approved hosts only.** A picture’s address can carry data, so the panes load pictures only from the hosts the viewer approved.
- **A change asks again.** If the owner later changes a pane so it can reach a new host, the viewer’s keys stop being used until they look at the change and approve it.
- **The limits are theirs.** The calls count toward the viewer’s own plan.

What stays is trust. Code that reads your data can pass it on, so bring your own keys only to a canvas from someone you would hand that data to.

The cost, here and in option 3: only GETs. An API that reads with POST, as most GraphQL APIs do, can’t be shared live this way. For those, share a picture or a stored copy.

## Which one to use

<div class="table">
<table>
<thead><tr><th scope="col">You want to</th><th scope="col">Share</th><th scope="col">The viewer needs</th><th scope="col">Whose API calls</th></tr></thead>
<tbody>
<tr><th scope="row">Post progress in public</th><td>A picture</td><td>Nothing</td><td>None</td></tr>
<tr><th scope="row">Show a client live numbers</th><td>A link that repeats your calls</td><td>The link</td><td>Yours</td></tr>
<tr><th scope="row">Run a screen on the wall</th><td>The same link, full screen</td><td>A browser</td><td>Yours</td></tr>
<tr><th scope="row">Show a few colleagues your data</th><td>A share with named people, on your keys</td><td>An account</td><td>Yours</td></tr>
<tr><th scope="row">Give a team the same view of their own data</th><td>A share with named people, on their keys</td><td>An account and their own keys</td><td>Theirs</td></tr>
</tbody>
</table>
</div>

## A checklist

- Never put a key in a page you share.
- A shared page gets stored data, or repeats of calls you made. It never gets a proxy that takes new requests.
- Keep shared answers for a while and limit each link, so a popular link can’t use up your API allowance.
- Make every link easy to replace and to turn off.
- Tell the person who shares exactly what a viewer can read. Blurring is not protection.
- Don’t show the owner’s name or address on a public link.
- With viewers’ own keys: reading only, hosts the viewer approves, a new approval when the hosts change, and a plain warning that the code is someone else’s.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

Dotpane has three of these built in. Pictures are on every plan. Read-only links are on Pro and up. Sharing with people and groups, on your keys or theirs, is on Max and Ultra, and the people you share with can be on Free.

[Read-only links](/docs/read-only-links) · [Sharing with people](/docs/sharing-with-people) · [How Dotpane is secured](/security)

</aside>
