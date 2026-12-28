// Open milestones of a GitHub repository every 30 minutes with progress and overdue marks; for the
// picked one a burn-down built from when its issues were opened and closed, and its open issues.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const msList = document.getElementById('milestones');
const issuesList = document.getElementById('issues');
const note = document.getElementById('note');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const DAY = 86400000;
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};

let repo = '';
/** @type {any[]} */
let milestones = [];
let picked = 0;
/** Issues of the picked milestone. @type {any[] | null} */
let items = null;
let partial = false;

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403 || status === 429)
    return `GitHub answered ${String(status)} — the token has no access or hit its rate limit`;
  if (status === 404) return 'GitHub answered 404 — check the repository name and token access';
  return `GitHub answered ${String(status)}`;
}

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
      return err?.code
        ? `Could not reach GitHub (${String(err.code)})`
        : 'Could not read GitHub’s answer';
  }
}

function say(err) {
  note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
}

const dayOf = (time) => Math.floor(time / DAY) * DAY;
const shortDate = (time) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(time),
  );

/** Whole days from today (UTC) to the due day; negative when overdue. */
function daysLeft(m) {
  const due = Date.parse(m.due_on);
  return Number.isFinite(due) ? Math.round((dayOf(due) - dayOf(Date.now())) / DAY) : NaN;
}

function dueWords(m) {
  const d = daysLeft(m);
  if (!Number.isFinite(d)) return ['No due date', ''];
  if (d < 0) return [`Overdue by ${String(-d)} d · ${shortDate(Date.parse(m.due_on))}`, 'late'];
  if (d === 0) return ['Due today', ''];
  return [`${String(d)} d left · ${shortDate(Date.parse(m.due_on))}`, ''];
}

function counts(m) {
  const open = Number(m.open_issues) || 0;
  const closed = Number(m.closed_issues) || 0;
  return { open, closed, total: open + closed };
}

function renderList() {
  msList.replaceChildren(
    ...milestones.map((m) => {
      const { closed, total } = counts(m);
      const pct = total ? Math.round((closed / total) * 100) : 0;
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(m.number === picked));
      const title = document.createElement('span');
      title.className = 'm-title';
      title.textContent = String(m.title ?? 'Milestone');
      title.dataset.dashPrivate = '';
      const pctEl = document.createElement('span');
      pctEl.className = 'm-pct';
      pctEl.textContent = `${String(pct)}%`;
      const bar = document.createElement('span');
      bar.className = 'm-bar';
      const fill = document.createElement('span');
      fill.style.width = `${String(pct)}%`;
      bar.append(fill);
      const [words, cls] = dueWords(m);
      const due = document.createElement('span');
      due.className = `m-due${cls ? ` ${cls}` : ''}`;
      due.textContent = words;
      b.append(title, pctEl, bar, due);
      b.addEventListener('click', () => {
        if (picked === m.number) return;
        picked = m.number;
        items = null;
        renderList();
        renderDetail();
        loadItems().catch(say);
      });
      li.append(b);
      return li;
    }),
  );
}

function setLine(id, x1, y1, x2, y2) {
  const el = document.getElementById(id);
  el.setAttribute('x1', x1.toFixed(1));
  el.setAttribute('y1', y1.toFixed(1));
  el.setAttribute('x2', x2.toFixed(1));
  el.setAttribute('y2', y2.toFixed(1));
}

