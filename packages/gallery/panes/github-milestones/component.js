// Shows the open milestones of a GitHub repository every 15 minutes, each with a progress bar
// (closed of all issues and pull requests) and how many days are left or overdue.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const list = document.getElementById('list');
const note = document.getElementById('note');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const DAY = 86400000;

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

/** [text, class] for a due date; milestones are due at the end of their day. */
function dueText(dueOn) {
  const due = Date.parse(dueOn);
  if (!Number.isFinite(due)) return ['No due date', ''];
  const today = new Date();
  const days = Math.round(
    (Math.floor(due / DAY) * DAY -
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) /
      DAY,
  );
  const date = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(due));
  if (days < 0) return [`${String(-days)} d overdue · ${date}`, 'late'];
  if (days === 0) return [`Due today`, 'soon'];
  return [`${String(days)} d left · ${date}`, days <= 3 ? 'soon' : ''];
}

function row(m) {
  const open = Number(m.open_issues) || 0;
  const closed = Number(m.closed_issues) || 0;
  const total = open + closed;
  const pct = total ? Math.round((closed / total) * 100) : 0;
  const li = document.createElement('li');
  const title = document.createElement('span');
  title.className = 'title';
  const text = String(m.title ?? 'Milestone');
  const url = String(m.html_url ?? '');
  if (url.startsWith('https://github.com/')) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    title.append(a);
  } else title.textContent = text;
  title.title = text;
  title.dataset.dashPrivate = '';
  const pctEl = document.createElement('span');
  pctEl.className = 'pct';
  pctEl.textContent = `${String(pct)}%`;
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(pct));
  bar.setAttribute('aria-label', `${text}: ${String(closed)} of ${String(total)} closed`);
  const fill = document.createElement('span');
  fill.style.width = `${String(pct)}%`;
  bar.append(fill);
  const meta = document.createElement('div');
  meta.className = 'meta';
  const done = document.createElement('span');
  done.textContent = total ? `${String(closed)} of ${String(total)} closed` : 'No issues yet';
  const [words, cls] = dueText(m.due_on);
  const due = document.createElement('span');
  due.className = `due${cls ? ` ${cls}` : ''}`;
  due.textContent = words;
  meta.append(done, due);
  li.append(title, pctEl, bar, meta);
  return li;
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo || 'Milestones';
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/milestones?state=open&sort=due_on&direction=asc&per_page=30`,
      {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
        },
      },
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
    const shown =
      dash.props.datedOnly === false ? [...dated, ...all.filter((m) => !m.due_on)] : dated;
    document.getElementById('count').textContent = `${String(shown.length)} open`;
    note.textContent =
      shown.length === 0
        ? all.length
          ? 'No open milestone has a due date.'
          : 'No open milestones.'
        : '';
    list.replaceChildren(...shown.map(row));
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
