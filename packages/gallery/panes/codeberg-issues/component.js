// Lists the open issues of a Codeberg repository every 5 minutes through its Forgejo API, newest
// first, with coloured labels, milestone, author and comment count.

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
const count = document.getElementById('count');
const REPO = /^[\w.-]+\/[\w.-]+$/u;
const HEX = /^[0-9a-f]{6}$/iu;
const fmt = new Intl.NumberFormat('en');

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'Codeberg answered 401 — check the access token';
  if (status === 403) return 'Codeberg answered 403 — the token needs the read:issue scope';
  if (status === 404) return 'Codeberg answered 404 — check the repository name';
  if (status === 429) return 'Codeberg answered 429 — too many calls, trying again later';
  return `Codeberg answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Codeberg access token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Codeberg took too long to answer';
    default:
      return err?.code
        ? `Could not reach Codeberg (${String(err.code)})`
        : 'Could not read Codeberg’s answer';
  }
}

/** A label chip in the label's own colour, with dark or light text to keep it readable. */
function label(l) {
  const span = document.createElement('span');
  span.className = 'label';
  span.textContent = String(l?.name ?? '');
  const hex = String(l?.color ?? '').replace(/^#/u, '');
  if (HEX.test(hex)) {
    const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    span.style.background = `#${hex}`;
    span.style.color = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1a1c1f' : '#fff';
  }
  return span;
}

function row(issue) {
  const li = document.createElement('li');
  const number = document.createElement('span');
  number.className = 'number';
  number.textContent = `#${String(issue.number)}`;
  const title = document.createElement('span');
  title.dataset.dashPrivate = '';
  title.className = 'title';
  const text = String(issue.title ?? '');
  const url = String(issue.html_url ?? '');
  if (url.startsWith('https://codeberg.org/')) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    title.append(a);
  } else title.textContent = text;
  title.title = text;
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = ago(Date.parse(issue.created_at));
  const meta = document.createElement('span');
  meta.className = 'meta';
  for (const l of (Array.isArray(issue.labels) ? issue.labels : []).slice(0, 4))
    meta.append(label(l));
  const by = document.createElement('span');
  by.dataset.dashPrivate = '';
  by.className = 'by';
  const comments = Number(issue.comments) || 0;
  by.textContent = [
    issue.milestone?.title ? `◆ ${String(issue.milestone.title)}` : '',
    `by ${String(issue.user?.login ?? 'someone')}`,
    comments ? `${String(comments)} comment${comments === 1 ? '' : 's'}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  meta.append(by);
  li.append(number, title, age, meta);
  return li;
}

async function load() {
  const repo = String(dash.props.repo ?? '').trim();
  document.getElementById('repo').textContent = repo;
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repository in the pane settings';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://codeberg.org/api/v1/repos/${repo}/issues?state=open&type=issues&limit=30`,
      {
        headers: { authorization: 'token {{secrets.CODEBERG_TOKEN}}', accept: 'application/json' },
      },
    );
    if (!res.ok) {
      note.textContent = problem(res.status);
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const issues = (Array.isArray(body) ? body : []).filter(
      (i) => i && typeof i.number === 'number' && !i.pull_request,
    );
    const total = Number(res.headers['x-total-count']);
    count.textContent = `Open issues · ${fmt.format(Number.isFinite(total) && total > 0 ? total : issues.length)}`;
    list.replaceChildren(...issues.map(row));
    note.textContent = issues.length === 0 ? 'No open issues.' : '';
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(300, load);
dash.onProps(load);
