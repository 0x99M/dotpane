# Site design sources

These files are the design of the public site (`docs/SITE.md`). They are a design, not app code: nothing here is built, linted or shipped.

Live view of the same files: (a private design canvas) (private to the owner; tabs "Landing page" and "Site pages").

## Reading a file

Each `*.dc.html` file is one board.

- The markup between `<x-dc>` and `</x-dc>` is the page. Styles are inline, so every size, colour and radius is on the element it applies to.
- `<helmet>` holds the fonts and the few rules that cannot be inline: keyframes and the container queries that make the layout responsive.
- `{{name}}` is a value returned by `renderVals()` in the script at the bottom. All real copy that is data (plan rows, FAQ, legal text, docs tables) lives there.
- `<sc-for list="{{rows}}" as="r">` repeats its content; `<sc-if value="{{flag}}">` shows it conditionally.
- `<dc-import name="SiteNav" current="pricing">` places another file's board and passes it a prop.
- `href="SitePricing.dc.html"` links one board to another. In the built site these become the addresses in `docs/SITE.md` §2.
- `canvas.json` is the index of boards with their sizes. Board heights are estimates.

## Files

| File | What it is |
| --- | --- |
| `Landing` | Home page. Imports `SiteNav`, `LandingDemo`, `LandingStudio`, eight `Pane*` examples, `LandingProxy`, `SiteFooter` |
| `LandingDemo` | The animated canvas demo under the hero: a scripted pointer adds, arranges and uses panes; visitors can take over |
| `LandingStudio` | Live code-and-preview section |
| `LandingProxy` | "Follow one API call" walkthrough |
| `Pane*` | Eight small example panes used on the home page and the examples pages |
| `SiteNav`, `SiteFooter` | Shared header and footer |
| `SitePricing`, `SiteSecurity`, `SiteDocs`, `SiteBlog`, `SitePost`, `SiteContact`, `Site404` | One page each |
| `DOCS-REDESIGN.md` | A record, not a board: the docs page in three columns, the dark theme and the site's hover and scrolling, as approved on 2026-11-30 (OQ-152). `SiteDocs` keeps the docs page's content |
| `SiteLegal` | One layout for the four policies; `SiteTerms`, `SitePrivacy`, `SiteRefund`, `SiteAup` are it with a different `doc` |
| `SiteGallery`, `SitePane`, `SiteChangelog`, `SiteCheckout`, `SiteThanks` | Held back until the app opens |
| `SitePricingCards` | The pricing page's plan cards (owner, 2026-11-18): four light cards of equal weight whose rows line up (subgrid), each paid plan listing what it adds to the one before. They replace the cards in `SitePricing`; the rest of that board stands. A Tweaks switch shows the `live` buttons. |
| `LandingGallery`, `SiteGalleryIndex`, `SiteGalleryPane` | The public Gallery (owner, 2026-11-18, OQ-99): the home page's Gallery section, `/gallery` and a pane's page. Pictures are the site's own, from `apps/site/public/gallery/`. The built pages differ in small ways: the home page's chips and tabs and the pane page's version tab are radio buttons with CSS; `/gallery` has a Home and life and a Tools category, no Max chip (every pane has its Max version on its page), and shows the host a pane reaches instead of the service's name; the pane page's Max box is the Max version's own summary. |
| `OgNight`, `OgWall`, `OgTabs`, `OgFeed` | The link preview card, 1200×630 (OQ-133). `OgNight` is the one built: `apps/site/public/og-2.png` is this board rendered at its own size. `OgWall` and `OgTabs` were not chosen. `OgFeed` shows all three at feed size beside the card they replaced |
| `SiteSpec` | Hand-off board: pages, colours, type, build rules |
| `*Phone`, `LandingTablet` | The same page at 390 px or 820 px |

## Tokens

| | |
| --- | --- |
| Page / card / dark card | `#eceef1` / `#ffffff` / `#26292e` |
| Ink / body / secondary / muted | `#1a1c1f` / `#24272c` / `#3d434d` / `#5b6270` |
| Lime / lime tint / violet / blue / grid dot | `#c9f24d` / `#e3f7a8` / `#b79cff` / `#6d9bff` / `#aab0ba` |
| Type | Manrope 500–800; JetBrains Mono 400–500 for code |
| Page title | 800, `clamp(36px, 5.6cqi, 68px)`, tracking −0.05em, line height 1.02 |
| Section title | 800, `clamp(24px, 3.2cqi, 36px)`, tracking −0.03em |
| Body | 16px/1.5; articles 18px/1.65; legal 16px/1.6 |
| Radius | 36px sections, 28–32px cards, 20–24px small cards and code, 999px buttons |
| Shadow | `0 10px 30px rgba(20,24,32,.05)` cards; `0 6px 20px rgba(20,24,32,.04)` small cards |
| Width | 1200px maximum, 24px gutters, 16px under 560px |
| Breakpoints (page width) | 560px phone; 780–860px side navigation folds; 980–1040px the "on this page" rail hides |

## What has and has not been checked

- Each file's script was run outside a browser and returns its values without error; every import and link points at a file that exists.
- No board has been checked in a rendered browser by the author of these files. Expect layout fixes while building, most likely in `LandingDemo`, whose pointer positions are calculated rather than measured.
