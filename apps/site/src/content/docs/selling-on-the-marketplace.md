---
title: 'Sell your panes on the Marketplace — Dotpane Docs'
description: 'On Ultra: a seller profile, publishing a pane under your license, keys for your store or its Gumroad and Lemon Squeezy keys, updates, stats.'
date: 2026-11-17
updated: 2026-11-24
heading: Selling on the Marketplace
group: Start
order: 12
related:
  - /docs/buying-from-the-marketplace
  - /docs/limits
  - /pricing
---

The Marketplace is where developers offer panes they made, free or paid. Selling there is part of the Ultra plan. You sell on your own store, such as Gumroad, Lemon Squeezy or Patreon, and keep every sale: Dotpane takes no part in the payment, the receipt or a refund. Buyers get the pane with its source, under the license you choose.

Everything below is in **Seller studio**, in the app’s sidebar. Its first tab, **Listings**, opens with **How selling works**: the four steps below, ticked as you do them.

## Set up your profile

Open **Seller studio**, then **Profile**, and fill in:

1. **Name shown.** Up to 60 characters.
2. **Handle.** Your public address, `app.dotpane.com/u/<handle>`: 3 to 30 lowercase letters, digits and dashes. Each handle belongs to one seller. Handles that read as Dotpane's own, or as a role such as `support` or `admin`, are reserved.
3. **Your store’s link.** It must start with `https://`. Buyers see where it goes before they leave Dotpane.
4. **About you.** A sentence or two about you and your panes.

Beside the form, **What buyers see** shows your page as you type. Your profile page lists your live panes and shows the **Get panes** button. You need a profile before you can publish.

## Publish a pane

Choose **New listing**. The form has three steps, with the pane’s Marketplace card beside them as buyers will see it:

1. **About.** Pick one of your panes: Dotpane copies its latest saved version into the listing when you publish, so changes you make later don’t reach buyers until you publish again. A pane needs a saved version first. Then a name, one line, a description and up to 8 tags.
2. **Price.** **Free**: anyone adds it in one click. **Paid, with a key**: you sell it on your store and buyers redeem a key. Add a link to the pane on your store, or leave it empty to use your profile’s link.
3. **License.** **Personal use**: buyers use and change it on their own canvases, and don’t share, resell or re-publish the code. **Commercial use**: also in work for their clients, with no reselling or re-publishing. **Your own terms**: you write the text. Buyers see it and must accept it before the pane is added.

**Save draft**, then choose **Publish** on the listing. The dialog runs your pane at three sizes, in your own browser, and takes a picture of each when you press **Publish**: wait until the pane looks right. Those pictures are what buyers see on the Marketplace; parts your pane marks private are covered. A pane that needs a key shows its data only if the editor’s **Test values** have one.

Before a pane goes live, Dotpane checks that:Then **Publish**. Before a pane goes live, Dotpane checks that:

- it is your own pane. A copy of a Gallery pane, or of another seller’s pane, can’t be published;
- no other seller already published exactly the same code;
- its manifest is valid. The listing shows the hosts it calls and the keys it needs, from the manifest. On a buyer’s canvas the pane’s API calls and its pictures go to those hosts only, so list the host of every picture your pane shows: [network](/docs/manifest#network) has the rule.

On a buyer’s canvas your pane runs as code someone else wrote, with stricter rules than your own canvases:

- no `<script>` in `index.html` and no event handler attributes such as `onclick="…"`; add handlers in `component.js`;
- no scripts from other sites, such as a CDN. Put a library in `component.js`, or load Dotpane’s copy of Chart.js from `/vendor/chart.js@4.6.1/chart.umd.min.js`, as the Chart template does;
- no `import` or `export` in `component.js`. Top-level `await` works;
- no WebRTC.

**Dotpane reviews each version before buyers see it.** A new listing appears on the Marketplace, and an update is offered to buyers, once Dotpane has looked at it; until then the listing says which version is waiting for review, and buyers keep the version they have. Dotpane sees the pictures with the code and approves the two together; they change only with a new version.

You can have up to 25 listings, published or draft.

## Keys for your store

A paid pane is opened with a license key. Open **License keys** (or choose **Make keys** on a live paid listing) and choose:

- **Which panes**: one pane, or several for a bundle (up to 10 panes in one key).
- **How many keys**: up to 500 at once.
- **Accounts each key works for**: 1 for one buyer, or 2, 3, 5 or 10 for a team license.
- **Keys stop working**: never, or after 30 days, 90 days or a year. A key that stops suits a subscription or a trial: after that date it no longer adds the pane and the buyer’s copy stops getting updates.

A sentence says what will be made; then **Make keys**. The keys look like `DP-7KQ4-MX2P-9RTB-H3CW` and are shown in full this once: **Download .csv** or **Copy all**, and paste them into your store’s license-key list (Gumroad, Lemon Squeezy and Patreon all take a list). Dotpane keeps only a fingerprint of each key and its first letters, so it can’t show you a key again.

**Your keys** lists each key’s first letters, the panes it opens, how many accounts used it and when it stops working; filter to keys not used, used or revoked, or search. After a refund, **Revoke** the key: it no longer adds the pane anywhere, and copies made with it stop getting updates.

## Or use your store’s own keys

If you sell on Gumroad or Lemon Squeezy, you can skip Dotpane’s keys. Put your store’s product id on the listing, under **Selling on Gumroad or Lemon Squeezy?** in its Price step. A buyer then enters the key your store sent them on the pane’s page, and Dotpane asks your store whether it is a paid, not refunded purchase of that product. One store key works for one Dotpane account. Dotpane keeps only a fingerprint of it.

## Updates

When you improve a pane, save a new version of it. Its listing then offers **Publish version 2** (and so on): the dialog takes new pictures, says whether what the pane reaches changed, and takes a short note on what’s new. Buyers see the new version on the pane’s page and in **My panes**, and add it with **Update**. It arrives as the next version of their copy, and their earlier versions stay in its history.

## Stats

**Listings** shows four numbers (your panes on the Marketplace, keys redeemed this month, copies in use on buyers’ canvases, and free adds) and, for each listing, how many buyers or adds it has, how many copies are in use and how many are still on an older version.

## Remove a listing

Choose **Remove…** in a listing’s “…” menu. It leaves the Marketplace and your profile, and its keys stop adding it. Buyers keep their copies.

## If you leave Ultra

Your listings stay published and your keys keep working. You can’t publish, update or make keys until you are on Ultra again.

## The rules

You publish only panes you have the right to sell, with no malware and nothing that misleads buyers. The license you choose binds you and your buyers. Sales, payments, refunds and taxes are between you and your buyer, on your store. Anyone with an account can report a pane, and Dotpane may remove listings and stop accounts from selling when they break the rules. A seller who is stopped can’t use the studio, and their listings leave the Marketplace. The details are in the [Terms](/terms).
