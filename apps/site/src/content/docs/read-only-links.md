---
title: 'Read-only links to a canvas — Dotpane Docs'
description: 'Share a live, read-only view of a canvas with anyone: what they see, what their panes may call, how blurring works, and how to replace or turn off the link.'
date: 2026-11-19
updated: 2026-11-24
heading: Read-only links to a canvas
group: Start
order: 7
related:
  - /docs/sharing-with-people
  - /docs/private-values
  - /docs/keys
  - /pricing
  - /docs/tv-mode
---

A read-only link shows one of your canvases to anyone you give it to, live, without them signing in. Their panes run as yours do, refreshing at most once a minute, and they can't change anything. Links are on Pro and up.

## Make a link

Open the canvas, choose **Share**, then the **Link** tab and **Make a link**. Copy the link and send it. From the same place you can:

- turn **Blur private values on the link** on or off (on by default),
- make a **New link**, which stops the old one at once,
- **Turn off** the link, so it no longer opens.

A canvas has one link at a time. If you move to the Free plan, the link pauses until you're on Pro again.

## Whose keys the panes use

Under **Whose keys do the panes use?** choose:

- **Mine · no sign-in** (the default): anyone with the link sees what your panes load, as described below.
- **Each viewer's own · they sign in**: the link shows nothing until the viewer signs in (any plan, Free too). Then it joins their **Shared with you**, they add their own keys, and their own plan's limits apply. It works the same as [sharing with people](/docs/sharing-with-people) on their keys, and it never shows your address.

A new link keeps the choice.

## What people with the link see

- The canvas's name and its panes, where you placed them.
- Each pane running, with the settings you gave it.
- Not your name, your email address, your keys or which keys a pane uses.
- Not panes you added from the Marketplace: their sellers' code goes only to buyers, so the link shows a card in their place.

A pane's storage starts empty for each viewer and isn't kept, so viewers never see or change what your panes stored.

## What their panes may call

A call that needs no key goes straight from the viewer's browser, as it does for you.

A call through Dotpane, for example one with your API key, is allowed only if it is a GET and **your own pane made exactly that call in the last week**: the same URL and the same headers. A pane that loads its data with POST, as most GraphQL APIs need, shows an error on the link. Dotpane puts your key in on its servers, as it does for you; the viewer's browser never sees it. Anything else a viewer's pane asks for is refused, so a link can't be used to call an API as you in any new way.

Answers to these calls are kept for at least a minute and shared by everyone viewing, and they count toward your calls for the month. Each time a viewer's pane repeats a call, the call is kept for another 7 days, so a link on a screen that stays on keeps working. A call that neither you nor a viewer has made for 7 days is forgotten: panes that need a key then show an error on the link until you open the canvas again.

## Blurring is a courtesy

With blurring on, values a pane marks as private are blurred on the viewer's screen, as in [shared pictures](/docs/private-values). The values still reach the viewer's browser, and someone who knows how can read them, along with everything else the panes load. Share a link only for a canvas whose data you're happy to show.
