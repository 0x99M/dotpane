// A few sentences on a Gallery pane's own page about the service it calls (owner, 2026-12-08, OQ-165):
// text only that page has, so the pages are more than one template. Every fact is from the
// service's own documentation or the pane's code, with the page and the day it was read. A
// change to an entry's text moves its `updated`, the page's sitemap lastmod (SITE-05).

export interface PaneAbout {
  /** YYYY-MM-DD: the day this text last changed. */
  updated: string;
  heading: string;
  paragraphs: readonly string[];
  /** The service's pages the facts come from. */
  sources: readonly { label: string; href: string; read: string }[];
}

export const GALLERY_ABOUT: Readonly<Record<string, PaneAbout>> = {
  'slack-channel': {
    updated: '2026-12-08',
    heading: 'About the Slack API calls',
    paragraphs: [
      'The pane uses three methods of Slack’s Web API: conversations.list to find the channel, conversations.history for its 20 latest messages, and users.info for names. Slack counts limits per method, per workspace and per app. conversations.history is in Tier 3 (50 or more calls a minute), conversations.list in Tier 2 (20 or more) and users.info in Tier 4 (100 or more).',
      'In 2025 Slack cut conversations.history to one call a minute and 15 messages for commercially distributed apps that are not in the Slack Marketplace. Slack says apps a workspace builds for itself keep their existing limits, so create your own app for this pane. Its bot needs channels:history, channels:read and users:read, plus groups:history and groups:read for a private channel.',
    ],
    sources: [
      {
        label: 'conversations.history',
        href: 'https://docs.slack.dev/reference/methods/conversations.history/',
        read: '2026-12-08',
      },
      {
        label: 'Rate limits',
        href: 'https://docs.slack.dev/apis/web-api/rate-limits/',
        read: '2026-12-08',
      },
      {
        label: 'Rate limit changes for non-Marketplace apps',
        href: 'https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps/',
        read: '2026-12-08',
      },
    ],
  },
  'tv-schedule': {
    updated: '2026-12-08',
    heading: 'About TVmaze’s schedule',
    paragraphs: [
      'TVmaze offers a free API, and the pane calls its schedule without a key, for one country and today’s date. The country is a two-letter ISO code, so the United Kingdom is GB, not UK. The schedule lists episodes on TV networks and local web channels; TVmaze leaves out global web channels such as Netflix.',
      'TVmaze allows at least 20 calls every 10 seconds from one IP address, and its servers cache each answer for 60 minutes, so the pane’s refresh every 30 minutes is well inside that. The data is licensed CC BY-SA with credit to TVmaze, and the pane links to TVmaze under the list.',
    ],
    sources: [{ label: 'TVmaze API', href: 'https://www.tvmaze.com/api', read: '2026-12-08' }],
  },
  'coda-table': {
    updated: '2026-12-08',
    heading: 'About the Coda API',
    paragraphs: [
      'Coda is now called Superhuman Docs, and its API is still at coda.io. The pane lists your docs and their tables, then reads the rows of the table you pick, with column names in place of column IDs.',
      'Coda allows each user 100 reads every 6 seconds, but only 4 calls every 6 seconds that list docs; past that it answers 429. You make the token under My account, and you can limit it to read access. A token can’t be viewed again once it is made, so add it to Dotpane straight away.',
    ],
    sources: [
      {
        label: 'Superhuman Docs (formerly Coda) API',
        href: 'https://docs.superhuman.com/developers/apis/v1',
        read: '2026-12-08',
      },
    ],
  },
  'fly-machines': {
    updated: '2026-12-08',
    heading: 'About the Fly.io Machines API',
    paragraphs: [
      'The pane calls Fly.io’s Machines API at api.machines.dev. One call lists the apps of the organization you name in its settings, and another lists the machines of one app.',
      'A token from fly tokens create readonly can only read one organization and what is in it, which is all the pane needs. Fly makes such a token valid for 20 years unless you choose a shorter expiry, so a shorter one is worth setting. Paste it whole, starting with FlyV1.',
    ],
    sources: [
      {
        label: 'Working with the Machines API',
        href: 'https://docs.fly.io/machines/api/working-with-machines-api',
        read: '2026-12-08',
      },
      {
        label: 'fly tokens create readonly',
        href: 'https://docs.fly.io/flyctl/cmd/fly_tokens_create_readonly',
        read: '2026-12-08',
      },
      { label: 'Access tokens', href: 'https://docs.fly.io/security/tokens', read: '2026-12-08' },
    ],
  },
  'datadog-monitors': {
    updated: '2026-12-08',
    heading: 'About the Datadog monitors API',
    paragraphs: [
      'The pane calls Datadog’s monitor search, which returns your monitors with a count for each status. Datadog requires an application key as well as an API key for any call that reads data, and this one needs the monitors_read permission.',
      'Each Datadog site has its own API host. The pane can reach all nine, US1, US3, US5, EU1, AP1, AP2, UK1 and the two government sites, and you pick yours in its settings.',
    ],
    sources: [
      {
        label: 'Search monitors',
        href: 'https://docs.datadoghq.com/api/latest/monitors/monitors-search/',
        read: '2026-12-08',
      },
      {
        label: 'Authentication',
        href: 'https://docs.datadoghq.com/api/latest/authentication/',
        read: '2026-12-08',
      },
    ],
  },
  'lemon-squeezy-subscriptions': {
    updated: '2026-12-08',
    heading: 'About the Lemon Squeezy API',
    paragraphs: [
      'The pane reads three lists from Lemon Squeezy’s API: your stores, your prices and your subscriptions, 100 to a page, the most the API allows. Lemon Squeezy allows 300 calls a minute and answers 429 above that.',
      'You make API keys in your Lemon Squeezy settings, and each is valid for a year, so the pane needs a new key when yours runs out. A key made in test mode sees only your test store’s data; use a live-mode key for real subscriptions.',
    ],
    sources: [
      { label: 'Lemon Squeezy API', href: 'https://docs.lemonsqueezy.com/api', read: '2026-12-08' },
      {
        label: 'Requests',
        href: 'https://docs.lemonsqueezy.com/api/getting-started/requests',
        read: '2026-12-08',
      },
    ],
  },
  'word-of-the-day': {
    updated: '2026-12-08',
    heading: 'About the Wordnik API',
    paragraphs: [
      'The pane asks Wordnik for its word of the day once an hour, with your own key. Wordnik’s Basic plan is free, with 100 calls an hour; paid plans start at 10 dollars a month for 1,000 an hour.',
      'To get a key you need a Wordnik account, then you sign up for a key on Wordnik’s developer site. Wordnik says a new key can take up to seven days to arrive.',
    ],
    sources: [
      {
        label: 'Getting started',
        href: 'https://developer.wordnik.com/gettingstarted',
        read: '2026-12-08',
      },
      { label: 'Pricing', href: 'https://developer.wordnik.com/pricing', read: '2026-12-08' },
    ],
  },
};
