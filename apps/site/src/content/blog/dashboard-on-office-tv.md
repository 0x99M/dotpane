---
title: How to put a live dashboard on an office TV
description: 'A dashboard on a wall screen fails in four ways: it signs out, the screen sleeps, the page goes stale, or nobody can read it. How to fix each one.'
date: 2026-11-20
updated: 2026-11-23
summary: Sign-in pages, sleeping screens, stale numbers and small text. The four things that break a wall screen, and how to fix each with any dashboard.
tag: Guide
related:
  - /docs/tv-mode
  - /docs/read-only-links
  - /blog/share-live-dashboard-without-api-keys
  - /docs/dash-alert
  - /blog/smashing-dashboard-alternatives
---

A dashboard on the office wall is the cheapest monitoring there is. It is also usually broken within a week: the screen shows a sign-in page, a screensaver, or last Tuesday’s numbers.

Wall screens fail in four ways. Each has a fix, and the fixes work with any dashboard you can open in a browser.

## What you need

- **Something that runs a real browser.** A small computer behind the TV, such as a Raspberry Pi, a mini PC or an old laptop, is the dependable choice. A TV’s built-in browser can work, but many are slow, out of date, or can’t open a page when the TV turns on.
- **A full-screen browser that starts by itself.** Chrome and Chromium have a kiosk mode for this: start them with `--kiosk` and the address, and the page fills the screen with no bars. Set the computer to start the browser when it turns on, so a power cut fixes itself.
- **An address that shows the dashboard to a screen nobody signs in to.** This is the part most setups get wrong, and it is the first failure below.

## 1. It signs out

Sessions end. On a laptop you sign in again without thinking; on a TV there is no keyboard, and the dashboard stays on a sign-in page until someone notices.

Signing in to the TV as yourself is the wrong fix. Your whole account is then open on a shared device, and anyone with a keyboard can use it.

The right fix is an address made for viewing: it shows one dashboard, needs no sign-in, lets a viewer change nothing, and can be turned off when you no longer want it. If your dashboard tool has read-only links, use one. If you build your own, make the viewing page a separate, read-only route with a long random address.

That page must not carry your API keys either. A TV’s browser is a viewer’s browser like any other. [How to share a live dashboard without sharing your API keys](/blog/share-live-dashboard-without-api-keys) covers what a viewing page may be allowed to ask for.

## 2. The screen sleeps

Three things can turn the screen off, and you have to deal with each:

- **The computer’s power settings.** Set the display to never sleep.
- **The TV’s own timer.** Many TVs turn themselves off after some hours without a button press. Look for an eco or auto power-off setting.
- **The browser.** A page can ask the browser to keep the screen on, with the Screen Wake Lock API. It works only while the page is showing, so ask again whenever the page becomes visible:

```js
// Keep the screen on while this page is showing.
async function keepAwake() {
  try {
    await navigator.wakeLock.request('screen');
  } catch {
    // Refused, for example to save power. Try again when the page is shown.
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') keepAwake();
});
keepAwake();
```

Not every browser allows it, which is one more reason to fix the first two settings as well.

## 3. The page goes stale

A page that runs for weeks will meet every problem a page can have. The network drops for a minute. One widget throws an error and stops. Memory fills up slowly. None of these shows an error on the wall; the numbers just stop changing, which is worse, because people keep trusting them.

Three habits fix most of it:

- **Reload on a schedule.** A full reload every few hours clears whatever built up.
- **Reload when the network comes back.** The browser tells you when it does.
- **Restart a widget that failed**, on its own, without taking the others down.

```js
// Start fresh every six hours, and whenever the network returns.
setTimeout(() => location.reload(), 6 * 60 * 60 * 1000);
window.addEventListener('online', () => location.reload());
```

And show when each number was last updated. A small “2 minutes ago” on every widget makes a stale screen obvious from across the room.

## 4. Nobody can read it

A dashboard designed at a desk is read from arm’s length. A wall screen is read from the other side of the room, by people walking past.

- **Fit the screen.** Nobody scrolls a TV. Everything has to be visible at once.
- **Fewer, larger things.** Five big numbers get read. Thirty small ones don’t.
- **Check it from where people stand.** Open it on the TV and walk to the far desk. If you can’t read it there, it is too small.
- **One screen, one question.** “Is anything broken?” and “how are sales this week?” belong on different screens, or on the same screen at different times.

## How Dotpane does it

Dotpane’s TV mode is built on these four fixes:

- **No sign-in.** Add `?tv=1` to a [read-only link](/docs/read-only-links) and the canvas opens alone, with nothing to sign in to. Viewers of a link can’t change anything, and their panes can only repeat calls your own panes made, so your keys stay on Dotpane’s servers.
- **Awake.** TV mode asks the browser to keep the screen on, where the browser allows it.
- **Fresh.** A pane that stops is reloaded after a minute. The whole page reloads every six hours and when the network comes back.
- **Fitted.** The whole canvas is scaled down to fit the screen, and never scaled up, so a few large panes work best.

One thing to know: a link can only repeat calls your own panes made. Each view keeps those calls for another 7 days, so a screen that shows the link all day keeps working; one left off for more than a week needs you to open the canvas once.

There is no schedule for day and night screens and no protection against burn-in yet. If you need those, the computer’s own tools are the place to set them.

<aside class="fits" aria-labelledby="where-dotpane-fits">

## Where Dotpane fits

TV mode is on every plan from the canvas header, for a second monitor of your own. For a screen nobody signs in to, use a read-only link, on Pro and up.

[TV mode](/docs/tv-mode) · [Read-only links](/docs/read-only-links)

</aside>
