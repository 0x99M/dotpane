// The numbers the site states are the app's own (SITE-13: docs pages are written from
// packages/shared). Each one is built here from the shared constants and must appear, as written,
// where the site states it. When a limit changes in the app, this fails until the site says the
// new number: the site fell behind the app once already (LAUNCH-REVIEW LR-11).
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ALERTS, BOARD, REFERRALS, SHARING } from '../../../../packages/shared/src/constants.ts';
import {
  DEFAULT_LIMITS,
  FREE_ONCE,
  limitsForPlan,
  type Limits,
  type Plan,
} from '../../../../packages/shared/src/limits.ts';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const PRICING = read('components/sales/Pricing.astro');
const CHECKOUT = read('components/sales/Checkout.astro');
const LIMITS = read('content/docs/limits.md');
const SHARING_DOC = read('content/docs/sharing-with-people.md');
const INVITE_DOC = read('content/docs/invite-friends.md');
const ALERT_DOC = read('content/docs/dash-alert.md');

/** The table row of the Limits page whose first cell is `name`, under the heading `heading`. */
function row(heading: string, name: string): string {
  const from = LIMITS.indexOf(`\n## ${heading}\n`);
  if (from === -1) throw new Error(`limits: no section "${heading}"`);
  const next = LIMITS.indexOf('\n## ', from + 1);
  const section = LIMITS.slice(from, next === -1 ? undefined : next);
  const found = section.split('\n').filter((line) => line.split('|')[1]?.trim() === name);
  if (found.length !== 1)
    throw new Error(`limits: ${String(found.length)} rows named "${name}" under "${heading}"`);
  return found[0] ?? '';
}

const n = (value: number): string => value.toLocaleString('en');
const limits = (plan: Plan): Limits => limitsForPlan(plan, DEFAULT_LIMITS);
const free = limits('free');
const pro = limits('pro');
const max = limits('max');
const ultra = limits('ultra');
const groups = SHARING.groups;
const people = SHARING.people;

