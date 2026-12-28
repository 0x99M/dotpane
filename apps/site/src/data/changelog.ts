// /changelog (SITE-P16): real releases only, newest first (SITE-13). The design's entries in
// SiteChangelog.dc.html are samples and are not published. Add an entry when a release reaches
// production users; until there is one, a live build stops (src/pages/changelog/[...path].astro).

export type ChangeKind = 'Added' | 'Changed' | 'Fixed';

export interface Release {
  /** The release day as YYYY.MM.DD; a second release that day adds .2, .3 (owner, 2026-11-16). */
  version: string;
  /** YYYY-MM-DD, the day it reached production. */
  date: string;
  title: string;
  text: string;
  items: { kind: ChangeKind; text: string }[];
}

export const RELEASES: Release[] = [
  {
    version: '2026.12.06.2',
    date: '2026-12-06',
    title: 'Gallery panes on a young wall',
    text: 'Until 20 panes are public, the wall’s free places show live Gallery panes, so the public canvas has something to try from the first visit.',
    items: [
      {
        kind: 'Added',
        text: 'While fewer than 20 panes are public, the wall shows Dotpane’s Gallery panes after the public ones, until it holds a dozen: games, tools and things to look at, each marked “From the Gallery” with a link to its page.',
      },
      {
        kind: 'Changed',
        text: 'One free place still says “Your pane here” and takes you to your public pane. Gallery panes are not counted, listed or in the picture, and they leave the wall once 20 panes are public.',
      },
    ],
  },
  {
    version: '2026.12.06',
    date: '2026-12-06',
    title: 'Every public pane on the wall',
    text: 'The public canvas now shows every public pane, laid out as wide as your screen, instead of a 12 by 6 selection drawn each day.',
    items: [
      {
        kind: 'Changed',
        text: 'Every public pane is on the wall, in a new random order each day that is the same for everyone. Every pane has the same chance at the top, whatever its plan.',
      },
      {
        kind: 'Changed',
        text: 'The wall is as wide as the screen: as many cells across as fit, each pane at its own size. On a phone, a pane wider than the screen is drawn at the screen’s width with its shape kept.',
      },
      {
        kind: 'Added',
        text: 'The wall loads more as you scroll, and only the panes near the screen run, so a long wall stays quick.',
      },
      {
        kind: 'Changed',
        text: 'A pane approved during the day is on the wall at once, instead of from the next day.',
      },
      {
        kind: 'Changed',
        text: 'The first 24 panes of the day’s order are its first rows: they are what Save a picture shows, and what dotpane.com will show once enough panes are public.',
      },
    ],
  },
  {
    version: '2026.12.03',
    date: '2026-12-03',
    title: 'Extended views',
    text: 'A pane can now have a larger view of itself that opens right on the canvas, for a closer look, and closes again when you are done.',
    items: [
      {
        kind: 'Added',
        text: 'Extended views. A pane whose manifest names an extended size (size.extended) opens larger in place, over its neighbours, which do not move. It is the same running pane, so nothing loads again, and its code is told through dash.onResize.',
      },
      {
        kind: 'Added',
        text: 'It opens when the pointer rests on the pane, or from a button in the pane’s corner, by click, tap or keyboard. A pin keeps it open, and a pinned pane can be moved by its six dots or the arrow keys. Esc closes it.',
      },
      {
        kind: 'Added',
        text: 'Canvas settings has Extended views: on hover, from a button, or off. Each pane with an extended view also has its own switch in its options. Read-only links and canvases shared with people follow what the owner set.',
      },
      {
        kind: 'Changed',
        text: 'The public canvas with no panes on it yet shows the wall waiting, with the sizes a pane can have and the three steps to get one onto it.',
      },
      {
        kind: 'Fixed',
        text: 'On this site, the Light and Dark menu opened underneath the docs bar. It opens above it now.',
      },
    ],
  },
  {
    version: '2026.12.01',
    date: '2026-12-01',
    title: 'The public canvas, and light and dark',
    text: 'Every account now has one pane on a wall that anyone can open, to show what it makes; a new wall is drawn from them every day. The app and this site can be light or dark.',
    items: [
      {
        kind: 'Added',
        text: 'The public canvas, at app.dotpane.com/wall, open to anyone with or without an account: today’s wall of panes, every public pane listed under it, a search and categories.',
      },
      {
        kind: 'Added',
        text: 'On dotpane.com, Public canvas in the menu. Once enough panes are public, the landing page shows the day’s wall under its headline.',
      },
      {
        kind: 'Added',
        text: 'Your public pane, under Public canvas in the side menu: one of your own panes, in HTML, CSS and JS only, with a name, a line, one link and up to three categories. Its size follows your plan: 2 × 2 cells on Free, 4 × 2 on Pro, 4 × 4 on Max and 6 × 4 on Ultra.',
      },
      {
        kind: 'Added',
        text: 'Every public pane is looked at by Dotpane before anyone else sees it, and you get an email with the answer. Your page shows how often your pane was shown, opened and its link followed over the last seven days.',
      },
      {
        kind: 'Added',
        text: 'A picture of today’s wall, made in your browser. On a day your pane is on the wall, also with your pane sharp and the others blurred.',
      },
      {
        kind: 'Added',
        text: 'Light and dark, in the app and on this site: Light, Dark, or Match my device. Light stays the default, your choice is kept in your browser, and panes that use the app’s colours follow it.',
      },
      {
        kind: 'Changed',
        text: 'An empty canvas now offers three ways to start and four panes that need no key, each added in one click.',
      },
      {
        kind: 'Changed',
        text: 'Dropdowns in the app are drawn in the app’s own look and work from the keyboard as before.',
      },
      {
        kind: 'Changed',
        text: 'The docs have a new layout: the page’s sections beside the text, and its first code sample in view as you read.',
      },
      {
        kind: 'Changed',
        text: 'On other plans, the Seller studio shows a sample of itself, with what Ultra costs.',
      },
      {
        kind: 'Fixed',
        text: 'The field for a new key in a pane’s dialog was grey on grey and could not be seen. It is a white field now, in view when it opens.',
      },
    ],
  },
  {
    version: '2026.11.28',
    date: '2026-11-28',
    title: 'Google panes: Search Console, Play Console and more',
    text: 'Panes can now read Google’s private APIs with a service account’s key file. The file stays on Dotpane’s server; Google gets a token made from it that lasts an hour and can only read.',
    items: [
      {
        kind: 'Added',
        text: 'Google service accounts as keys: store the account’s JSON key file and write {{google:SLOT:scope}} in a header. Dotpane signs a request on the server and puts in a read-only token for Search Console, Play Console’s vitals and reports, Analytics, Sheets, Docs, Drive, Calendar, Forms, BigQuery, Cloud Monitoring, Cloud Logging or Compute Engine. The key file itself is never sent anywhere.',
      },
      {
        kind: 'Added',
        text: 'Two Gallery panes for Google Search: Search Console clicks (clicks, impressions, click rate and position, a daily chart, the top queries or pages) and, on Max, Search Console explorer (the numbers against the period before, and a table of queries, pages, countries or devices).',
      },
      {
        kind: 'Added',
        text: 'Two Gallery panes for Android apps: Play app health (the crash rate and the not-responding rate from Play’s vitals, with a 14-day chart) and, on Max, Play app health by version.',
      },
    ],
  },
  {
    version: '2026.11.27.2',
    date: '2026-11-27',
    title: 'A dashboard without a top bar',
    text: 'On a computer, a dashboard’s panes now start at the top of the screen. Its name, Edit, Share and TV mode moved into the side menu.',
    items: [
      {
        kind: 'Changed',
        text: 'A dashboard has no bar across the top on a computer. Its name and its actions are in the side menu, under “This canvas”: Edit, Share and TV mode, and while editing, Add pane and Canvas settings. With the side menu collapsed they are icons. Boards, and every canvas on a phone, keep their bar.',
      },
    ],
  },
  {
    version: '2026.11.27',
    date: '2026-11-27',
    title: 'Dotpane is open, and Free writes its own panes',
    text: 'Anyone can sign up now, with an email address and no card. The Free plan writes its own panes, and its API calls with a key are counted once instead of by the month.',
    items: [
      {
        kind: 'Added',
        text: 'Sign-up is open: an email address is all it takes. An invitation is no longer needed.',
      },
      {
        kind: 'Changed',
        text: 'Free writes its own panes, with New pane, the editor and the templates: up to six panes, counting those from the Gallery.',
      },
      {
        kind: 'Changed',
        text: 'On Free, API calls made with one of your keys are counted once: 10,000 for the account, where it was 3,000 a month. When they are used up, panes that use a key stop and say why, and panes that need no key keep running.',
      },
      {
        kind: 'Changed',
        text: 'A pane you wrote on a paid plan stays yours to change if the plan ends.',
      },
      {
        kind: 'Changed',
        text: 'My panes with no panes yet shows the three ways a pane gets there: from the Gallery, written by you, or bought with a key.',
      },
      {
        kind: 'Changed',
        text: 'The Marketplace with nothing listed says what it is, points to the Gallery meanwhile, and shows how buying a pane works.',
      },
      {
        kind: 'Changed',
        text: 'After “Email me a link”, the sign-in page says to look in Junk or Spam if the email is not there in a minute.',
      },
      {
        kind: 'Fixed',
        text: 'The sign-in and sharing emails keep their look in a mail app’s dark mode: the button stays lime and the logo stays whole.',
      },
    ],
  },
  {
    version: '2026.11.26',
    date: '2026-11-26',
    title: 'Every dialog redrawn, and columns counted from 1',
    text: 'Every dialog in the app now has one frame: a title row that says what it is about, and buttons that stay in view. A new account makes its first canvas on the page.',
    items: [
      {
        kind: 'Changed',
        text: 'Every dialog has a title row with a picture of the pane or key it is about, where there is one, and its buttons in a bar that stays in view however tall the dialog is.',
      },
      {
        kind: 'Changed',
        text: 'Editing a dashboard: click a pane and its tools come to it, with three quick sizes, Duplicate, Options and Remove, and a handle on every side. The arrow keys move it and Shift with the arrows changes its size. A pane you move shows where it will land and which edges it lines up with. A pane’s options now open from its tools or on a double click.',
      },
      {
        kind: 'Changed',
        text: 'Add pane shows panes as cards with their pictures. Each place to look says how many panes it holds that your plan can add, and a list that also shows Max panes says how many of them there are.',
      },
      {
        kind: 'Changed',
        text: 'The Gallery’s topics are a short list chosen by hand, starting with Productivity, DevOps, Finance, Games, Science and Home, in place of its most used tags.',
      },
      {
        kind: 'Changed',
        text: 'In a pane’s options, its size and place have a − and a + each, and columns and rows are counted from 1: the first column is Column 1, where it was Column 0. If you typed these numbers before, add one.',
      },
      {
        kind: 'Changed',
        text: '“Add a key” lists the services with the Gallery panes each key runs, before you paste anything.',
      },
      {
        kind: 'Changed',
        text: '“Run the new version?” shows first what the new version adds, such as a new address your keys would go to, with a link to read it in the editor.',
      },
      {
        kind: 'Changed',
        text: 'A new account makes its first canvas on the page, beside a sample of a dashboard or a board.',
      },
      {
        kind: 'Fixed',
        text: 'The app has its icon in the browser tab, the same one as this site’s.',
      },
      {
        kind: 'Fixed',
        text: 'Claude Code can sign in when the Dotpane server is added under the name “dotpane”, as the app tells you to add it.',
      },
    ],
  },
  {
    version: '2026.11.25',
    date: '2026-11-25',
    title: 'A new look, and sign-in with a code',
    text: 'Every screen of the app was redrawn, and the sign-in email carries a 6-digit code as well as its link.',
    items: [
      {
        kind: 'Added',
        text: 'Sign in with a code. The sign-in email carries a 6-digit code under its button, and the sign-in page takes it. The link and the code are one: using either uses both up, and both last 15 minutes.',
      },
      {
        kind: 'Added',
        text: 'Pictures of panes in the app: the Gallery’s, and the Marketplace’s, taken in the seller’s browser when a version is published and reviewed with it.',
      },
      {
        kind: 'Changed',
        text: 'Every screen of the app has a new design.',
      },
      {
        kind: 'Changed',
        text: 'The app says “key” where it said “secret”. Pane code keeps {{secrets.NAME}}, and a Marketplace key is still a license key.',
      },
      {
        kind: 'Changed',
        text: 'Panes have no name bar. While you edit a canvas, a click on a pane opens its options.',
      },
      {
        kind: 'Changed',
        text: 'Account is now Settings, in sections, and Groups moved into it.',
      },
    ],
  },
  {
    version: '2026.11.20',
    date: '2026-11-20',
    title: 'Share a canvas with people and groups',
    text: 'On Max and Ultra you can now share a canvas with particular people and saved groups, read-only. For every share and every read-only link you choose whose keys the panes use: yours, or each viewer’s own.',
    items: [
      {
        kind: 'Added',
        text: 'Sharing with people, on Max and Ultra. From Share, then People, share a canvas read-only with single addresses and saved groups. Each person gets one email and finds the canvas under Shared with you, on any plan, Free included.',
      },
      {
        kind: 'Added',
        text: 'Groups, in Account. Max saves 5 groups of up to 25 people, Ultra 20 groups of up to 100. Changing a group changes every canvas shared with it.',
      },
      {
        kind: 'Added',
        text: 'A choice of keys for every share and every read-only link. On your keys, viewers’ panes can only repeat calls your own panes made, and the calls count as yours. On each viewer’s own keys, they add their keys, approve the hosts the panes call, and use their own plan’s limits; their panes can only read.',
      },
      {
        kind: 'Changed',
        text: 'Alerts stay in Dotpane: they are kept under Alerts in Account and shown as browser notifications, and are no longer emailed. To reach a phone or a team, a pane posts to your own ntfy, Slack or Discord with your key, and AI agents have a template for it.',
      },
      {
        kind: 'Changed',
        text: 'On a board, a pinch or Ctrl + scroll zooms the board over a running pane too.',
      },
      {
        kind: 'Fixed',
        text: 'Panes in a tab opened before a release keep loading while the release switches over.',
      },
    ],
  },
  {
    version: '2026.11.19',
    date: '2026-11-19',
    title: 'Read-only links, TV mode and alerts',
    text: 'Show a canvas live to anyone with a read-only link, put it on a TV, and let a pane tell you when something needs your attention.',
    items: [
      {
        kind: 'Added',
        text: 'Read-only links, on Pro and up. From Share, then Link, make a link that shows a canvas live to anyone, with no sign-in. Viewers can’t change anything, their panes can only repeat calls your own panes made, and your keys stay on Dotpane’s servers. Make a new link or turn it off at any time.',
      },
      {
        kind: 'Added',
        text: 'TV mode, on every plan: a canvas alone on a TV or a second screen, fitted to the screen and kept awake. A stopped pane reloads after a minute and the page every six hours. From a read-only link it needs no sign-in.',
      },
      {
        kind: 'Added',
        text: 'Alerts from panes. A pane can call dash.alert when a value crosses a limit. The alert is kept under Alerts in Account, emailed to you, and shown as a browser notification if you allow them.',
      },
      {
        kind: 'Added',
        text: 'Pane templates for AI agents, on Max: seven small, complete panes an agent reads and starts from, among them one number, a sortable table, a line chart and an API with your key.',
      },
      {
        kind: 'Added',
        text: 'Basic sign-in for APIs such as Jira Cloud: {{basic:USER:PASSWORD}} in a header joins two keys on the server. The Gallery has a My Jira issues pane that uses it, with a Jira board as its Max version.',
      },
      {
        kind: 'Changed',
        text: 'Signing in brings you back to the page that asked for it.',
      },
    ],
  },
  {
    version: '2026.11.18',
    date: '2026-11-18',
    title: 'Boards, pictures, invites and 200 more Gallery panes',
    text: 'A canvas can now be an endless board. You can share a picture of what you built, invite friends for free months, and choose from 200 more Gallery panes.',
    items: [
      {
        kind: 'Added',
        text: 'Boards. A canvas can be an endless dotted board instead of a dashboard: put panes anywhere, group them in named, coloured sections, zoom from 10% to 200%, and choose several panes to move or line up. Panes you can’t see rest and make no calls.',
      },
      {
        kind: 'Added',
        text: 'Share a picture. From Share, make a PNG of a canvas or of one pane, in three shapes and four backgrounds. It is made in your browser and stays on your device, and private values are blurred. On Free it carries a small Dotpane mark.',
      },
      {
        kind: 'Added',
        text: 'Invite friends. Every account has an invite link. For every three people who join through it and stay on a paid plan for a month, you get a month free, up to 12 a year.',
      },
      {
        kind: 'Added',
        text: '200 more Gallery panes, each with a Max version, for 417 in all: observability, cloud and code hosts, work trackers, CRM and forms, banking and markets, sports, science, transit and travel, fitness and food, learning, home logs and classic games.',
      },
      {
        kind: 'Added',
        text: 'The Gallery is public at dotpane.com/gallery: a page for every pane, with a picture of it, what it needs and the steps to set it up.',
      },
      {
        kind: 'Added',
        text: 'Each Gallery pane says which service it depends on: your own account with that service, or a free public one that can limit, change or stop.',
      },
      {
        kind: 'Changed',
        text: 'A call that needs no key goes straight from your browser when the API allows it, and doesn’t count as an API call. When Dotpane makes such a call, everyone asking for the same thing shares one answer, and the last good answer is used while the API is down.',
      },
      {
        kind: 'Fixed',
        text: 'Forms inside a pane fire their submit event.',
      },
    ],
  },
  {
    version: '2026.11.17',
    date: '2026-11-17',
    title: 'A Free plan, Ultra and the Marketplace',
    text: 'Dotpane now has a Free plan instead of a trial, more room on Max, and Ultra: sell the panes you make on the new Marketplace and keep every sale.',
    items: [
      {
        kind: 'Added',
        text: 'The Free plan, in place of the 14-day trial: Gallery panes on one canvas, with their settings, 3,000 API calls a month and no card. Making your own panes is on the paid plans.',
      },
      {
        kind: 'Added',
        text: 'Ultra, $39 a month or $390 a year: everything in Max with about twice the room, and selling on the Marketplace, with a public seller profile, license keys for your own store or your Gumroad and Lemon Squeezy keys, updates for buyers and stats. Every sale is yours.',
      },
      {
        kind: 'Added',
        text: 'The Marketplace. On any plan, add free panes other developers made, or redeem a key for a paid one. You get the source, under the seller’s license.',
      },
      {
        kind: 'Added',
        text: 'Agents can connect with a sign-in instead of a pasted token: clients that support MCP’s OAuth sign-in need only the server address, and you choose read only or read and build on Dotpane’s consent page.',
      },
      {
        kind: 'Added',
        text: 'dash.openLink. A pane opens a link through Dotpane’s own dialog, which shows the address before anything opens.',
      },
      {
        kind: 'Changed',
        text: 'Max has more room than Pro: 50 canvases, 300 panes, 100 keys and 300,000 API calls a month.',
      },
      {
        kind: 'Changed',
        text: 'Answers served from the cache no longer count as API calls, on any plan.',
      },
    ],
  },
  {
    version: '2026.11.16',
    date: '2026-11-16',
    title: 'AI agents, pane files and 99 more Gallery panes',
    text: 'Max users can now let their own AI agent build canvases through an MCP server, move panes in and out as files, and choose from 99 more Gallery panes, with a Max version of every pane.',
    items: [
      {
        kind: 'Added',
        text: 'AI agents (MCP), on Max. Make an access token in Account, connect Claude Code, Cursor, VS Code or another client that sends it, and the agent can read your canvases and panes, write and check new panes, and place them. It never sees a key’s value, can’t choose keys for panes or delete anything, and every call is in your activity log.',
      },
      {
        kind: 'Added',
        text: 'Export and import, on Max. Export one or more panes from My panes into a single file, and import such a file: every pane in it or none, each shown with the hosts it can reach first.',
      },
      {
        kind: 'Added',
        text: '99 more Gallery panes, each with a Max version: developer tools, cloud and ops, sales and support, productivity, money, world data, media, browser-only tools, home planners and small games.',
      },
      {
        kind: 'Added',
        text: 'Max versions of the Gallery’s first eight panes, so every Gallery pane now has one.',
      },
      {
        kind: 'Changed',
        text: 'Deleting your account also clears the counters behind AI agents’ rate limits.',
      },
    ],
  },
];

/** Problems with a release list: order, dates, duplicate versions, empty entries. */
export function checkReleases(releases: readonly Release[], today: string): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  releases.forEach((r, i) => {
    if (seen.has(r.version)) problems.push(`${r.version}: duplicate version`);
    seen.add(r.version);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || Number.isNaN(Date.parse(r.date)))
      problems.push(`${r.version}: date must be YYYY-MM-DD`);
    if (r.date > today) problems.push(`${r.version}: dated in the future`);
    const previous = releases[i - 1];
    if (previous !== undefined && r.date > previous.date)
      problems.push(`${r.version}: not newest first`);
    if (r.title.trim() === '' || r.text.trim() === '') problems.push(`${r.version}: empty text`);
    if (r.items.length === 0) problems.push(`${r.version}: no items`);
  });
  return problems;
}
