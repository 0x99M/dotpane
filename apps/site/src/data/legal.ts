// The four policies, copied verbatim from the content() method of
// docs/design/site/SiteLegal.dc.html (docs/SITE.md §4: copy, do not rewrite).
// Generated once from the design; edit the text here and in the design together.

export interface LegalSection {
  heading: string;
  paras: string[];
  items: string[];
}

export interface LegalDoc {
  title: string;
  lead: string;
  sections: LegalSection[];
}

export type LegalKey = 'terms' | 'privacy' | 'refund' | 'aup';

export const LEGAL: Record<LegalKey, LegalDoc> = {
  terms: {
    title: 'Terms of Service',
    lead: 'These terms cover your use of Dotpane: the app at app.dotpane.com, this website, the paid plans and the Marketplace. By creating an account you agree to them.',
    sections: [
      {
        heading: 'Who we are',
        paras: [
          'Dotpane is operated by 0x99M (“we”, “us”). You can reach us at support@dotpane.com.',
        ],
        items: [],
      },
      {
        heading: 'What Dotpane is',
        paras: [
          'Dotpane is hosted software. You write small components (“panes”) in HTML, CSS and JavaScript, place them on a canvas and let them call APIs with keys that you store with us.',
          'Dotpane is a fully automated software product. No consulting, custom development or other human-performed work is part of any plan, beyond ordinary email support.',
        ],
        items: [],
      },
      {
        heading: 'Your account',
        paras: [
          'An account is for one person. Keep your sign-in secure and tell us if you think someone else has used it. You are responsible for what is done through your account.',
        ],
        items: [],
      },
      {
        heading: 'Plans and payment',
        paras: [
          'Dotpane has a free plan, Free, and three paid plans, Pro, Max and Ultra. Free needs no payment details and has lower limits than the paid plans; some of its limits are counted once and do not start again each month. The prices and every plan’s limits are listed on the pricing page, and those are the only prices we charge. There are no custom or enterprise plans.',
          'If a paid subscription ends, your account moves to Free. Nothing is deleted: your canvases and panes stay, and your own panes are still yours to change. You cannot add more than Free allows until you subscribe again.',
          'Payment processing is handled by Paddle as our Merchant of Record. You agree to Paddle’s terms when completing a purchase.',
          'Pro, Max and Ultra are subscriptions. Each renews automatically each month or each year, depending on what you chose, until you cancel. Prices exclude tax, which Paddle adds at checkout where it applies.',
          'If we change the price of a paid plan, we will tell you by email at least 30 days before your next renewal.',
        ],
        items: [],
      },
      {
        heading: 'Inviting friends',
        paras: [
          'Your account has an invite link. When someone creates a Dotpane account through your link and then keeps any paid plan for 30 days in a row, they count towards your reward. A break in their subscription starts their 30 days again. For every three people who count, you get one month free: we move your next payment a month later at no charge, or, if you have no subscription, give you a month of Pro. You can get at most 12 free months in any 12 months; months over that wait. A free month has no cash value and can’t be transferred. The person you invite gets nothing from your link, and inviting yourself, a second account of yours or anyone in a way that breaks these terms doesn’t count. While sign-up is invite-only, your link doesn’t let anyone in who isn’t on the invite list. We may change or end invites; months you have already earned stay yours.',
        ],
        items: [],
      },
      {
        heading: 'Cancelling',
        paras: [
          'You can cancel at any time in Settings, under Plan and billing. Your plan stays active until the end of the period you paid for and does not renew. After that your account moves to Free, as described above.',
        ],
        items: [],
      },
      {
        heading: 'Refunds',
        paras: [
          'You can ask for a refund within 14 days of a payment. The Refund Policy explains how.',
        ],
        items: [],
      },
      {
        heading: 'Your content and your keys',
        paras: [
          'Your pane code, your canvases and the data your panes save belong to you. You give us permission to store and run them only so that we can provide Dotpane to you.',
          'You are responsible for the API keys you store, for the calls your panes make and for following the terms of the APIs you call.',
          'Alerts your panes raise are kept in your account. Dotpane doesn’t email or message them anywhere; a pane that posts to a channel of yours, such as Slack or ntfy, does so with your key and under that service’s terms.',
        ],
        items: [],
      },
      {
        heading: 'Read-only links',
        paras: [
          'On Pro and up you can make a read-only link to a canvas. Anyone who has the link can see that canvas and its panes running, with the data they load, without signing in, until you make a new link, turn it off or leave Pro. Share it only with people you would show that data to; you are responsible for what it shows. If you set a link to use each viewer’s own keys, it shows nothing until the viewer signs in, and “Sharing with people” below applies to them.',
          'Viewers can’t change anything. Their panes can only repeat calls your own panes made in the last week; those calls are made with your keys on our servers and count towards your plan’s limits. Blurring private values hides them on screen but is not protection: the data still reaches the viewer’s browser.',
        ],
        items: [],
      },
      {
        heading: 'Sharing with people',
        paras: [
          'On Max and Ultra you can share a canvas, read-only, with people you name and with groups of addresses you save. Each person a share newly reaches gets one email from us that shows your email address and the canvas’s name, and everyone you share with sees your email address as its owner. Enter only addresses of people who would expect that, and share only what you would show them; you are responsible for who you share with and for what the canvas shows. Sharing pauses if you leave Max and comes back if you return.',
          'For each share, and for each read-only link, you choose whose keys the panes use. On your keys, viewers’ panes can only repeat calls your own panes made in the last week; those calls are made with your keys on our servers and count towards your plan’s limits. On each viewer’s own keys, the calls are the viewer’s: made with keys they chose, counted against their plan, and only to read data.',
          'If you use your own keys on a canvas someone shared with you, you run panes that person wrote. Your keys never reach a browser and go only to hosts you allowed, but a pane can read whatever your key lets it read from the hosts you approved, and it can pass on what it reads. Use your keys only on canvases from people you trust, and look at the hosts before you approve them. When the owner changes a pane so that it can reach a new host, your keys aren’t used until you approve it. You can leave a shared canvas at any time.',
        ],
        items: [],
      },
      {
        heading: 'Acceptable use',
        paras: [
          'You agree to the Acceptable Use Policy. In short: use Dotpane for your own panes and your own keys, and not as a general-purpose proxy or to harm anyone.',
        ],
        items: [],
      },
      {
        heading: 'Limits',
        paras: [
          'Every plan has limits, for example on API calls. When a limit is reached, the affected feature stops until the limit resets or you move to a bigger plan. We do not charge for going over.',
        ],
        items: [],
      },
      {
        heading: 'Services outside Dotpane',
        paras: [
          'Panes, including the ones in the Gallery and on the Marketplace, call services that Dotpane does not run. Your use of a service is between you and its provider: its terms, plans, limits and charges apply to you, including any paid plan its API needs.',
          'We don’t control those services and don’t promise that any of them stays available, keeps its API, prices or limits, or returns correct data. When one changes or stops, the panes that use it may show older data or stop working. Free public services are shared by everyone who uses them through Dotpane, and they may limit or block those calls. We may change or remove a Gallery pane when the service it uses changes.',
          'Your plan’s price covers Dotpane. It doesn’t include what another service charges, and a change or outage at another service is not a fault in Dotpane.',
        ],
        items: [],
      },
      {
        heading: 'The Marketplace',
        paras: [
          'Ultra subscribers can offer panes on the Marketplace (“sellers”), free or paid. Anyone with an account can add a free pane or redeem a key for a paid one (“buyers”). A pane added from the Marketplace comes with its source code.',
          'Sellers may publish only panes they made or otherwise have the right to sell. A pane must not contain malware, collect data it does not need, or mislead buyers about what it does or which services it calls. The license a seller chooses for a pane binds the seller and their buyers.',
          'Sales, payments, refunds, taxes and support for paid panes happen on the seller’s own store and are between the seller and the buyer. Dotpane is not a party to the sale and takes no share of it.',
          'Buyers: a pane’s license is the seller’s. Using a pane outside its license, for example sharing, reselling or re-publishing its code, is not allowed.',
          'We look at each listing, and at each new version of it, before buyers can see it. Anyone with an account can report a pane. We may remove a listing, which also stops its keys from adding it, and stop a seller from selling or suspend or close their account if they break these terms or the Acceptable Use Policy. Buyers keep the copies they already added; when we remove a listing, its copies stop until each buyer chooses to keep theirs.',
        ],
        items: [],
      },
      {
        heading: 'The public canvas',
        paras: [
          'Every account can put one pane on the public canvas, a page at app.dotpane.com that anyone can open. Today’s wall may also be shown on dotpane.com. A public pane is HTML, CSS and JavaScript only: it cannot call any service. Its size follows your plan.',
          'You may show only what you made or have the right to show. A public pane must not mislead, promote or sell anything illegal, show adult, hateful or violent content, imitate another person, a company or Dotpane, or try to collect passwords, payment details or personal data. The Acceptable Use Policy applies to it.',
          'We look at each pane, and at each change to it, before anyone else can see it, and we may refuse it. Approving a pane is not an endorsement of it. Anyone can report a public pane. We may take a pane down, and suspend or close an account that breaks these terms.',
          'A public pane links to one address you give. That site is yours: we do not check it and are not responsible for it. Each day we choose at random which panes are on the wall; we do not promise any pane a place on it or any number of visitors. A pane is shown while its owner keeps using Dotpane: if you have not signed in for 90 days, it is not shown until you do.',
        ],
        items: [],
      },
      {
        heading: 'Availability and changes',
        paras: [
          'We work to keep Dotpane running, but we provide it “as is”, without a guarantee that it will always be available or free of faults. We may change or remove features, and we will give notice of changes that take something away.',
        ],
        items: [],
      },
      {
        heading: 'Suspension and closing an account',
        paras: [
          'We may suspend or close an account that breaks these terms or the Acceptable Use Policy. You can close your account at any time in Settings (Account, Delete account) or by emailing us; we then delete your content and the keys you stored, and a subscription is cancelled at once.',
        ],
        items: [],
      },
      {
        heading: 'Liability',
        paras: [
          'To the extent the law allows, we are not liable for indirect or consequential loss, or for loss of data or profit. Our total liability to you is limited to the amount you paid us in the 12 months before the claim.',
        ],
        items: [],
      },
      {
        heading: 'Changes to these terms',
        paras: [
          'We may update these terms. If a change is significant we will email you before it takes effect. Using Dotpane after that date means you accept the new terms.',
        ],
        items: [],
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    lead: 'This policy says what Dotpane collects, why, who else handles it and how to have it deleted. It covers the app at app.dotpane.com and this website.',
    sections: [
      {
        heading: 'Who is responsible',
        paras: [
          'Dotpane is operated by 0x99M, which is responsible for the data described here. Contact: support@dotpane.com.',
        ],
        items: [],
      },
      {
        heading: 'What we collect',
        paras: ['When you use the app, we store:'],
        items: [
          'Your email address, and your GitHub user ID, display name and the address of your profile picture if you sign in with GitHub.',
          'What you make: canvases, pane code, pane settings and the data your panes save.',
          'The API keys and tokens you store (your keys), encrypted. We cannot show them to you again, and no person at Dotpane reads them.',
          'A record of each API call your panes make: the time, the pane, the method, the host, the status and how long it took. Not the request or response contents.',
          'Technical logs, including your IP address, which we use to prevent abuse and to find faults.',
          'If you sell on the Marketplace: your seller profile (handle, name, bio and store link) and your listings, which are public, and a record of the keys you made and of which were redeemed.',
          'If you add or buy Marketplace panes: which panes you added and with which key. A seller sees how many accounts used a key and a buyer number, never your email address.',
          'If you put a pane on the public canvas: the pane and what you wrote beside it (its name, the name you show it under, a line, a link and its categories), which are public, and counts of how often it was shown, opened and its link followed. The counts hold nothing about who looked.',
          'If you join through someone’s invite link, we record who invited you. They see the first letter of your email address and its domain, when you joined, and whether you are on Free or a paid plan; never your full address or anything else about your account. Before you sign up, your sign-in page shows the inviter’s address shortened the same way, and you can say they didn’t invite you. Likewise, people who sign up through your link see your address shortened.',
          'Alerts your panes raise: their text, the pane and canvas they came from, and when.',
          'If you make a read-only link: which canvas it is for. So that viewers’ panes can repeat your panes’ calls and nothing else, we keep a fingerprint (a hash) of the address and headers of each call your panes made, kept for 7 days after the call was last made or repeated on the link, never what was sent or received.',
          'If you share a canvas with people: the email addresses you enter and the groups you save, which canvases you shared with them, and whether each person has opened something you shared. We use those addresses only to give those people access and to send each of them one email per share. They see your email address.',
          'If someone shares a canvas with you: that it was shared with your address, when you first opened it and whether you left it, and, if you use your own keys on it, which of your keys you chose and which hosts you approved. The owner sees whether you have opened something they shared, never whether your address has an account or anything else about you. If you have no account, your address is held as part of their share until they remove it; write to us to have it removed.',
        ],
      },
      {
        heading: 'Cookies',
        paras: [
          'The app sets a cookie that keeps you signed in, a short-lived one while you sign in with GitHub, and, when you open someone’s invite link, one that remembers that link for 30 days so we know who invited you. A read-only link sets none. This website sets none; on the payment pages, Paddle, which takes the payment, sets a short-lived security cookie of its own. We use no advertising cookies. If you choose light or dark, here or in the app, that choice is kept in your browser’s own storage: not in a cookie, and not on our servers.',
        ],
        items: [],
      },
      {
        heading: 'Analytics',
        paras: [
          'We do not use analytics scripts or tracking pixels, on this website or in the app.',
          'For this website only, not the app, our host, Railway, shows us from its own count of requests how many times each page was requested: a total for each page, which identifies no one. We read it to see which pages people use.',
        ],
        items: [],
      },
      {
        heading: 'Email',
        paras: [
          'We email you sign-in links and messages about your account and your billing, when someone shares a canvas with your address, one email that says who shared it, and, when we approve, send back or take down a pane you sent for the public canvas, one email that says so. We do not email alerts from your panes, and we do not send marketing email or newsletters.',
        ],
        items: [],
      },
      {
        heading: 'Payments',
        paras: [
          'Payments are handled by Paddle, our merchant of record. Paddle collects your payment details and billing address. We receive your email address, your plan and the status of your subscription. We never see or store card numbers.',
        ],
        items: [],
      },
      {
        heading: 'Calls to other services',
        paras: [
          'When a pane calls an API, the request goes from our servers to the host you chose, with your key if you bound one. A call without a key may instead go straight from your browser to that host, if the service allows it; that service then sees your IP address, as it would if you visited it. What that service does with the request is covered by its own policy.',
        ],
        items: [],
      },
      {
        heading: 'Who else handles your data',
        paras: ['We use these providers to run Dotpane:'],
        items: [
          'Railway, for hosting and the database.',
          'Resend, to send sign-in and account emails.',
          'Cloudflare, for our domain names, and to forward email you send to our addresses (support@, security@) to our inbox.',
          'Paddle, for payments and receipts.',
          'GitHub, if you choose to sign in with GitHub.',
          'Gumroad or Lemon Squeezy, only when you enter a key from that store for a Marketplace pane: we send them the key so they can tell us whether it is a paid purchase.',
        ],
      },
      {
        heading: 'Read-only links',
        paras: [
          'Anyone with a read-only link to one of your canvases sees that canvas and the data its panes load. We don’t show them your name or email address. When someone opens a link, their IP address is in our technical logs, as for any visit, and the services their panes call directly see it too. A link set to use each viewer’s own keys asks them to sign in first.',
        ],
        items: [],
      },
      {
        heading: 'How long we keep it',
        paras: [
          'We keep your account and what you make until you close the account. Addresses you share with are kept until you remove them, stop sharing or close your account. When you leave a canvas someone shared with you, we forget which of your keys it used. API call records are kept for 30 days, alerts for 90 days and the call fingerprints behind read-only links for 7 days after their last use. Backups are kept for up to 27 days and then deleted.',
        ],
        items: [],
      },
      {
        heading: 'Your choices',
        paras: [
          'You can change or delete canvases, panes and keys in the app at any time. To get a copy of your data, or to close your account and have everything deleted, email support@dotpane.com.',
        ],
        items: [],
      },
      {
        heading: 'Security',
        paras: [
          'The Security page describes how your keys are encrypted and how panes are isolated.',
        ],
        items: [],
      },
      {
        heading: 'Children',
        paras: [
          'Dotpane is not meant for children under 16, and we do not knowingly collect their data.',
        ],
        items: [],
      },
      {
        heading: 'Changes',
        paras: [
          'If we change this policy in a way that affects you, we will email you before the change takes effect.',
        ],
        items: [],
      },
    ],
  },
  refund: {
    title: 'Refund Policy',
    lead: 'If a paid plan is not right for you, you can have your money back within 14 days of a payment.',
    sections: [
      {
        heading: 'The refund window',
        paras: [
          'You can ask for a refund within 14 days of any payment for Dotpane Pro, Max or Ultra. That covers your first payment and each renewal, monthly or yearly.',
        ],
        items: [],
      },
      {
        heading: 'How to ask',
        paras: [],
        items: [
          'Email support@dotpane.com from the address on your account.',
          'Include the order number from your Paddle receipt.',
          'We typically respond within 7 days.',
        ],
      },
      {
        heading: 'How you get the money',
        paras: [
          'Paddle, our merchant of record, returns the payment to the method you paid with. It usually arrives in 5 to 10 business days, depending on your bank or card issuer.',
        ],
        items: [],
      },
      {
        heading: 'What happens to your account',
        paras: [
          'When a payment is refunded, that plan ends and your account moves to Free. Nothing is deleted; the Terms say what Free allows.',
        ],
        items: [],
      },
      {
        heading: 'Cancelling is separate',
        paras: [
          'Cancelling stops future renewals. It does not refund the current period, but you keep your plan until that period ends. You can cancel in Settings, under Plan and billing.',
        ],
        items: [],
      },
      {
        heading: 'Abuse',
        paras: [
          'Refunds are intended for genuine cases where a Dotpane plan did not meet your expectations. We reserve the right to decline refund requests that appear abusive, for example repeated subscribe-and-refund cycles using the same payment method or email address.',
        ],
        items: [],
      },
      {
        heading: 'Billing mistakes',
        paras: [
          'If you were charged twice, or charged after you cancelled, email us. We will put it right whenever it happened.',
        ],
        items: [],
      },
      {
        heading: 'Panes bought on the Marketplace',
        paras: [
          'Panes you buy from a seller on the Marketplace are sold on the seller’s own store, not by Dotpane. Ask the seller for a refund; their store’s terms apply. Dotpane cannot refund those purchases.',
        ],
        items: [],
      },
      {
        heading: 'Use Free first',
        paras: [
          'Free needs no card. You can write your own panes on it or add ready-made ones from the Gallery, so it is the easiest way to find out whether Dotpane suits you before you pay.',
        ],
        items: [],
      },
    ],
  },
  aup: {
    title: 'Acceptable Use Policy',
    lead: 'Dotpane makes API calls for you, from our servers, with your keys. These rules keep that safe for you, for us and for the services you call.',
    sections: [
      {
        heading: 'What Dotpane is for',
        paras: [
          'Dotpane is for your own panes on your own canvases. Its API calls go only to the hosts your panes list, with keys you are entitled to use.',
        ],
        items: [],
      },
      {
        heading: 'What you may not do',
        paras: ['You may not use Dotpane to:'],
        items: [
          'Run a general-purpose proxy, VPN or anonymiser, or hide where traffic comes from.',
          'Scrape or bulk-download a site or API in a way its owner does not allow.',
          'Get around another service’s rate limits, access controls or terms.',
          'Scan, probe or attack any system, or send spam.',
          'Use API keys or accounts that are not yours to use.',
          'Store, relay or display content that is illegal or that infringes someone else’s rights.',
          'Share your account, or resell access to Dotpane.',
          'Break out of the pane sandbox, get around our limits or disrupt the service for others.',
          'Publish on the Marketplace a pane you did not make or have no right to sell, including a copy of a Gallery pane or of another seller’s pane.',
          'Trade license keys outside the seller’s own store, or share, resell or re-publish a pane outside its license.',
        ],
      },
      {
        heading: 'Limits we enforce',
        paras: [
          'Every account has limits on API calls a minute and a month, on response size and on how long a call may take. Calls to private or internal addresses are always refused.',
        ],
        items: [],
      },
      {
        heading: 'Security research',
        paras: [
          'If you find a weakness, report it to security@dotpane.com. Testing against your own account is welcome. Testing against other people’s accounts or data is not.',
        ],
        items: [],
      },
      {
        heading: 'If these rules are broken',
        paras: [
          'We may block a call, remove a pane or a Marketplace listing, or suspend or close an account. Where we can, we will tell you first and give you a chance to fix the problem.',
        ],
        items: [],
      },
      {
        heading: 'Reporting misuse',
        paras: [
          'If you believe someone is misusing Dotpane, email support@dotpane.com with what you saw.',
        ],
        items: [],
      },
    ],
  },
};

/** The policies' own navigation, in the design's order. */
export const LEGAL_NAV: { key: LegalKey; label: string; href: string }[] = [
  { key: 'terms', label: 'Terms of Service', href: '/terms' },
  { key: 'privacy', label: 'Privacy Policy', href: '/privacy' },
  { key: 'refund', label: 'Refund Policy', href: '/refund' },
  { key: 'aup', label: 'Acceptable Use', href: '/acceptable-use' },
];

/**
 * OQ-169: the first section of each policy once the app is off. The policies themselves stay as
 * they were, for the people who used the app under them.
 */
export const CLOSED_NOTES: Record<LegalKey, LegalSection> = {
  terms: {
    heading: 'Dotpane has closed',
    paras: [
      'The app closed on 28 December 2026. Nobody can sign in, no account can be made and no plan is sold. The terms below are kept as they were, for the people who used it.',
    ],
    items: [],
  },
  privacy: {
    heading: 'Dotpane has closed',
    paras: [
      'The app closed on 28 December 2026 and collects nothing any more. What accounts stored is used for nothing and is deleted for good when the app’s servers are removed. For a question about it, email support@dotpane.com.',
      'This website still sets no cookies and has no analytics scripts. The policy below is kept as it was, for the people who used the app.',
    ],
    items: [],
  },
  refund: {
    heading: 'Dotpane has closed',
    paras: [
      'The app closed on 28 December 2026 and no plan is sold any more. The 14 days below still count for a payment made before then.',
    ],
    items: [],
  },
  aup: {
    heading: 'Dotpane has closed',
    paras: [
      'The app closed on 28 December 2026. The rules below are kept as they were, for the people who used it.',
    ],
    items: [],
  },
};
