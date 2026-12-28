// Draws a GitHub contribution calendar for the last year every hour, from one GraphQL query for
// the token's owner (or a given username): a square per day, shaded by GitHub's quartiles.
const calendar = document.getElementById('calendar');
const note = document.getElementById('note');
const SVG = 'http://www.w3.org/2000/svg';
const LOGIN = /^[a-z\d](?:[a-z\d-]{0,38})$/iu;
const LEVELS = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};
const number = new Intl.NumberFormat('en');
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
const dayName = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const CALENDAR = `contributionsCollection { contributionCalendar { totalContributions
  weeks { contributionDays { date contributionCount contributionLevel } } } }`;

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

function svg(name, attrs) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function draw(weeks) {
  calendar.replaceChildren();
  const top = 16;
  let lastMonth = -1;
  weeks.forEach((week, x) => {
    for (const day of week.contributionDays ?? []) {
      const date = new Date(`${day.date}T00:00:00Z`);
      const y = date.getUTCDay();
      const count = Number(day.contributionCount) || 0;
      const rect = svg('rect', {
        x: x * 12,
        y: top + y * 12,
        width: 10,
        height: 10,
        rx: 2,
        class: `l${LEVELS[day.contributionLevel] ?? (count > 0 ? 1 : 0)}`,
      });
      const title = svg('title', {});
      title.textContent = `${number.format(count)} on ${dayName.format(date)}`;
      rect.append(title);
      calendar.append(rect);
      if (y === 0 || x === 0) {
        const month = date.getUTCMonth();
        if (month !== lastMonth && date.getUTCDate() <= 7 && x < weeks.length - 2) {
          const label = svg('text', { x: x * 12, y: 11 });
          label.textContent = monthName.format(date);
          calendar.append(label);
        }
        lastMonth = month;
      }
    }
  });
  calendar.setAttribute('viewBox', `0 0 ${Math.max(weeks.length * 12, 12)} ${top + 7 * 12}`);
}

async function load() {
  const login = String(dash.props.login ?? '')
    .trim()
    .replace(/^@/u, '');
  if (login && !LOGIN.test(login)) {
    note.textContent = 'That is not a valid GitHub username';
    return;
  }
  const query = login
    ? `query($login: String!) { who: user(login: $login) { login ${CALENDAR} } }`
    : `query { who: viewer { login ${CALENDAR} } }`;
  try {
    const res = await dash.fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify(login ? { query, variables: { login } } : { query }),
    });
    if (!res.ok) {
      note.textContent =
        res.status === 401
          ? 'GitHub answered 401 — check the token'
          : `GitHub answered ${res.status}`;
      return;
    }
    /** @type {{ data?: { who: { login: string, contributionsCollection: { contributionCalendar: { totalContributions: number, weeks: { contributionDays: { date: string, contributionCount: number, contributionLevel: string }[] }[] } } } | null }, errors?: { message: string }[] }} */
    const body = await res.json();
    const who = body.data?.who;
    if (!who) {
      note.textContent = body.errors?.[0]?.message
        ? `GitHub: ${String(body.errors[0].message).slice(0, 120)}`
        : 'GitHub found no such user';
      return;
    }
    const cal = who.contributionsCollection.contributionCalendar;
    const weeks = cal.weeks ?? [];
    const days = weeks.flatMap((w) => w.contributionDays ?? []);
    const total = Number(cal.totalContributions) || 0;
    const today = Number(days[days.length - 1]?.contributionCount) || 0;
    document.getElementById('who').textContent = `@${who.login}`;
    document.getElementById('total').textContent =
      `${number.format(total)} ${total === 1 ? 'contribution' : 'contributions'} in the last year`;
    document.getElementById('today').textContent = `Today: ${number.format(today)}`;
    calendar.setAttribute(
      'aria-label',
      `Contribution calendar of @${who.login}: ${number.format(total)} in the last year`,
    );
    draw(weeks);
    note.textContent = '';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
