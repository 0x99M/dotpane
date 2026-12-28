# App design sources

These files are the design of the signed-in app (`apps/web`), the "Glow" direction the owner chose over Quiet Grid, Console and Sheet. They are a design, not app code: nothing here is built, linted or shipped. The files are read the same way as the site's; see `docs/design/site/README.md` §Reading a file.

Live view of the same files: (a private design canvas) (private to the owner; tab "Glow flows").

The `Share*` and `Invite` boards (2026-11-18) live in their own canvas, "Share & grow": (a private design canvas) (private to the owner).

Applied to the app on 2026-11-14 (OQ-82). The restyle changes colour, type, shape and spacing only: every label, role and reading order in the built app stays as it was, because the browser and accessibility tests check exact text. Where a board and the app differ in structure, the app wins (OQ-82 lists the three places).

## Files

| File | What it is |
| --- | --- |
| `AppSpec` | Hand-off sheet: each `apps/web/src/styles/tokens.css` value before and after, the shared components in all variants, and the changes tokens alone can't make. Start here |
| `AppDialogs` | Every confirmation dialog, the canvas settings dialog, the pane and account menus, toasts, the layout-conflict banner and field errors |
| `Canvas` | A canvas in View mode, with the Edit mode handle and the pane settings panel. Imports the `Pane*` examples from `../site/` |
| `CanvasEmpty` | An empty canvas and the Add pane dialog |
| `CanvasPhone` | The canvas under 768px: one column in reading order, the menu |
| `PaneStates` | The five pane states: loading, no version, couldn't load, needs a secret, stopped |
| `Panes` | My panes, and the New pane dialog |
| `Editor` | The pane editor: file tabs, console, preview sizes, preview secrets and props; tweaks for saved, problems and save failed |
| `Secrets` | Secrets list and the Add secret dialog |
| `Usage` | This month's proxy calls and the recent calls table |
| `Account` | Account page: email, session, GitHub, delete |
| `SignIn` | Sign in: form, link sent, invite needed |
| `Home` | First run: no canvases yet, New canvas dialog. Replaced on 2026-11-25 by `revamp/FirstRun` (OQ-119) |
| `NotFound` | Page not found and page error |
| `ShareDialog` | Share a canvas or a pane as a picture (FR-16, OQ-100): shape, background, panes, blur, the mark; the Post tab with the invite link. Interactive |
| `ShareSnapshot` | The picture the dialog makes: imported by the share boards, with props for shape, background, blur and the mark |
| `ShareEntryPoints` | Where sharing starts: Share in the canvas header, a pane's share button and menu, the one-time tip |
| `SharePhone` | The share sheet on a phone, handing the picture to the device's share menu |
| `Invite` | Account › Invite friends: the link, counts, how it works, the people invited |

## Rules carried into the code

- Lime (`--color-accent`) is a fill only: 1.3:1 on white, so never text. Links and the selected nav row are ink and bold.
- Muted text is `#5b6270`: 6.1:1 on white, 5.3:1 on the page grey.
- Fonts are Manrope and JetBrains Mono from `@fontsource`, bundled into the app. The app's CSP allows fonts from its own origin only.
- Cards have no border; rows inside a card are divided by `--color-border`.
