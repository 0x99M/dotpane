// Every hour, one GraphQL query for two years of a GitHub user's contributions: the calendar,
// streaks, totals per weekday, each month against a year earlier, and the top repositories.
const calendar = document.getElementById('calendar');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const LOGIN = /^[a-z\d](?:[a-z\d-]{0,38})$/iu;
const LEVELS = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const number = new Intl.NumberFormat('en');
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
const dayName = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const FIELDS = `login
  cur: contributionsCollection {
    totalCommitContributions totalPullRequestContributions totalIssueContributions
    totalPullRequestReviewContributions
    commitContributionsByRepository(maxRepositories: 5) {
      repository { nameWithOwner } contributions { totalCount } }
    contributionCalendar { totalContributions
      weeks { contributionDays { date contributionCount contributionLevel } } } }
  prev: contributionsCollection(from: $from, to: $to) {
    contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } }`;

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a GitHub token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'GitHub took too long to answer';
    default:
      return err?.code ? `Could not reach GitHub (${err.code})` : 'Could not read GitHub’s answer';
  }
}

function svg(name, attrs, text) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

const utc = (date) => new Date(`${date}T00:00:00Z`);
const plural = (n, one, many) => `${number.format(n)} ${n === 1 ? one : many}`;

function drawCalendar(weeks) {
  const top = 14;
  const parts = [];
  let lastMonth = -1;
  weeks.forEach((week, x) => {
    for (const day of week.contributionDays ?? []) {
      const date = utc(day.date);
      const y = date.getUTCDay();
      const count = Number(day.contributionCount) || 0;
      const level = LEVELS[day.contributionLevel] ?? (count > 0 ? 1 : 0);
      const rect = svg('rect', {
        x: x * 12,
        y: top + y * 12,
        width: 10,
        height: 10,
        rx: 2,
        class: `l${level}`,
      });
      rect.append(svg('title', {}, `${number.format(count)} on ${dayName.format(date)}`));
      parts.push(rect);
      const month = date.getUTCMonth();
      if ((y === 0 || x === 0) && month !== lastMonth) {
        if (date.getUTCDate() <= 7 && x < weeks.length - 2)
          parts.push(svg('text', { x: x * 12, y: 10 }, monthName.format(date)));
        lastMonth = month;
      }
    }
  });
  calendar.replaceChildren(...parts);
  calendar.setAttribute('viewBox', `0 0 ${Math.max(weeks.length * 12, 12)} ${top + 7 * 12}`);
}

/** The streak running now (today may still be empty) and the longest run of active days. */
function streaks(days) {
  let longest = { length: 0, end: '' };
  let run = 0;
  for (const d of days) {
    run = Number(d.contributionCount) > 0 ? run + 1 : 0;
    if (run > longest.length) longest = { length: run, end: d.date };
  }
  const recent = [...days].reverse();
  if (recent.length && !(Number(recent[0].contributionCount) > 0)) recent.shift();
  let current = 0;
  for (const d of recent) {
    if (!(Number(d.contributionCount) > 0)) break;
    current += 1;
  }
  return { current, longest };
}

function drawWeekdays(days) {
  const sums = new Array(7).fill(0);
  for (const d of days) sums[utc(d.date).getUTCDay()] += Number(d.contributionCount) || 0;
  const high = Math.max(...sums, 1);
  const best = sums.indexOf(Math.max(...sums));
  const el = document.getElementById('weekdays');
  el.replaceChildren(
    ...sums.flatMap((v, i) => {
      const h = Math.max((v / high) * 52, 1);
      return [
        svg('rect', {
          x: i * 20 + 3,
          y: 56 - h,
          width: 14,
          height: h,
          rx: 2,
          class: `bar${i === best && v > 0 ? ' top' : ''}`,
        }),
        svg('text', { x: i * 20 + 10, y: 68, 'text-anchor': 'middle' }, WEEKDAYS[i]),
      ];
    }),
  );
  const names = [
    'Sundays',
    'Mondays',
    'Tuesdays',
    'Wednesdays',
    'Thursdays',
    'Fridays',
    'Saturdays',
  ];
  el.setAttribute(
    'aria-label',
    `Contributions per weekday: ${sums.map((v, i) => `${names[i]} ${number.format(v)}`).join(', ')}`,
  );
}

