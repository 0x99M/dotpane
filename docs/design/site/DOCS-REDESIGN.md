# The docs page, the theme and touch (OQ-152)

A record of the design the owner approved on 2026-11-30 ("do the recommended") and what was built from it. The older boards in this folder are unchanged: `SiteDocs.dc.html` still holds the docs page's content as first drawn, and the light look of every other page is the one those boards describe.

The design was shown as a working prototype, not as boards: (a private design canvas) (private to the owner). The owner's reference for the docs was a developer documentation page in three columns; its structure was followed, in Dotpane's own look.

## The owner's decisions

1. The site stays light unless the visitor picks Dark or "Match my device".
2. The docs redesign is built as drawn, with search left out for a later step.
3. Hover effects and smooth scrolling on the whole site.
4. A dark theme for the site.

## The docs page

| Part | What it is |
| --- | --- |
| The bar | The docs' groups (Start, SDK, Reference) as links to each group's first page, the current one underlined in the accent. It stays at the top while the page scrolls. No search. |
| The side list | The pages of the current group, each with a small mark for its kind (a guide, a function, a reference). Under the current page, its own sections; the one being read is marked. |
| The text | The page's Markdown, unchanged. Tables are drawn as rows on a card: the name in mono, types as small chips, a tint and an accent edge under the pointer. Every section heading has a link to itself that shows on hover and on focus. |
| The code card | One code block of the page, kept in view beside the text: the first of the page's first section, or one before the first heading. A label says what it is written in; the copy button is beside it. A page whose samples come in later steps has no card. |
| Reading aids | A thin line at the top that fills as the page is read, and a "Back to top" pill. On docs pages and blog posts. |
| Previous and next | Two cards at the end that lift under the pointer. |

Widths: three columns down to 1240 px of page width; below that the code card is in the text where the Markdown has it; below 860 px the side list folds into "Docs menu" and the page's sections become a row of chips.

Different from the prototype, on purpose:

- **No tabs on the code card.** The prototype's second sample ("Errors") was written for the prototype. A real page has the samples its Markdown has, so the card holds one of them and the rest stay in the text.
- **The code is not moved in the HTML.** The card is the page's own `<pre>`, placed beside the text by CSS. Nothing is copied, so a screen reader meets the code once and a page without CSS or JavaScript reads in order.
- **The card leaves the column at 1240 px, not 1040 px.** With the side list beside it, the text would be under 300 px wide at 1040.
- **Rows are real tables.** The prototype drew them as blocks; the page keeps `<table>` so the columns keep their headers for a screen reader.

## The theme

Tokens are in `apps/site/src/styles/tokens.css`. Light values are the ones in `README.md`; the dark ones follow the app's dark palette where the role is the same.

| Role | Light | Dark |
| --- | --- | --- |
| Page / card / muted surface / stage | `#eceef1` / `#ffffff` / `#f1f3f5` / `#e3e6ea` | `#111316` / `#1a1d21` / `#24282d` / `#15181b` |
| Ink / secondary / muted | `#1a1c1f` / `#3d434d` / `#5b6270` | `#f2f3f5` / `#c9ced6` / `#a3a9b3` |
| Line / strong line | `#e4e7eb` / `#8d94a0` | `#2e3338` / `#6b727d` |
| The dark fill of buttons and chips | `#1a1c1f` with white text | `#343a41` with white text |
| Code | `#1a1c1f` | `#0c0e10` |
| Lime, and the text on it | `#c9f24d` / `#1a1c1f` | the same |
| Lime tint, and the text on it | `#e3f7a8` / `#2a3300` | `#2f3a12` / `#dff59a` |

Three kinds of token: surfaces, text and lines swap; what is dark in both themes stays (code, terminals, dark panels and the text on them); the accent and what is written on it stay. A lime card keeps dark text in the dark theme: inside it the text tokens are set back to their dark values (`.on-accent` in `global.css`, and the same lines in the few scoped rules that fill a card with lime).

The switch is a small button in the header (a sun, a moon or a screen, for the choice in force) that opens the three choices, and a row of the same three in the folded menu. On the narrowest phones (under 400 px) only the folded menu has it. The header's links now fold into the menu under 1020 px of page width (980 px before the switch joined the row).

Not themed: the payment pages, the link preview card, `logo.png`, the tab icon, the pictures of Gallery panes (a thin edge on a dark page), the wall window, Clipmer's mark.

## Touch and scrolling

- A link to a place on the same page glides there and stops clear of the top edge (clear of the bar on a docs page).
- Buttons rise 2 px under the pointer with a soft shadow, and press in to 98 %.
- A link in the running text of the docs, a post or a policy fills with the accent under the pointer. In the docs it is underlined in the accent at rest.
- Rows of the side list slide in 4 px; table rows tint; the cards that are links lift (as the Gallery's, the pricing page's and the blog's already did).
- All of it is CSS, so it works on the pages that ship no script of their own, and none of it happens under reduced motion.

## Left for later

- Search (the owner's decision). The prototype's box was a list of pages and headings made at build time and searched in the browser.