function renderChart(m) {
  const chart = document.getElementById('chart');
  const line = document.getElementById('line');
  const area = document.getElementById('area');
  if (!items || items.length === 0) {
    line.setAttribute('points', '');
    area.setAttribute('d', '');
    setLine('ideal', 0, 0, 0, 0);
    setLine('today', -10, 0, -10, 120);
    chart.setAttribute(
      'aria-label',
      items ? 'No issues in this milestone' : 'Loading the burn-down',
    );
    document.getElementById('y-top').textContent = '';
    document.getElementById('d-start').textContent = '';
    document.getElementById('d-end').textContent = '';
    return;
  }
  const now = dayOf(Date.now());
  const due = Date.parse(m.due_on);
  const created = items.map((i) => dayOf(Date.parse(i.created_at))).filter(Number.isFinite);
  let start = dayOf(Date.parse(m.created_at));
  if (!Number.isFinite(start)) start = Math.min(...created);
  start = Math.max(start, now - 180 * DAY);
  const end = Math.max(now, Number.isFinite(due) ? dayOf(due) : now, start + DAY);
  const closedAt = items.map((i) => (i.closed_at ? dayOf(Date.parse(i.closed_at)) : Infinity));
  /** @type {[number, number][]} */
  const series = [];
  for (let d = start; d <= now; d += DAY) {
    const opened = created.filter((c) => c <= d).length;
    const done = closedAt.filter((c) => c <= d).length;
    series.push([d, Math.max(opened - done, 0)]);
  }
  const top = Math.max(items.length, ...series.map(([, v]) => v), 1);
  const x = (d) => ((d - start) / (end - start)) * 300;
  const y = (v) => 120 - (v / top) * 114;
  const pts = series.map(([d, v]) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`);
  line.setAttribute('points', pts.join(' '));
  area.setAttribute(
    'd',
    pts.length ? `M${x(start).toFixed(1)},120 L${pts.join(' L')} L${x(now).toFixed(1)},120 Z` : '',
  );
  const startScope = series[0]?.[1] ?? 0;
  if (Number.isFinite(due)) setLine('ideal', 0, y(items.length), x(dayOf(due)), 120);
  else setLine('ideal', 0, 0, 0, 0);
  setLine('today', x(now), 0, x(now), 120);
  document.getElementById('y-top').textContent = String(top);
  document.getElementById('d-start').textContent = shortDate(start);
  document.getElementById('d-end').textContent = Number.isFinite(due)
    ? `due ${shortDate(dayOf(due))}`
    : 'today';
  const left = series[series.length - 1]?.[1] ?? 0;
  chart.setAttribute(
    'aria-label',
    `Burn-down of ${String(m.title ?? 'the milestone')}: ${String(startScope)} open on ${shortDate(start)}, ${String(left)} open today${Number.isFinite(due) ? `, due ${shortDate(dayOf(due))}` : ''}`,
  );
}

function renderIssues() {
  if (!items) {
    issuesList.replaceChildren();
    return;
  }
  const open = items
    .filter((i) => i.state === 'open')
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(0, 40);
  issuesList.replaceChildren(
    ...open.map((i) => {
      const li = document.createElement('li');
      const t = document.createElement('span');
      t.className = 't';
      const text = `${i.pull_request ? 'PR ' : ''}#${String(i.number)} ${String(i.title ?? '')}`;
      const url = String(i.html_url ?? '');
      if (url.startsWith('https://github.com/')) {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = text;
        t.append(a);
      } else t.textContent = text;
      t.title = text;
      t.dataset.dashPrivate = '';
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = i.assignee?.login ? String(i.assignee.login) : 'unassigned';
      who.dataset.dashPrivate = '';
      li.append(t, who);
      return li;
    }),
  );
}

function renderDetail() {
  const m = milestones.find((x) => x.number === picked);
  document.getElementById('title').textContent = m ? String(m.title ?? 'Milestone') : 'Milestone';
  if (!m) {
    document.getElementById('facts').textContent = '';
    renderChart({});
    issuesList.replaceChildren();
    return;
  }
  const { open, closed, total } = counts(m);
  const [words] = dueWords(m);
  document.getElementById('facts').textContent = [
    `${String(closed)} of ${String(total)} closed`,
    `${String(open)} open`,
    words,
    partial ? 'chart uses the first 300' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  renderChart(m);
  renderIssues();
}

async function loadItems() {
  const number = picked;
  if (!number) return;
  /** @type {any[]} */
  const all = [];
  let more = true;
  for (let page = 1; page <= 3 && more; page += 1) {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/issues?milestone=${String(number)}&state=all&sort=created&direction=asc&per_page=100&page=${String(page)}`,
      { headers: HEADERS },
    );
    if (!res.ok) throw new Error(problem(res.status));
    /** @type {any} */
    const body = await res.json();
    if (Array.isArray(body)) all.push(...body.filter((i) => i && i.number));
    more = /rel="next"/u.test(String(res.headers.link ?? ''));
  }
  if (number !== picked) return;
  partial = more;
  items = all;
  renderDetail();
}

async function load() {
  const next = String(dash.props.repo ?? '').trim();
  if (next !== repo) {
    repo = next;
    picked = 0;
    items = null;
  }
  document.getElementById('repo').textContent = repo || 'Milestone burn-down';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/milestones?state=open&sort=due_on&direction=asc&per_page=30`,
      { headers: HEADERS },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const all = Array.isArray(body) ? body.filter((m) => m && m.number) : [];
    const dated = all
      .filter((m) => m.due_on)
      .sort((a, b) => Date.parse(a.due_on) - Date.parse(b.due_on));
    milestones =
      dash.props.datedOnly === false ? [...dated, ...all.filter((m) => !m.due_on)] : dated;
    const overdue = milestones.filter((m) => daysLeft(m) < 0).length;
    document.getElementById('count').textContent = [
      `${String(milestones.length)} open`,
      overdue ? `${String(overdue)} overdue` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (!milestones.some((m) => m.number === picked)) {
      picked = milestones[0]?.number ?? 0;
      items = null;
    }
    note.textContent =
      milestones.length === 0
        ? all.length
          ? 'No open milestone has a due date.'
          : 'No open milestones.'
        : '';
    renderList();
    renderDetail();
    await loadItems();
  } catch (err) {
    say(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