function drawMonths(curDays, prevDays) {
  const last = curDays.length ? utc(curDays[curDays.length - 1].date) : new Date();
  const months = [];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - i, 1));
    months.push({ y: d.getUTCFullYear(), m: d.getUTCMonth(), now: 0, then: 0 });
  }
  const add = (days, key, shift) => {
    for (const day of days) {
      const d = utc(day.date);
      const slot = months.find(
        (s) => s.m === d.getUTCMonth() && s.y === d.getUTCFullYear() + shift,
      );
      if (slot) slot[key] += Number(day.contributionCount) || 0;
    }
  };
  add(curDays, 'now', 0);
  add(prevDays, 'then', 1);
  const high = Math.max(...months.flatMap((s) => [s.now, s.then]), 1);
  const el = document.getElementById('months');
  el.replaceChildren(
    ...months.flatMap((s, i) => {
      const hNow = Math.max((s.now / high) * 56, 0.5);
      const hThen = Math.max((s.then / high) * 56, 0.5);
      return [
        svg('rect', { x: i * 20 + 2, y: 58 - hThen, width: 7, height: hThen, class: 'bar then' }),
        svg('rect', { x: i * 20 + 10, y: 58 - hNow, width: 7, height: hNow, class: 'bar' }),
        svg(
          'text',
          { x: i * 20 + 10, y: 69, 'text-anchor': 'middle' },
          monthName.format(new Date(Date.UTC(s.y, s.m, 1)))[0],
        ),
      ];
    }),
  );
  el.setAttribute(
    'aria-label',
    `Contributions per month, last 12 months against the year before: ${months
      .map((s) => `${monthName.format(new Date(Date.UTC(s.y, s.m, 1)))} ${s.now} against ${s.then}`)
      .join(', ')}`,
  );
}

function drawRepos(cur) {
  const rows = (cur.commitContributionsByRepository ?? []).map((r) => ({
    name: String(r.repository?.nameWithOwner ?? ''),
    count: Number(r.contributions?.totalCount) || 0,
  }));
  const top = Math.max(...rows.map((r) => r.count), 1);
  const list = document.getElementById('repos');
  list.replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'repo';
      name.textContent = r.name;
      name.title = r.name;
      const count = document.createElement('span');
      count.className = 'count';
      count.textContent = number.format(r.count);
      const meter = document.createElement('span');
      meter.className = 'meter';
      meter.style.width = `${Math.max((r.count / top) * 100, 2).toFixed(1)}%`;
      li.append(name, count, meter);
      return li;
    }),
  );
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No commits in public repositories.';
    list.append(li);
  }
  document.getElementById('kinds').textContent = [
    plural(Number(cur.totalCommitContributions) || 0, 'commit', 'commits'),
    plural(Number(cur.totalPullRequestContributions) || 0, 'PR', 'PRs'),
    plural(Number(cur.totalIssueContributions) || 0, 'issue', 'issues'),
    plural(Number(cur.totalPullRequestReviewContributions) || 0, 'review', 'reviews'),
  ].join(' · ');
}

async function load() {
  const login = String(dash.props.login ?? '')
    .trim()
    .replace(/^@/u, '');
  if (login && !LOGIN.test(login)) {
    note.textContent = 'That is not a valid GitHub username';
    return;
  }
  const to = new Date(Date.now() - 365 * DAY);
  const from = new Date(to.getTime() - 365 * DAY);
  const query = login
    ? `query($login: String!, $from: DateTime!, $to: DateTime!) { who: user(login: $login) { ${FIELDS} } }`
    : `query($from: DateTime!, $to: DateTime!) { who: viewer { ${FIELDS} } }`;
  const variables = { from: from.toISOString(), to: to.toISOString(), ...(login ? { login } : {}) };
  try {
    const res = await dash.fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) {
      note.textContent =
        res.status === 401
          ? 'GitHub answered 401 — check the token'
          : `GitHub answered ${res.status}`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const who = body.data?.who;
    if (!who?.cur) {
      note.textContent = body.errors?.[0]?.message
        ? `GitHub: ${String(body.errors[0].message).slice(0, 120)}`
        : 'GitHub found no such user';
      return;
    }
    const weeks = who.cur.contributionCalendar?.weeks ?? [];
    const days = weeks.flatMap((w) => w.contributionDays ?? []);
    const prevDays = (who.prev?.contributionCalendar?.weeks ?? []).flatMap(
      (w) => w.contributionDays ?? [],
    );
    const total = Number(who.cur.contributionCalendar?.totalContributions) || 0;
    const before = Number(who.prev?.contributionCalendar?.totalContributions) || 0;

    document.getElementById('who').textContent = `@${who.login}`;
    const totalEl = document.getElementById('total');
    totalEl.textContent = `${plural(total, 'contribution', 'contributions')} in the last year`;
    if (before > 0) {
      const change = Math.round(((total - before) / before) * 100);
      const span = document.createElement('span');
      span.className = change >= 0 ? 'up' : '';
      span.textContent = ` · ${change >= 0 ? '+' : ''}${change}% on the year before`;
      totalEl.append(span);
    }
    calendar.setAttribute(
      'aria-label',
      `Contribution calendar of @${who.login}: ${number.format(total)} in the last year`,
    );
    drawCalendar(weeks);

    const { current, longest } = streaks(days);
    document.getElementById('current').textContent = plural(current, 'day', 'days');
    document.getElementById('longest').textContent = plural(longest.length, 'day', 'days');
    document.getElementById('longest-sub').textContent = longest.end
      ? `longest, ended ${dayName.format(utc(longest.end))}`
      : 'longest this year';
    drawWeekdays(days);
    drawMonths(days, prevDays);
    drawRepos(who.cur);
    note.textContent = '';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