describe('TC-SITE-028 the site states the app’s own numbers', () => {
  it('the pricing table has each plan’s limits', () => {
    const lines: [string, (l: Limits) => number][] = [
      ['Canvases', (l) => l.canvasesPerUser],
      ['Panes on one canvas', (l) => l.instancesPerCanvas],
      ['Keys', (l) => l.secretsPerUser],
      ['API calls a minute', (l) => l.proxyPerMinute],
    ];
    for (const [name, pick] of lines)
      expect(PRICING).toContain(
        `['${name}', '${n(pick(free))}', '${n(pick(pro))}', '${n(pick(max))}', '${n(pick(ultra))}'],`,
      );
    expect(PRICING).toContain(
      `['Panes', '${n(free.panesPerUser)}', '${n(pro.panesPerUser)}', '${n(max.panesPerUser)}', '${n(ultra.panesPerUser)}'],`,
    );
    // OQ-136: Free's calls with a key are counted once; the paid plans' calls by the month.
    expect(PRICING).toContain(
      `['API calls', '${n(FREE_ONCE.callsWithKeys)} with your keys, once', '${n(pro.proxyMonthly)} a month', '${n(max.proxyMonthly)} a month', '${n(ultra.proxyMonthly)} a month'],`,
    );
    // Every plan writes panes, and Free's card and questions give its two counts.
    expect(PRICING).toContain("['Make and change your own panes', 'Yes', 'Yes', 'Yes', 'Yes'],");
    expect(PRICING).toContain(
      `{ b: '${n(FREE_ONCE.callsWithKeys)} API calls with your keys', t: ', once' },`,
    );
    expect(PRICING).toContain(`Free has ${n(free.proxyMonthly)} of those a month`);
  });

  it('the checkout page lists the limits of the plan being bought (LR-26)', () => {
    for (const plan of ['pro', 'max', 'ultra'] as const) {
      const l = limits(plan);
      const list = [
        `${n(l.canvasesPerUser)} canvases`,
        `${n(l.panesPerUser)} panes`,
        `${n(l.secretsPerUser)} keys`,
        `${n(l.proxyMonthly)} API calls a month`,
        `Refresh as often as every ${n(l.minRefreshSeconds)} seconds`,
      ]
        .map((item) => `    '${item}',\n`)
        .join('');
      expect(CHECKOUT, plan).toContain(`  ${plan}: [\n${list}  ],`);
    }
  });

  it('the Limits page has each plan’s limits', () => {
    const four = (pick: (l: Limits) => number): string =>
      `${n(pick(free))}, ${n(pick(pro))}, ${n(pick(max))} or ${n(pick(ultra))}`;
    expect(row('Requests', 'Calls a minute')).toContain(
      `${four((l) => l.proxyPerMinute)} per account`,
    );
    expect(row('Requests', 'Calls at once')).toContain(
      `${four((l) => l.proxyInflight)} per account`,
    );
    // OQ-136: the paid plans' calls by the month, then Free's two counts.
    const month = row('Requests', 'Calls a month');
    expect(month).toContain(
      `${n(pro.proxyMonthly)}, ${n(max.proxyMonthly)} or ${n(ultra.proxyMonthly)} per account`,
    );
    expect(month).toContain(
      `On Free: ${n(FREE_ONCE.callsWithKeys)} calls with a key, counted once`,
    );
    expect(month).toContain(`${n(free.proxyMonthly)} a month for calls without a key`);
    expect(row('Panes', 'Panes per account')).toContain(`${four((l) => l.panesPerUser)}.`);
    expect(row('Panes', 'Panes on one canvas')).toContain(`${four((l) => l.instancesPerCanvas)}.`);
    expect(row('Account', 'Canvases')).toContain(`${four((l) => l.canvasesPerUser)}.`);
    expect(row('Account', 'Keys')).toContain(`${four((l) => l.secretsPerUser)}.`);
  });

  it('docs and posts give a plan-dependent number as one plan’s, never everyone’s (LR-84)', () => {
    const pages = [
      'docs/first-pane.md',
      'docs/gallery.md',
      'docs/dash-fetch.md',
      'docs/dash-refresh.md',
      'docs/import-export.md',
      'docs/keys.md',
      'blog/ready-made-dashboard-panes.md',
    ].map((page) => [page, read(`content/${page}`)] as const);
    const asEveryones = [
      /your \d[\d,]* panes/u,
      /can hold \d[\d,]* (?:secrets|keys)/u,
      /shortest interval is \d+ seconds/u,
      /account’s \d+ calls a minute/u,
      /More than \d+ calls in a minute/u,
    ];
    for (const [page, text] of pages)
      for (const claim of asEveryones) expect(text, page).not.toMatch(claim);
    for (const [page, text] of pages.filter(([p]) => p.startsWith('docs/')))
      expect(text, page).toContain('](/docs/limits)');
  });

  it('sharing with people: groups, people and emails (FR-20.2, FR-20.7)', () => {
    expect(PRICING).toContain(
      `['Share a canvas with people', 'No', 'No', '${n(groups.max)} groups of ${n(people.max)}', '${n(groups.ultra)} groups of ${n(people.ultra)}'],`,
    );
    expect(PRICING).toContain(
      `Max saves ${n(groups.max)} groups of up to ${n(people.max)} people and Ultra ${n(groups.ultra)} groups of up to ${n(people.ultra)}.`,
    );
    expect(PRICING).toContain(`share with ${n(groups.ultra)} groups of ${n(people.ultra)} people`);
    expect(row('Sharing a canvas', 'Saved groups')).toContain(
      `${n(groups.max)} or ${n(groups.ultra)}.`,
    );
    expect(row('Sharing a canvas', 'People in one group')).toContain(
      `${n(people.max)} or ${n(people.ultra)}.`,
    );
    expect(row('Sharing a canvas', 'Single addresses on one canvas')).toContain(
      `${n(people.max)} or ${n(people.ultra)}, besides its groups.`,
    );
    expect(row('Sharing a canvas', 'Group name')).toContain(
      `${n(SHARING.groupNameMaxLength)} characters.`,
    );
    expect(row('Sharing a canvas', 'Invitation emails')).toContain(
      `${n(SHARING.emailsPerDay)} a day`,
    );
    expect(row('Sharing a canvas', 'Fastest refresh')).toContain(
      `Every ${n(SHARING.ownerKeysMinRefreshSeconds)} seconds`,
    );
    expect(SHARING_DOC).toContain(
      `Max keeps ${n(groups.max)} groups of up to ${n(people.max)} people, Ultra ${n(groups.ultra)} of up to ${n(people.ultra)}, and each canvas can also have up to ${n(people.max)} single addresses (Ultra ${n(people.ultra)}).`,
    );
  });

  it('alerts: lengths, rates and how long they are kept (FR-19)', () => {
    expect(row('Alerts', 'Title')).toContain(`1 to ${n(ALERTS.titleMaxLength)} characters`);
    expect(row('Alerts', 'Body')).toContain(`${n(ALERTS.bodyMaxLength)} characters.`);
    expect(row('Alerts', 'Key')).toContain(`${n(ALERTS.keyMaxLength)} characters.`);
    expect(row('Alerts', 'Alerts from one placed pane')).toContain(
      `${n(ALERTS.perHourPerInstance)} an hour, and ${n(ALERTS.perMinutePerFrame)} a minute.`,
    );
    expect(row('Alerts', 'Repeats')).toContain(`any ${n(ALERTS.repeatSeconds / 60)} minutes`);
    expect(row('Alerts', 'Kept in Settings')).toContain(
      `The latest ${n(ALERTS.listLimit)} alerts, for ${n(ALERTS.retentionDays)} days.`,
    );
    expect(ALERT_DOC).toContain(
      `At most ${n(ALERTS.perHourPerInstance)} alerts an hour from one placed pane, and ${n(ALERTS.perMinutePerFrame)} a minute from one frame.`,
    );
    expect(ALERT_DOC).toContain(
      `Settings keeps the latest ${n(ALERTS.listLimit)} for ${n(ALERTS.retentionDays)} days.`,
    );
  });

  it('invites: who counts and how many months (FR-16.7)', () => {
    // The site says "three" in words on /, /pricing, the docs and the changelog.
    expect(REFERRALS.perFreeMonth).toBe(3);
    expect(row('Invites', 'People for one free month')).toContain(
      `${n(REFERRALS.perFreeMonth)}, each on a paid plan for ${n(REFERRALS.qualifyDays)} days in a row.`,
    );
    expect(row('Invites', 'Free months')).toContain(
      `${n(REFERRALS.maxMonthsPerYear)} in any 365 days.`,
    );
    expect(row('Invites', 'How long an invite link is remembered')).toContain(
      `${n(REFERRALS.cookieMaxAgeSeconds / 86_400)} days after someone opens it`,
    );
    expect(row('Invites', 'People listed on the Invite page')).toContain(
      `The latest ${n(REFERRALS.peopleShown)}.`,
    );
    expect(INVITE_DOC).toContain(`${n(REFERRALS.qualifyDays)} days in a row`);
    expect(INVITE_DOC).toContain(
      `up to ${n(REFERRALS.maxMonthsPerYear)} free months in any 12 months`,
    );
    expect(PRICING).toContain(`up to ${n(REFERRALS.maxMonthsPerYear)} months a year`);
  });

  it('boards: sections and zoom (FR-03.8 to FR-03.10)', () => {
    expect(row('Account', 'Sections on a board')).toContain(
      `${n(BOARD.maxSections)}, each with a name of up to ${n(BOARD.maxSectionNameLength)} characters.`,
    );
    expect(row('Account', 'Zoom on a board')).toContain(
      `${n(BOARD.minZoom * 100)}% to ${n(BOARD.maxZoom * 100)}%. Below ${n(BOARD.lightZoom * 100)}% panes rest`,
    );
  });
});
