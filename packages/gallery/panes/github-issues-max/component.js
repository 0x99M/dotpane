// Shows the token owner's open GitHub issues in three tabs (assigned, created, mentioned) every
// 10 minutes, counted per repository, with coloured labels and a Close button (PATCH).
const list = document.getElementById('list');
const repos = document.getElementById('repos');
const note = document.getElementById('note');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[role="tab"]')]);
const FILTERS = ['assigned', 'created', 'mentioned'];
const EMPTY = {
  assigned: 'No open issues assigned to you.',
  created: 'No open issues created by you.',
  mentioned: 'No open issues mention you.',
};
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
};
/** @type {Record<string, object[] | undefined>} */
const data = {};
let tab = 'assigned';
let repoFilter = '';

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function problem(status) {
  if (status === 401) return 'GitHub answered 401 — check the token';
  if (status === 403 || status === 429)
    return `GitHub answered ${status} — the token has no access or hit its rate limit`;
  if (status === 404 || status === 410) return `GitHub answered ${status} — the issue is gone`;
  return `GitHub answered ${status}`;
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
      return err?.code ? `Could not reach GitHub (${err.code})` : 'Could not read GitHub’s answer';
  }
}

function repoOf(issue) {
  if (issue.repository?.full_name) return String(issue.repository.full_name);
  const match = /\/repos\/([^/]+\/[^/]+)$/u.exec(String(issue.repository_url ?? ''));
  return match ? match[1] : '';
}

/** A label chip in GitHub's colour, with dark or light text, whichever reads better. */
function chip(label) {
  const span = document.createElement('span');
  span.className = 'label';
  span.textContent = String(label.name ?? '');
  const hex = String(label.color ?? '');
  if (/^[0-9a-f]{6}$/iu.test(hex)) {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    span.style.background = `#${hex}`;
    span.style.color = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1a1c1f' : '#ffffff';
  } else {
    span.style.background = '#e4e7eb';
  }
  return span;
}

function closeButton(issue) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'close';
  button.textContent = 'Close';
  button.setAttribute('aria-label', `Close issue #${issue.number}`);
  let timer = 0;
  button.addEventListener('click', async () => {
    if (!button.classList.contains('armed')) {
      button.classList.add('armed');
      button.textContent = 'Confirm';
      timer = setTimeout(() => {
        button.classList.remove('armed');
        button.textContent = 'Close';
      }, 4000);
      return;
    }
    clearTimeout(timer);
    const repo = repoOf(issue);
    const number = Number(issue.number);
    if (!REPO.test(repo) || !Number.isInteger(number)) return;
    button.disabled = true;
    button.textContent = 'Closing…';
    try {
      const res = await dash.fetch(`https://api.github.com/repos/${repo}/issues/${number}`, {
        method: 'PATCH',
        headers: { ...HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ state: 'closed', state_reason: 'completed' }),
      });
      if (!res.ok) {
        note.textContent = problem(res.status);
        button.disabled = false;
        button.classList.remove('armed');
        button.textContent = 'Close';
        return;
      }
      for (const key of FILTERS)
        data[key] = data[key]?.filter((i) => !(repoOf(i) === repo && i.number === number));
      note.textContent = `Closed ${repo} #${number}`;
      render();
    } catch (err) {
      note.textContent = failure(err);
      button.disabled = false;
      button.textContent = 'Close';
    }
  });
  return button;
}

function render() {
  for (const t of tabs) {
    const key = t.dataset.tab;
    t.setAttribute('aria-selected', String(key === tab));
    const n = data[key]?.length;
    t.textContent = `${key[0].toUpperCase()}${key.slice(1)}${n === undefined ? '' : ` ${n}`}`;
  }
  const issues = data[tab] ?? [];
  const perRepo = new Map();
  for (const i of issues) perRepo.set(repoOf(i), (perRepo.get(repoOf(i)) ?? 0) + 1);
  if (repoFilter && !perRepo.has(repoFilter)) repoFilter = '';
  const entries = [['', issues.length], ...[...perRepo].sort((a, b) => b[1] - a[1])];
  repos.replaceChildren(
    ...entries.map(([name, n]) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(name === repoFilter));
      const label = document.createElement('span');
      label.textContent = name || 'All repositories';
      if (name) label.dataset.dashPrivate = '';
      const num = document.createElement('span');
      num.className = 'n';
      num.textContent = String(n);
      button.append(label, num);
      button.addEventListener('click', () => {
        repoFilter = name;
        render();
      });
      li.append(button);
      return li;
    }),
  );
  const shown = issues.filter((i) => !repoFilter || repoOf(i) === repoFilter);
  list.replaceChildren(
    ...shown.map((issue) => {
      const li = document.createElement('li');
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = String(issue.title ?? '');
      title.title = title.textContent;
      title.dataset.dashPrivate = '';
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.dataset.dashPrivate = '';
      const where = document.createElement('span');
      where.textContent = `${repoOf(issue)} #${issue.number} · ${ago(Date.parse(issue.updated_at))}`;
      meta.append(where, ...(issue.labels ?? []).map(chip));
      li.append(title, closeButton(issue), meta);
      return li;
    }),
  );
  if (data[tab] !== undefined && shown.length === 0 && !note.textContent)
    note.textContent = EMPTY[tab];
}

async function fetchTab(filter) {
  const res = await dash.fetch(
    `https://api.github.com/issues?filter=${filter}&state=open&sort=updated&direction=desc&per_page=50`,
    { headers: HEADERS },
  );
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  /** @type {{ pull_request?: object }[]} */
  const all = await res.json();
  data[filter] = all.filter((i) => !i.pull_request);
}

async function load() {
  note.textContent = '';
  try {
    await Promise.all(FILTERS.map(fetchTab));
    document.getElementById('updated').textContent = `Updated ${ago(Date.now())}`;
  } catch (err) {
    note.textContent = err.status ? problem(err.status) : failure(err);
  }
  render();
}

for (const t of tabs)
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    repoFilter = '';
    note.textContent = '';
    render();
  });

dash.refresh(600, load);
dash.onProps(load);
